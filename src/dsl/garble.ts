/**
 * Hide a diagram's words before anyone sends it in a report. Every word the reader sees, and
 * every id, becomes a real word of the same length and case and the nearest width in the face it
 * is drawn in, so the garbled diagram lays out like the original. Every digit in text changes too;
 * numbers that place things (dates, sizes), punctuation, keywords and the language's own words
 * stay. The CLI, the site and the editor all call `garble`.
 *
 * Slots come from the parser's statements (`readSource`) through one rule per command: which
 * arguments and attributes are text, ids or keywords. Bodies have their own grammars: code (its
 * keywords stay), table rows (`table-rows.ts`), slide prose and slide tables. A `src=` code file
 * must be inlined (`inline-sources.ts`) before `garble` sees it: it reads no files.
 *
 * Runs in node and the browser. The dictionary loads only when the curated words move a box.
 */
import { PROSE_FACES } from '../model/font-faces';
import { measureText, type FaceId } from '../model/fonts';
import {
  DEFAULT_THEME,
  isBuiltInFamily,
  resolveAppearance,
  type ResolvedAppearance,
} from '../model/appearance';
import { renderSvg } from '../runtime/svg-renderer';
import type { Diagram } from '../model/types';
import { isIconFile } from '../model/iconify';
import type { ImageFiles } from '../model/image-file';
import { compile } from './compile';
import { CURATED_WORDS, KEYWORDS, RESERVED, STOPWORDS } from './garble-words';
import { canonicalGeometry, projectScene } from './project';
import { hasSlides, layoutDeck, parseDeck } from './slides';
import { printSource, readSource, type SourceDoc, type Statement, type Word } from './syntax';

export type Garbled = {
  source: string;
  /** Each declared id and the id it became. */
  ids: Record<string, string>;
  /** Any id of the original drawing (an edge's, a group's) as it is named in `source`. */
  mapId: (id: string) => string;
  layout: { state: 'same' } | { state: 'changed'; moved: string[] };
  /** The word list the layout was checked with (the best of the tries, when none held). */
  checkedWith: WordList;
};

export type WordList = 'curated' | 'all';

/**
 * `source` with its words hidden, and whether the hidden copy lays out like the original. With no
 * `words`, the curated words are tried first and the dictionary only if they move a box. With
 * `keepIds`, ids stay as written: the sender chose to send them. Throws when `source` does not
 * compile.
 */
export async function garble(
  source: string,
  opts?: { words?: WordList; images?: ImageFiles; keepIds?: boolean },
): Promise<Garbled> {
  // The sender sees a deck's pictures; whoever opens the garbled copy has none and draws each
  // one's placeholder. The DSL cannot state a picture's size, so a deck whose pictures move its
  // blocks reports them as `changed`.
  const before = await drawing(source, opts?.images);
  if ('error' in before) throw Error(`The diagram does not compile: ${before.error}`);
  const found = collect(source, before.faces);
  let best: Garbled | undefined;
  for (const words of opts?.words ? [opts.words] : (['curated', 'all'] as const)) {
    const out = rewrite(source, found, await poolOf(words, found.own), before.faces, opts?.keepIds),
      after = await drawing(out.source),
      moved = 'error' in after ? before.boxes.map(b => b.id) : movedIds(before, after, out.mapId),
      result: Garbled = {
        source: out.source,
        ids: out.ids,
        mapId: out.mapId,
        checkedWith: words,
        layout: moved.length ? { state: 'changed', moved } : { state: 'same' },
      };
    if (!moved.length) return result;
    if (!best || moved.length < (best.layout as { moved: string[] }).moved.length) best = result;
  }
  return best!;
}

// --- Slots ------------------------------------------------------------------------------------

/** Where a slot's text is drawn: it picks the faces a replacement must match in width. */
type Role = 'title' | 'node' | 'detail' | 'group' | 'note' | 'prose' | 'code' | 'hidden';

type Kind =
  /** An id this line declares, or one it refers to. */
  | 'decl'
  | 'id'
  /** Comma-separated ids. */
  | 'ids'
  /** Quoted text is text; a bare word is an id (`state s1 "Label" a b`, `stat why.s1 "68%"`). */
  | 'declOrText'
  | 'idOrText'
  | 'text'
  | 'href'
  | 'qr'
  /** A number stays; a bare word (`count=many`) is drawn as `×many`, so it is hidden like text. */
  | 'count'
  | 'regex'
  | 'keep';

interface Slot {
  kind: Kind;
  role?: Role;
}

type Body = 'code' | 'rows' | 'prose' | 'cells' | 'text' | 'keep';

interface Rule {
  args: Slot[];
  /** The slot of every argument past `args`. */
  rest?: Slot;
  attrs?: Record<string, Slot>;
  /** An attribute the rule does not name: by default quoted text is text and a bare word stays. */
  other?: Slot;
  body?: Body;
}

const decl: Slot = { kind: 'decl' },
  id: Slot = { kind: 'id' },
  ids: Slot = { kind: 'ids' },
  keep: Slot = { kind: 'keep' },
  href: Slot = { kind: 'href' },
  // `qr=href` names the node's link and stays; quoted text is hidden like a link.
  qr: Slot = { kind: 'qr' },
  count: Slot = { kind: 'count' },
  text = (role: Role = 'note'): Slot => ({ kind: 'text', role });
/** A timeline row's text attributes (`timeline.ts` `readWhen`), drawn beside the bar. */
const WHEN = {
  key: text('title'),
  detail: text(),
  tag: text(),
  'start-label': text('detail'),
  'end-label': text('detail'),
};
const slide = (body?: Body): Rule => ({
  args: [],
  rest: { kind: 'declOrText', role: 'prose' },
  attrs: { delta: text('prose'), by: text('prose'), alt: text('hidden'), src: href },
  ...(body ? { body } : {}),
});
const one = (slots: Slot[], attrs?: Rule['attrs']): Rule => ({ args: slots, attrs });

/** One rule per command, read from `parseModel` (`syntax.ts`) and the slide readers. */
const RULES: Record<string, (s: Statement) => Rule> = {
  diagram: () => one([text('title')]),
  deck: () => one([text('prose')]),
  subtitle: () => one([text()]),
  compare: () => one([text('title'), text('title')]),
  config: () => one([], { 'link-base': href }),
  state: () => ({ args: [decl], rest: { kind: 'idOrText', role: 'note' } }),
  phase: () => ({ args: [decl, text()], rest: id }),
  'was-order': () => ({ args: [], rest: id }),
  node: s => ({
    args: [decl, text('node')],
    attrs: {
      in: id,
      was: text('node'),
      href,
      src: href,
      count,
      'was-count': count,
      qr,
      'qr-wifi': text('hidden'),
      'qr-password': text('hidden'),
      'qr-contact': text('hidden'),
      ...WHEN,
    },
    ...(s.body ? { body: 'code' as const } : {}),
  }),
  group: () => ({
    args: [decl, text('group')],
    attrs: { in: id, was: text('group'), href },
    body: 'rows',
  }),
  milestone: () => one([decl, text('title')], { in: id }),
  edge: () => one([decl, id, keep, id, text()], { answers: id, was: text() }),
  action: () => one([decl, id, text()]),
  layout: () => one([id, keep], { root: id, headers: text('title') }),
  legend: s => (s.args.length === 3 ? one([keep, keep, text()]) : one([keep, text()])),
  icon: () => ({ args: [keep], body: 'keep' }),
  range: () => one([decl, text()], { match: { kind: 'regex' } }),
  note: () => one([text()], { near: id }),
  footnote: s => one(s.args.length > 1 ? [keep, text()] : [text()]),
  order: () => ({ args: [], rest: id }),
  align: () => ({ args: [keep], rest: id }),
  near: () => one([id, id]),
  nudge: () => one([id]),
  stay: () => one([id]),
  pin: () => one([id]),
  size: () => one([id]),
  theme: () => ({ args: [keep], other: keep }),
  'theme-color': () => ({ args: [keep], other: keep }),
  routing: () => ({ args: [], other: keep }),
  page: () => ({ args: [], rest: keep, attrs: { footer: text('prose') }, other: keep }),
  build: () => ({ args: [], other: keep }),
  slide: () => one([decl, text('prose')]),
  panel: () => one([decl, text('prose')]),
  text: () => slide('prose'),
  stat: () => slide(),
  quote: () => slide(),
  table: () => slide('cells'),
  image: () => slide(),
  qr: () => ({
    ...slide(),
    attrs: {
      text: href,
      wifi: text('hidden'),
      password: text('hidden'),
      contact: text('hidden'),
    },
  }),
  say: () => one([text('prose')]),
  show: () => ({ args: [], rest: id, attrs: { collapse: ids, focus: ids, state: id, like: id } }),
};

const HEX = /^#[0-9a-f]{3,8}$/i;

/** What the walk hands each slot to; the return value replaces it. */
interface Visit {
  /** Text drawn in `role`'s faces on the line that declares `owner`. */
  text(value: string, role: Role, grammar: Grammar, owner: string): string;
  id(value: string, declares: boolean, role: Role): string;
}

type Grammar = 'label' | 'code' | 'regex' | 'href';

/** Visit every slot of `doc`, writing each visit's answer back. Drops comments. */
function walk(doc: SourceDoc, v: Visit) {
  doc.lines = doc.lines.filter(l => l.kind !== 'comment');
  renameFamilies(doc);
  renameIcons(doc);
  for (const s of doc.lines) {
    if (s.kind !== 'statement') continue;
    s.comment = undefined;
    const rule = RULES[s.command]?.(s) ?? { args: [] },
      owner = s.args[0]?.value ?? '',
      visit = (w: Word, slot: Slot | undefined): Word => ({
        ...w,
        value: slotValue(w, slot, v, owner),
      });
    s.args = s.args.map((w, i) => visit(w, rule.args[i] ?? rule.rest));
    s.attrs = s.attrs.map(([k, w]) => [k, visit(w, rule.attrs?.[k] ?? rule.other)]);
    if (s.body) {
      const lines = bodyLines(s.body.lines, rule.body ?? 'text', owner, v);
      // The writer's tag can be a word of their own (`<<PEMBERTON`): print a neutral one that no
      // body line closes early.
      let tag = 'END';
      for (let n = 2; lines.some(l => l.trim() === tag); n++) tag = `END${n}`;
      s.body = { tag, lines, close: tag };
    }
  }
}

/**
 * A color family the file defines (`theme-color pemberton …`) is a word of the writer's: name it
 * `color1`, `color2`… in order, in the `theme-color` line, a legend row and every `color=` (or
 * `theme` value) that uses it. Built-in families stay. Colors place nothing, so the names need no
 * width or order.
 */
function renameFamilies(doc: SourceDoc) {
  const statements = doc.lines.filter((l): l is Statement => l.kind === 'statement'),
    names = new Map<string, string>();
  for (const s of statements) {
    const family = s.command === 'theme-color' ? s.args[0]?.value : undefined;
    if (family && !isBuiltInFamily(family) && !names.has(family))
      names.set(family, `color${names.size + 1}`);
  }
  if (!names.size) return;
  const rename = (w: Word): Word =>
    !w.quoted && names.has(w.value) ? { ...w, value: names.get(w.value)! } : w;
  for (const s of statements) {
    if (s.command === 'theme-color' || (s.command === 'legend' && s.args.length === 2))
      s.args = s.args.map((w, i) => (i === 0 ? rename(w) : w));
    s.attrs = s.attrs.map(([k, w]) => [k, k === 'color' || s.command === 'theme' ? rename(w) : w]);
  }
}

/**
 * The writer's own icons: a file's name says what it draws, and so does the drawing. Each becomes
 * `./icon1.svg`, `./icon2.svg`… and a plain square of any size, since an icon's room is fixed.
 */
function renameIcons(doc: SourceDoc) {
  const names = new Map<string, string>(),
    rename = (w: Word): Word => {
      if (!isIconFile(w.value)) return w;
      if (!names.has(w.value)) names.set(w.value, `./icon${names.size + 1}.svg`);
      // Bare, so the pass over quoted words does not take it for text.
      return { value: names.get(w.value)!, quoted: false };
    };
  for (const s of doc.lines) {
    if (s.kind !== 'statement') continue;
    if (s.command === 'icon' || (s.command === 'legend' && s.args[0]?.value === 'icon'))
      s.args = s.args.map((w, i) => (i < 2 ? rename(w) : w));
    s.attrs = s.attrs.map(([k, w]) => [k, k === 'icon' ? rename(w) : w]);
    if (s.command === 'icon' && s.body) s.body = { ...s.body, lines: [BLANK_ICON] };
  }
}

const BLANK_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M4 4h16v16H4z"/></svg>';

function slotValue(w: Word, slot: Slot | undefined, v: Visit, owner: string): string {
  const kind = slot?.kind ?? (w.quoted && !HEX.test(w.value) ? 'text' : 'keep'),
    role = slot?.role ?? 'note';
  switch (kind) {
    case 'keep':
      return w.value;
    case 'decl':
    case 'id':
      return w.value === 'root' ? w.value : v.id(w.value, kind === 'decl', 'hidden');
    case 'ids':
      return w.value
        .split(',')
        .map(x => (x ? v.id(x, false, 'hidden') : x))
        .join(',');
    case 'declOrText':
    case 'idOrText':
      return w.quoted
        ? v.text(w.value, role, 'label', owner)
        : v.id(w.value, kind === 'declOrText', 'hidden');
    case 'text':
      return HEX.test(w.value) ? w.value : v.text(w.value, role, 'label', owner);
    case 'href':
      return v.text(w.value, 'hidden', 'href', owner);
    case 'count':
      return /^\d+$/.test(w.value) ? w.value : v.text(w.value, 'hidden', 'label', owner);
    case 'qr':
      return w.quoted ? v.text(w.value, 'hidden', 'href', owner) : w.value;
    case 'regex':
      return v.text(w.value, 'code', 'regex', owner);
  }
}

/** Body lines in their own grammar. A table row's name is an id: `group.name`. */
function bodyLines(lines: string[], body: Body, owner: string, v: Visit): string[] {
  if (body === 'keep') return lines;
  if (body === 'code')
    // A diff's hunk header (`@@ -3,6 +3,4 @@`) numbers the lines after it: its digits place
    // things, so it keeps them as a pattern does.
    return lines.map(l => v.text(l, 'code', /^\s*@@ .* @@/.test(l) ? 'regex' : 'code', owner));
  // A table sizes each column by its cells, so each cell keeps its own width.
  if (body === 'cells')
    return lines.map(l =>
      l
        .split('|')
        .map(cell => v.text(cell, 'prose', 'label', owner))
        .join('|'),
    );
  if (body === 'prose' || body === 'text')
    return lines.map(l => v.text(l, 'prose', 'label', owner));
  return lines.flatMap(raw => {
    const m = /^(\s*)([-+~]\s+)?(\S+)(.*)$/.exec(raw);
    if (!m) return [raw];
    if (m[3].startsWith('#')) return [];
    const name = v.id(m[3], true, 'node');
    v.id(`${owner}.${m[3]}`, true, 'hidden');
    // After the name: the type (code words), key marks, and `-> table.column`.
    let after = false;
    const rest = m[4].replace(/\S+/g, w => {
      if (w === '->') return ((after = true), w);
      if (after) return v.id(w, false, 'hidden');
      if (/^(pk|fk|uk|nn)$/i.test(w)) return w;
      return v.text(w, 'detail', 'code', owner);
    });
    return [m[1] + (m[2] ?? '') + name + rest];
  });
}

// --- Letters -----------------------------------------------------------------------------------

/** A word's pieces: `getUserID` → get, User, ID; a letter outside ASCII is a piece alone. */
const PIECE = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|(?![A-Za-z])\p{L}/gu;
const PIECE_OR_DIGITS = new RegExp(`[0-9]+|${PIECE.source}`, 'gu');
/** A link, an anchor, or a page footer's field (`pages.ts`: `{title} · {n}/{total}`). */
const LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)|\{#([A-Za-z_][A-Za-z0-9_-]*)\}|\{(?:title|n|total)\}/g;
const SCHEME = /^[a-z][a-z0-9+.-]+:(?:\/\/)?/i;

/** Whether a piece stays as written: one letter, or a word with no meaning of its own. */
const kept = (piece: string, code: boolean) => {
  const lower = piece.toLowerCase();
  return /^[a-z]$/.test(lower) || STOPWORDS.has(lower) || (code && KEYWORDS.has(lower));
};

/**
 * `text` with each piece that does not stay replaced by `swap`. Links and anchors in prose and
 * notes (`[label](href)`, `[label](@id)`, `{#id}`) keep their shape: the label is text, the
 * target an href or an id. With `digits`, a run of digits goes to `swap` too, except in a
 * pattern, where it must still match the code.
 */
function letters(
  text: string,
  grammar: Grammar,
  swap: (piece: string, drawn: boolean) => string,
  idOf: (value: string) => string,
  digits = false,
): string {
  const plain = (s: string, code: boolean, drawn = true, numbers = digits) =>
    s.replace(numbers ? PIECE_OR_DIGITS : PIECE, p => (kept(p, code) ? p : swap(p, drawn)));
  if (grammar === 'code') return plain(text, true);
  if (grammar === 'regex')
    // An escape (`\d`, `\b`) is syntax, not a word.
    return text.replace(/\\.|[^\\]+/gs, part =>
      part[0] === '\\' ? part : plain(part, true, true, false),
    );
  if (grammar === 'href') {
    // The scheme is not a word: `https://…` keeps it.
    const scheme = SCHEME.exec(text)?.[0] ?? '';
    return scheme + plain(text.slice(scheme.length), false, false);
  }
  let out = '',
    at = 0;
  for (const m of text.matchAll(LINK)) {
    out += plain(text.slice(at, m.index), false);
    out +=
      m[1] === undefined && m[3] === undefined
        ? m[0]
        : m[3] !== undefined
          ? `{#${idOf(m[3])}}`
          : `[${plain(m[1], false)}](${
              m[2].startsWith('@')
                ? '@' + idOf(m[2].slice(1))
                : letters(m[2], 'href', swap, idOf, digits)
            })`;
    at = m.index + m[0].length;
  }
  return out + plain(text.slice(at), false);
}

/** An id's parts: `orders.user_id`, `why~2`, `a:b`; only declared parts are renamed. */
const ID_PARTS = /([.:~/])/;

// --- Collect -----------------------------------------------------------------------------------

/** A piece of a declared id, by its lowercase form: its cased forms and the faces they show in. */
interface Piece {
  lower: string;
  uses: Map<string, Set<FaceId>>;
}

interface Found {
  /** Pieces of declared ids: one replacement each, so `orders` is the same id everywhere. */
  ids: Map<string, Piece>;
  declared: Set<string>;
  /** Pieces of declared ids that stay as they are (`c` in `c1`): renamed pieces keep their place among them. */
  fixed: Set<string>;
  /** Every word the source holds, lowercase: never a replacement. */
  own: Set<string>;
}

type Faces = (role: Role, owner: string) => FaceId[];

const ascii = (p: string) => /^[A-Za-z]+$/.test(p);
/** A node's first line is its title; the lines after it are detail. */
const lineRole = (role: Role, i: number): Role => (role === 'node' && i > 0 ? 'detail' : role);
const ANCHOR = /\{#([A-Za-z_][A-Za-z0-9_-]*)\}/g;

function collect(source: string, faces: Faces): Found {
  const found: Found = {
    ids: new Map(),
    declared: new Set(),
    fixed: new Set(),
    own: new Set((source.match(PIECE) ?? []).map(p => p.toLowerCase())),
  };
  const declare = (part: string, role: Role) => {
    found.declared.add(part);
    for (const p of part.match(PIECE) ?? []) if (kept(p, false)) found.fixed.add(p.toLowerCase());
    letters(
      part,
      'label',
      p => {
        const lower = p.toLowerCase(),
          piece = found.ids.get(lower) ?? { lower, uses: new Map() };
        found.ids.set(lower, piece);
        const set = piece.uses.get(p) ?? new Set<FaceId>();
        piece.uses.set(p, set);
        for (const f of faces(role, '')) set.add(f);
        return p;
      },
      x => x,
    );
  };
  walk(readSource(source), {
    text: value => value,
    id(value, declares, role) {
      if (declares)
        for (const part of value.split(ID_PARTS))
          if (part && !ID_PARTS.test(part) && part !== 'root') declare(part, role);
      return value;
    },
  });
  // A prose line's anchor `{#id}` is an id that edges, notes and states name.
  for (const m of source.matchAll(ANCHOR)) declare(m[1], 'hidden');
  return found;
}

// --- Words -------------------------------------------------------------------------------------

/** Candidate words by length, sorted, none of them the file's own or a kept word. */
interface Pool {
  ok: (w: string) => boolean;
  byLength: Map<number, string[]>;
  /** Widths of a length's candidates cased one way, in one face: `n|Ul|face`. */
  widths: Map<string, Float64Array>;
}

let dictionary: Promise<string[]> | undefined;
const dictWords = () =>
  (dictionary ??= import('./garble-dict').then(m => m.DICT_WORDS.split(/\s+/).filter(Boolean)));

async function poolOf(words: WordList, own: Set<string>): Promise<Pool> {
  const ok = (w: string) =>
      !own.has(w) && !STOPWORDS.has(w) && !KEYWORDS.has(w) && !RESERVED.has(w),
    byLength = new Map<number, string[]>(),
    add = (w: string) => {
      if (ok(w)) (byLength.get(w.length) ?? byLength.set(w.length, []).get(w.length)!).push(w);
    };
  for (const w of new Set([...CURATED_WORDS, ...(words === 'all' ? await dictWords() : [])]))
    add(w);
  // Two letters: few real words, so consonant-vowel pairs too.
  for (const c of 'bdfghklmnprstvz') for (const v of 'aeiou') add(c + v);
  for (const list of byLength.values()) list.sort();
  return { ok, byLength, widths: new Map() };
}

/** The longest piece one word replaces; a longer one is replaced in chunks. */
const CHUNK = 10;

const applyCase = (pattern: string, w: string) =>
  [...w].map((c, i) => (pattern[i] !== pattern[i].toLowerCase() ? c.toUpperCase() : c)).join('');

const measured = new Map<string, number>();
const width = (s: string, face: FaceId) => {
  const key = face + '\0' + s;
  let w = measured.get(key);
  if (w === undefined) measured.set(key, (w = measureText(s, { face, size: 1000 })));
  return w;
};

/** How far `word`, cased as each use, is from the original's width in the faces it shows in. */
function cost(word: string, uses: Map<string, Set<FaceId>>) {
  let c = 0;
  for (const [cased, faces] of uses) {
    const w = applyCase(cased, word);
    for (const f of faces) c += Math.abs(width(w, f) - width(cased, f));
  }
  return c;
}

/** A stable hash, to start each search at its own place in the list. */
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/**
 * Whether `w` would show `lower` through: half or more of its letters in place (sign → sing), or
 * the same letters in another order (post → spot).
 */
const near = (lower: string, w: string) => {
  if (lower.length < 2) return false;
  let same = 0;
  for (let i = 0; i < lower.length; i++) if (lower[i] === w[i]) same++;
  return same * 2 >= lower.length || [...lower].sort().join() === [...w].sort().join();
};

/** A word made up of syllables, when no candidate is left. */
function madeUp(lower: string, used: ReadonlySet<string>) {
  const h = hash(lower);
  // Each `n` spells a different word: letter i is digit i of `n` in a mixed radix of 14
  // consonants and 5 vowels. When a length runs out, the word grows a letter. Two letters longer
  // it cannot be a near copy, and trying `used.size + 1` words must find an untaken one.
  for (let len = lower.length; ; len++) {
    let cap = 1;
    for (let i = 0; i < len; i++) cap *= i % 2 ? 5 : 14;
    const tries = Math.min(cap, used.size + 1 + (len < lower.length + 2 ? 64 : 0));
    for (let n = 0; n < tries; n++) {
      let rest = n,
        w = '';
      for (let i = 0; i < len; i++) {
        const r = i % 2 ? 5 : 14;
        w += (i % 2 ? 'aeiou' : 'bdfgklmnprstvz')[(h + i * 3 + (rest % r)) % r];
        rest = Math.floor(rest / r);
      }
      if (!used.has(w) && (len >= lower.length + 2 || !near(lower, w))) return w;
    }
  }
}

/**
 * The word for one drawn piece, cased like it. `acc` holds the width error the line has built up
 * in each face; the word that brings it nearest zero wins, so one inexact word is paid back by
 * the next. A piece longer than `CHUNK` letters is replaced in chunks the same way.
 */
function drawnWord(pool: Pool, piece: string, faces: FaceId[], acc: number[]): string {
  const n = piece.length;
  if (n > CHUNK) {
    const parts = Math.ceil(n / CHUNK),
      size = Math.ceil(n / parts);
    let out = '';
    for (let at = 0; at < n; at += size) {
      // The last chunk takes at least two letters, so it has candidates.
      const end = n - (at + size) === 1 ? n : Math.min(n, at + size);
      out += drawnWord(pool, piece.slice(at, end), faces, acc);
      if (end === n) break;
    }
    return out;
  }
  const lower = piece.toLowerCase(),
    cands = pool.byLength.get(n) ?? [],
    mask = [...piece].map(c => (c !== c.toLowerCase() ? 'U' : 'l')).join('');
  const table = faces.map(f => {
    const key = `${n}|${mask}|${f}`;
    let t = pool.widths.get(key);
    if (!t)
      pool.widths.set(key, (t = Float64Array.from(cands, w => width(applyCase(piece, w), f))));
    return t;
  });
  const own = faces.map(f => width(piece, f));
  let best = -1,
    score = Infinity;
  const start = hash(lower);
  for (let i = 0; i < cands.length; i++) {
    const k = (i + start) % cands.length;
    let c = 0;
    for (let f = 0; f < faces.length; f++) c += Math.abs(acc[f] + table[f][k] - own[f]);
    if (c < score && !near(lower, cands[k])) [best, score] = [k, c];
    if (score === 0) break;
  }
  if (best < 0) return applyCase(piece, madeUp(lower, new Set()));
  faces.forEach((_, f) => (acc[f] += table[f][best] - own[f]));
  return applyCase(piece, cands[best]);
}

/** A letter outside ASCII: another letter near it in the same script, of the same width. */
/**
 * A line's digits, every one changed: numbers in text are data (a phone number, a total). Few
 * digits share a width (`1` is narrow), so one digit at a time leaves the line wider or narrower;
 * the digits are picked together instead, for the total width error nearest zero (a search over
 * the errors they can reach, kept to the `DIGIT_STATES` smallest). Ties go by the digits' hash,
 * so one digit does not always become the same other digit. `acc` takes the error that is left.
 */
function otherDigits(runs: string[], faces: FaceId[], acc: number[]): string[] {
  const digits = runs.join(''),
    h = hash(digits),
    pick = (i: number, k: number) => String((h + i * 7 + k) % 10);
  // Back into runs; a run that reads as one of the line's own (`867` → `555`) looks like a leak.
  const split = (out: string) => {
    let at = 0;
    return runs.map(r => out.slice(at, (at += r.length)));
  };
  const own = new Set(runs.filter(r => r.length > 1)),
    fresh = (out: string) => !split(out).some(r => own.has(r));
  // A run keeps its length and its leading digit's kind: `10` never becomes `03`.
  const bare = runs.flatMap(r => [...r].map((_, i) => i === 0 && r.length > 1 && r[0] !== '0')),
    ok = (i: number, d: string) => d !== digits[i] && !(bare[i] && d === '0');
  if (!faces.length)
    return split(
      [...digits]
        .map((_, i) =>
          pick(
            i,
            [0, 1, 2].find(k => ok(i, pick(i, k)))!,
          ),
        )
        .join(''),
    );
  const w = faces.map(f => [...'0123456789'].map(d => width(d, f))),
    score = (err: number[]) => err.reduce((n, e, f) => n + Math.abs(acc[f] + e), 0);
  type State = { err: number[]; from: number; d: string };
  const layers: State[][] = [[{ err: faces.map(() => 0), from: -1, d: '' }]];
  [...digits].forEach((o, i) => {
    const next = new Map<string, State>();
    layers[i].forEach((st, from) => {
      for (let k = 0; k < 10; k++) {
        const d = pick(i, k);
        if (!ok(i, d)) continue;
        const err = st.err.map((e, f) => e + w[f][+d] - w[f][+o]),
          key = err.join();
        if (!next.has(key)) next.set(key, { err, from, d });
      }
    });
    layers.push(
      [...next.values()].sort((a, b) => score(a.err) - score(b.err)).slice(0, DIGIT_STATES),
    );
  });
  const spell = (end: number) => {
    let at = end,
      out = '';
    for (let i = digits.length; i > 0; i--) {
      out = layers[i][at].d + out;
      at = layers[i][at].from;
    }
    return out;
  };
  // The best end whose runs are all new; the best end when none is.
  const last = layers[digits.length];
  let end = last.findIndex((_, k) => fresh(spell(k)));
  if (end < 0) end = 0;
  faces.forEach((_, f) => (acc[f] += last[end].err[f]));
  return split(spell(end));
}
const DIGIT_STATES = 2000;

function otherLetter(c: string, faces: FaceId[]): string {
  const lower = c === c.toLowerCase(),
    code = c.codePointAt(0)!,
    out: string[] = [];
  for (let d = -48; d <= 48; d++) {
    const x = String.fromCodePoint(code + d);
    if (
      d &&
      /\p{L}/u.test(x) &&
      (x === x.toLowerCase()) === lower &&
      faces.every(f => width(x, f) === width(c, f))
    )
      out.push(x);
  }
  return out.length ? out[hash(c) % out.length] : c;
}

/**
 * One word for each piece of a declared id. The words keep the pieces' sort order (layout breaks
 * ties by id), and no two pieces share one.
 */
function assignIds(found: Found, pool: Pool): Map<string, string> {
  const memo = new Map<string, string>(),
    used = new Set<string>();
  const fit = (p: Piece) => {
    const cands = (pool.byLength.get(p.lower.length) ?? []).filter(w => !near(p.lower, w));
    return cands.length ? cands : [drawnWord(pool, p.lower, [], []).toLowerCase()];
  };
  const pieces = [...found.ids.values()]
    .filter(p => ascii(p.lower))
    .sort((a, b) => (a.lower < b.lower ? -1 : 1));
  // Engines break ties by raw id order (`c1` before `pr`), so a renamed piece stays between the
  // kept pieces it sat between.
  const fixed = [...found.fixed].sort();
  const between = (p: Piece, cands: string[]) => {
    const lo = fixed.findLast(f => f < p.lower),
      hi = fixed.find(f => f > p.lower),
      inside = cands.filter(w => (lo === undefined || w > lo) && (hi === undefined || w < hi));
    return inside.length ? inside : cands;
  };
  const picks = ordered(pieces.map(p => ({ cands: between(p, fit(p)), uses: p.uses })));
  pieces.forEach((p, i) => {
    let w = picks[i];
    if (!w || used.has(w)) w = nearest(p, fit(p), used);
    memo.set(p.lower, w);
    used.add(w);
  });
  for (const p of found.ids.values())
    if (!ascii(p.lower)) memo.set(p.lower, otherLetter(p.lower, []));
  return memo;
}

/** The unused candidate nearest in width; a made-up word when every one is taken. */
function nearest(p: Piece, cands: string[], used: Set<string>) {
  let best = '',
    score = Infinity;
  const h = hash(p.lower);
  for (let i = 0; i < cands.length; i++) {
    const w = cands[(i + h) % cands.length];
    if (used.has(w)) continue;
    const c = cost(w, p.uses);
    if (c < score) [best, score] = [w, c];
    if (c === 0) break;
  }
  return best || madeUp(p.lower, used);
}

/**
 * The cheapest words for `items`, one from each item's sorted candidates, that rise strictly, so
 * renamed ids sort as the originals did. Where no rising choice exists the order breaks at a
 * large cost; the caller replaces any word that comes out twice.
 */
function ordered(items: Array<{ cands: string[]; uses: Map<string, Set<FaceId>> }>): string[] {
  const BREAK = 1e9;
  let prev: Array<{ w: string; total: number }> = [];
  const back: number[][] = [],
    words: string[][] = [];
  for (const { cands, uses } of items) {
    const totals: number[] = [],
      from: number[] = [];
    // The cheapest earlier choice below each candidate, by a walk over both sorted lists.
    let j = 0,
      low = -1,
      any = -1;
    for (let p = 0; p < prev.length; p++) if (any < 0 || prev[p].total < prev[any].total) any = p;
    for (const w of cands) {
      while (j < prev.length && prev[j].w < w) {
        if (low < 0 || prev[j].total < prev[low].total) low = j;
        j++;
      }
      const c = uses.size ? cost(w, uses) : 0,
        at = !prev.length ? -1 : low >= 0 ? low : any;
      totals.push(c + (at < 0 ? 0 : prev[at].total + (low >= 0 ? 0 : BREAK)));
      from.push(at);
    }
    back.push(from);
    words.push(cands);
    prev = cands.map((w, k) => ({ w, total: totals[k] }));
  }
  const out: string[] = [];
  let at = prev.reduce((b, x, k) => (x.total < prev[b].total ? k : b), 0);
  for (let i = items.length - 1; i >= 0 && at >= 0; i--) {
    out[i] = words[i][at];
    at = back[i][at];
  }
  return out;
}

// --- Rewrite -----------------------------------------------------------------------------------

/**
 * The garbled source. Ids take their assigned words. Drawn text takes words line by line,
 * matched to its faces' widths. Code and other undrawn text (hrefs) take one word per piece, so
 * an identifier reads the same throughout; a piece that is also an id's takes the id's word.
 */
function rewrite(source: string, found: Found, pool: Pool, faces: Faces, keepIds = false) {
  // Kept ids lend no word to code: a code word is hidden even when it matches an id.
  const idWords = keepIds ? new Map<string, string>() : assignIds(found, pool),
    words = new Map(idWords),
    used = new Set(idWords.values());
  const hidden = (p: string) => {
    const lower = p.toLowerCase();
    if (!ascii(p)) return otherLetter(p, []);
    let w = words.get(lower);
    if (!w) {
      const cands = pool.byLength.get(lower.length) ?? [],
        h = hash(lower);
      for (let i = 0; i < cands.length && !w; i++) {
        const c = cands[(i + h) % cands.length];
        if (!used.has(c) && !near(lower, c)) w = c;
      }
      w ??=
        lower.length > CHUNK ? drawnWord(pool, lower, [], []).toLowerCase() : madeUp(lower, used);
      words.set(lower, w);
      used.add(w);
    }
    return applyCase(p, w);
  };
  const part = (x: string) =>
    !keepIds && found.declared.has(x)
      ? letters(
          x,
          'label',
          p =>
            ascii(p) ? applyCase(p, idWords.get(p.toLowerCase())!) : idWords.get(p.toLowerCase())!,
          y => y,
        )
      : x;
  const mapId = (value: string) => value.split(ID_PARTS).map(part).join('');
  const ids: Record<string, string> = {};
  const doc = readSource(source);
  // An embedded picture can contain private text. Omit the row from the hidden copy.
  doc.lines = doc.lines.filter(
    s =>
      !(
        s.kind === 'statement' &&
        s.command === 'legend' &&
        s.args.length === 3 &&
        s.args[0].value === 'image'
      ),
  );
  walk(doc, {
    text: (value, role, grammar, owner) =>
      value
        .split('\n')
        .map((line, i) => {
          const drawn = faces(lineRole(role, i), owner),
            acc = drawn.map(() => 0);
          // Digits first, all of the line's drawn ones together, so the words after them close
          // the width error the digits leave.
          const runs: string[] = [];
          letters(
            line,
            grammar,
            (p, shown) => (/^[0-9]/.test(p) && shown && runs.push(p), p),
            x => x,
            true,
          );
          const next = otherDigits(runs, drawn, acc);
          const numbered = letters(
            line,
            grammar,
            (p, shown) => {
              if (!/^[0-9]/.test(p)) return p;
              return shown ? next.shift()! : otherDigits([p], [], acc)[0];
            },
            x => x,
            true,
          );
          return letters(
            numbered,
            grammar,
            (p, shown) =>
              !shown || !drawn.length
                ? hidden(p)
                : ascii(p)
                  ? drawnWord(pool, p, drawn, acc)
                  : otherLetter(p, drawn),
            mapId,
          );
        })
        .join('\n'),
    id(value, declares) {
      const out = mapId(value);
      if (declares) ids[value] = out;
      return out;
    },
  });
  return { source: printSource(doc), ids, mapId };
}

// --- Layout ------------------------------------------------------------------------------------

/** One drawn thing: a box, a route or a slide block, with the ids that name it. */
interface Box {
  kind: string;
  path: string[];
  value: string;
  /** The id a moved box is reported as. */
  id: string;
}

type Drawing = { boxes: Box[]; faces: Faces } | { error: string };

/** The geometry of a diagram or a deck, and the faces its text is drawn in. */
/**
 * The drawing's shapes in whole pixels: every box, line, path and icon, the view box, and each
 * text's lines (the y of each, so a label that wraps to another line count differs), as a set.
 * A text's lines are keyed by the object that draws it (`texts`), so two labels that swap line
 * counts differ; a text no object owns (the heading) joins the set. A text's x and its colored
 * runs are left out: glyphs move inside a box that stays put, and the order shapes are drawn in
 * is not where they are.
 */
function shape(doc: Diagram) {
  const svg = renderSvg(doc),
    round = (s: string) =>
      s.replace(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g, n => String(Math.round(Number(n)))),
    attr = / (?:x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|d|points|transform|viewBox)="[^"]*"/g;
  const shapes = [
    ...svg.matchAll(/<(svg|g|rect|path|line|polyline|polygon|circle|ellipse|image|use)\b[^>]*>/g),
  ].map(m => round([m[1], ...(m[0].match(attr) ?? [])].join('')));
  const lines: string[] = [],
    texts = new Map<string, string[]>(),
    owners: Array<string | undefined> = [];
  for (const m of svg.matchAll(/<g\b([^>]*?)(\/?)>|<\/g>|<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    if (m[0] === '</g>') owners.pop();
    else if (m[0].startsWith('<g')) {
      if (!m[2]) owners.push(/ data-id="([^"]*)"/.exec(m[1])?.[1] ?? owners.at(-1));
    } else {
      const ys = [...m[4].matchAll(/<tspan\b[^>]* y="([^"]*)"/g)].map(t => t[1]);
      if (!ys.length) ys.push(/ y="([^"]*)"/.exec(m[3])?.[1] ?? '');
      const line = 'text ' + [...new Set(ys.map(round))].join(' '),
        owner = owners.at(-1);
      if (owner === undefined) lines.push(line);
      else texts.set(owner, [...(texts.get(owner) ?? []), line]);
    }
  }
  return { value: [...shapes, ...lines].sort().join('\n'), texts };
}

async function drawing(source: string, images?: ImageFiles): Promise<Drawing> {
  try {
    const boxes: Box[] = [];
    const add = (prefix: string[], doc: Diagram) => {
      const geo = canonicalGeometry(doc);
      // Notes, label boxes, a legend, footnotes, the heading and the canvas: a note that wraps
      // to another line count changes them while every node stays put.
      const drawn = shape(doc);
      boxes.push({
        kind: 'd',
        path: [...prefix, '(drawing)'],
        value: drawn.value,
        id: '(drawing)',
      });
      for (const [owner, lines] of drawn.texts)
        boxes.push({
          kind: 't',
          path: [...prefix, owner],
          value: lines.sort().join('; '),
          id: owner,
        });
      for (const n of geo.nodes)
        boxes.push({
          kind: 'n',
          path: [...prefix, n.id],
          value: `${n.x},${n.y},${n.w},${n.h}`,
          id: n.id,
        });
      for (const r of geo.routes)
        boxes.push({
          kind: 'r',
          path: [...prefix, r.id],
          value: r.points.map(p => `${p.x},${p.y}`).join(' '),
          id: r.id,
        });
    };
    if (hasSlides(readSource(source))) {
      const laid = await layoutDeck(parseDeck(source, undefined, images));
      // A print page's panels flow over its pages: a panel that moves to another page, or a
      // page more or fewer, is a change.
      boxes.push({ kind: 'c', path: [], value: String(laid.slides.length), id: '(pages)' });
      for (const l of laid.slides)
        for (const p of l.panels ?? [])
          boxes.push({
            kind: 'p',
            path: [p.layout.name],
            value: `${l.name},${p.x},${p.y},${p.w},${p.h}`,
            id: p.layout.slide.id,
          });
      for (const l of laid.slides) {
        const r = l.region;
        boxes.push({
          kind: 's',
          path: [l.name],
          value: `${r.x},${r.y},${r.w},${r.h}`,
          id: l.slide.id,
        });
        for (const b of l.blocks) {
          boxes.push({
            kind: 'b',
            path: [l.name, b.id],
            value: `${b.x},${b.y},${b.w},${b.h}`,
            id: b.id,
          });
          if (b.kind === 'diagram') add([l.name, b.id], projectScene(b.scene));
        }
      }
      const look = laid.slides[0]?.look;
      return { boxes, faces: facesOf(look, true, new Set()) };
    }
    const scene = await compile(source),
      error = scene.diagnostics.find(d => d.level === 'error');
    if (error) return { error: error.message };
    add([], projectScene(scene));
    // A timeline draws its rows' names in the detail face (`model/timeline.ts` timelineFont).
    const scopes = new Set(
        scene.model.layouts.filter(l => l.algorithm === 'timeline').map(l => l.scope),
      ),
      parent = new Map(scene.model.objects.map(o => [o.id, o.parent])),
      inTimeline = (id: string): boolean => {
        const up = parent.get(id);
        return up !== undefined && (scopes.has(up) || inTimeline(up));
      };
    const rows = new Set(scene.model.objects.filter(o => inTimeline(o.id)).map(o => o.id));
    // A themed diagram is also sized in the default theme, and each box takes the larger size
    // (`ref` in compile's layout), so words must match in both looks.
    const ref =
      scene.look.theme === DEFAULT_THEME || scene.look.style.boxes === 'none'
        ? undefined
        : resolveAppearance({ ...scene.model.appearance, theme: DEFAULT_THEME });
    return { boxes, faces: facesOf(scene.look, false, rows, ref) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function facesOf(
  look: ResolvedAppearance | undefined,
  deck: boolean,
  rows: Set<string>,
  ref?: ResolvedAppearance,
): Faces {
  const title = look?.title.face ?? 'sans-600',
    note = look?.annotation.face ?? 'sans-500';
  const own: Record<Role, FaceId[]> = {
    // Detail lines in a font of their own keep their widths too.
    node: look && look.detail.role !== look.title.role ? [title, look.detail.face] : [title],
    group: [look?.groupTitle.face ?? title],
    note: [note],
    title: [title],
    prose: deck ? [...PROSE_FACES, title] : [title],
    detail: [look?.detail.face ?? note],
    code: [],
    hidden: [],
  };
  const other = ref && facesOf(ref, deck, rows);
  const by = Object.fromEntries(
    Object.entries(own).map(([role, faces]) => [
      role,
      [...new Set([...faces, ...(other?.(role as Role, '') ?? [])])],
    ]),
  ) as Record<Role, FaceId[]>;
  return (role, owner) => by[role === 'node' && rows.has(owner) ? 'detail' : role];
}

/** The ids of every box, route or block that the garbled drawing does not have in place. */
function movedIds(
  before: Exclude<Drawing, { error: string }>,
  after: Exclude<Drawing, { error: string }>,
  mapId: (id: string) => string,
): string[] {
  const key = (kind: string, path: string[]) => kind + '\0' + path.join('\0');
  const there = new Map(after.boxes.map(b => [key(b.kind, b.path), b.value]));
  const moved = new Set<string>();
  for (const b of before.boxes)
    if (there.get(key(b.kind, b.path.map(mapId))) !== b.value) moved.add(b.id);
  return [...moved].sort();
}
