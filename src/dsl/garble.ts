/**
 * Hide a diagram's words before anyone sends it in a report. Every word the reader sees, and
 * every id, becomes a real word of the same length and case and the nearest width in the face it
 * is drawn in, so the garbled diagram lays out like the original. Numbers, punctuation, keywords
 * and the language's own words stay. The CLI, the site and the editor all call `garble`.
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
import type { ResolvedAppearance } from '../model/appearance';
import { compile } from './compile';
import { CURATED_WORDS, KEYWORDS, RESERVED, STOPWORDS } from './garble-words';
import { canonicalGeometry, projectScene } from './project';
import { hasSlides, layoutDeck, parseDeck } from './slides';
import { printSource, readSource, type SourceDoc, type Statement, type Word } from './syntax';

export type Garbled = {
  source: string;
  /** Each declared id and the id it became. */
  ids: Record<string, string>;
  layout: { state: 'same' } | { state: 'changed'; moved: string[] };
};

export type WordList = 'curated' | 'all';

/**
 * `source` with its words hidden, and whether the hidden copy lays out like the original. With no
 * `words`, the curated words are tried first and the dictionary only if they move a box. Throws
 * when `source` does not compile.
 */
export async function garble(source: string, opts?: { words?: WordList }): Promise<Garbled> {
  const before = await drawing(source);
  if ('error' in before) throw Error(`The diagram does not compile: ${before.error}`);
  const found = collect(source, before.faces);
  let best: Garbled | undefined;
  for (const words of opts?.words ? [opts.words] : (['curated', 'all'] as const)) {
    const memo = assign(found, await poolOf(words, found.own)),
      out = rewrite(source, found.declared, memo),
      after = await drawing(out.source),
      moved = 'error' in after ? before.boxes.map(b => b.id) : movedIds(before, after, out.mapId),
      result: Garbled = {
        source: out.source,
        ids: out.ids,
        layout: moved.length ? { state: 'changed', moved } : { state: 'same' },
      };
    if (!moved.length) return result;
    if (!best || moved.length < (best.layout as { moved: string[] }).moved.length) best = result;
  }
  return best!;
}

// --- Slots ------------------------------------------------------------------------------------

/** Where a slot's text is drawn: it picks the faces a replacement must match in width. */
type Role = 'node' | 'detail' | 'group' | 'note' | 'heading' | 'prose' | 'code' | 'hidden';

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
  | 'regex'
  | 'keep';

interface Slot {
  kind: Kind;
  role?: Role;
}

type Body = 'code' | 'rows' | 'prose' | 'cells' | 'text';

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
  text = (role: Role = 'note'): Slot => ({ kind: 'text', role });
/** A timeline row's text attributes (`timeline.ts` `readWhen`), drawn beside the bar. */
const WHEN = {
  key: text(),
  detail: text(),
  tag: text(),
  'start-label': text(),
  'end-label': text(),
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
  diagram: () => one([text('heading')]),
  deck: () => one([text('prose')]),
  subtitle: () => one([text('heading')]),
  compare: () => one([text('heading'), text('heading')]),
  config: () => one([], { 'link-base': href }),
  state: () => ({ args: [decl], rest: { kind: 'idOrText', role: 'note' } }),
  phase: () => ({ args: [decl, text()], rest: id }),
  'was-order': () => ({ args: [], rest: id }),
  node: s => ({
    args: [decl, text('node')],
    attrs: { in: id, was: text('node'), href, src: href, ...WHEN },
    ...(s.body ? { body: 'code' as const } : {}),
  }),
  group: () => ({
    args: [decl, text('group')],
    attrs: { in: id, was: text('group'), href },
    body: 'rows',
  }),
  milestone: () => one([decl, text()], { in: id }),
  edge: () => one([decl, id, keep, id, text()], { answers: id, was: text() }),
  action: () => one([decl, id, text()]),
  layout: () => one([id, keep], { root: id, headers: text() }),
  legend: s =>
    s.args[0]?.value === 'line' && !s.args[0].quoted
      ? one([keep, keep, text()])
      : one([keep, text()]),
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
  page: () => ({ args: [], rest: keep, other: keep }),
  build: () => ({ args: [], other: keep }),
  slide: () => one([decl, text('prose')]),
  panel: () => one([decl, text('prose')]),
  text: () => slide('prose'),
  stat: () => slide(),
  quote: () => slide(),
  table: () => slide('cells'),
  image: () => slide(),
  say: () => one([text('prose')]),
  show: () => ({ args: [], rest: id, attrs: { collapse: ids, focus: ids, state: id, like: id } }),
};

const HEX = /^#[0-9a-f]{3,8}$/i;

/** What the walk hands each slot to; the return value replaces it. */
interface Visit {
  /** Text drawn in `role`'s faces, or code text when `code` is set. */
  text(value: string, role: Role, grammar: Grammar): string;
  id(value: string, declares: boolean, role: Role): string;
}

type Grammar = 'label' | 'code' | 'regex' | 'href';

/** Visit every slot of `doc`, writing each visit's answer back. Drops comments. */
function walk(doc: SourceDoc, v: Visit) {
  doc.lines = doc.lines.filter(l => l.kind !== 'comment');
  for (const s of doc.lines) {
    if (s.kind !== 'statement') continue;
    s.comment = undefined;
    const rule = RULES[s.command]?.(s) ?? { args: [] },
      owner = s.args[0]?.value ?? '',
      visit = (w: Word, slot: Slot | undefined): Word => ({ ...w, value: slotValue(w, slot, v) });
    s.args = s.args.map((w, i) => visit(w, rule.args[i] ?? rule.rest));
    s.attrs = s.attrs.map(([k, w]) => [k, visit(w, rule.attrs?.[k] ?? rule.other)]);
    if (s.body)
      s.body = {
        ...s.body,
        lines: bodyLines(s.body.lines, rule.body ?? 'text', owner, v),
      };
  }
}

function slotValue(w: Word, slot: Slot | undefined, v: Visit): string {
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
        ? v.text(w.value, role, 'label')
        : v.id(w.value, kind === 'declOrText', 'hidden');
    case 'text':
      return HEX.test(w.value) ? w.value : v.text(w.value, role, 'label');
    case 'href':
      return v.text(w.value, 'hidden', 'href');
    case 'regex':
      return v.text(w.value, 'code', 'regex');
  }
}

/** Body lines in their own grammar. A table row's name is an id: `group.name`. */
function bodyLines(lines: string[], body: Body, owner: string, v: Visit): string[] {
  if (body === 'code') return lines.map(l => v.text(l, 'code', 'code'));
  if (body === 'prose' || body === 'cells' || body === 'text')
    return lines.map(l => v.text(l, 'prose', 'label'));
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
      return v.text(w, 'detail', 'code');
    });
    return [m[1] + (m[2] ?? '') + name + rest];
  });
}

// --- Letters -----------------------------------------------------------------------------------

/** A word's pieces: `getUserID` → get, User, ID; a letter outside ASCII is a piece alone. */
const PIECE = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|(?![A-Za-z])\p{L}/gu;
const LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)|\{#([A-Za-z_][A-Za-z0-9_-]*)\}/g;
const SCHEME = /^[a-z][a-z0-9+.-]+:(?:\/\/)?/i;

/** Whether a piece stays as written: one letter, or a word with no meaning of its own. */
const kept = (piece: string, code: boolean) => {
  const lower = piece.toLowerCase();
  return /^[a-z]$/.test(lower) || STOPWORDS.has(lower) || (code && KEYWORDS.has(lower));
};

/**
 * `text` with each piece that does not stay replaced by `swap`. Links and anchors in prose and
 * notes (`[label](href)`, `[label](@id)`, `{#id}`) keep their shape: the label is text, the
 * target an href or an id.
 */
function letters(
  text: string,
  grammar: Grammar,
  swap: (piece: string) => string,
  idOf: (value: string) => string,
): string {
  const plain = (s: string, code: boolean) => s.replace(PIECE, p => (kept(p, code) ? p : swap(p)));
  if (grammar === 'code') return plain(text, true);
  if (grammar === 'regex')
    // An escape (`\d`, `\b`) is syntax, not a word.
    return text.replace(/\\.|[^\\]+/gs, part => (part[0] === '\\' ? part : plain(part, true)));
  if (grammar === 'href') {
    // The scheme and a file's extension are not words: `https://…/notes.md` keeps both.
    const scheme = SCHEME.exec(text)?.[0] ?? '',
      ext = /\.[A-Za-z0-9]{1,5}(?=$|[#?])/.exec(text.slice(scheme.length)),
      end = ext ? scheme.length + ext.index : text.length;
    return scheme + plain(text.slice(scheme.length, end), false) + text.slice(end);
  }
  let out = '',
    at = 0;
  for (const m of text.matchAll(LINK)) {
    out += plain(text.slice(at, m.index), false);
    out +=
      m[3] !== undefined
        ? `{#${idOf(m[3])}}`
        : `[${plain(m[1], false)}](${
            m[2].startsWith('@') ? '@' + idOf(m[2].slice(1)) : letters(m[2], 'href', swap, idOf)
          })`;
    at = m.index + m[0].length;
  }
  return out + plain(text.slice(at), false);
}

/** An id's parts: `orders.user_id`, `why~2`, `a:b`; only declared parts are renamed. */
const ID_PARTS = /([.:~/])/;

// --- Collect -----------------------------------------------------------------------------------

/** Each piece the file uses, by its lowercase form: its cased forms and the faces they draw in. */
type Uses = Map<string, Map<string, Set<FaceId>>>;

interface Found {
  /** Pieces of text and declared ids, in order of first use. */
  pieces: Uses;
  /** Pieces of declared ids. */
  idPieces: Set<string>;
  declared: Set<string>;
  /** Every word the source holds, lowercase: never a replacement. */
  own: Set<string>;
}

function collect(source: string, faces: (role: Role) => FaceId[]): Found {
  const found: Found = {
    pieces: new Map(),
    idPieces: new Set(),
    declared: new Set(),
    own: new Set((source.match(PIECE) ?? []).map(p => p.toLowerCase())),
  };
  const note = (piece: string, role: Role) => {
    const lower = piece.toLowerCase(),
      cased = found.pieces.get(lower) ?? new Map<string, Set<FaceId>>();
    found.pieces.set(lower, cased);
    const set = cased.get(piece) ?? new Set<FaceId>();
    cased.set(piece, set);
    for (const f of faces(role)) set.add(f);
  };
  const doc = readSource(source);
  walk(doc, {
    text(value, role, grammar) {
      // A node's first line is its title; the lines after it are detail.
      value.split('\n').forEach((line, i) =>
        letters(
          line,
          grammar,
          p => (note(p, role === 'node' && i > 0 ? 'detail' : role), p),
          x => x,
        ),
      );
      return value;
    },
    id(value, declares, role) {
      if (declares)
        for (const part of value.split(ID_PARTS))
          if (part && !ID_PARTS.test(part) && part !== 'root') {
            found.declared.add(part);
            letters(
              part,
              'label',
              p => (note(p, role), found.idPieces.add(p.toLowerCase()), p),
              x => x,
            );
          }
      return value;
    },
  });
  // Anchors and `@id` references in prose name ids: declare anchors as the prose reader does.
  for (const m of source.matchAll(/\{#([A-Za-z_][A-Za-z0-9_-]*)\}/g)) {
    found.declared.add(m[1]);
    letters(
      m[1],
      'label',
      p => (note(p, 'hidden'), found.idPieces.add(p.toLowerCase()), p),
      x => x,
    );
  }
  return found;
}

// --- Words -------------------------------------------------------------------------------------

/** Candidate words by length, sorted, none of them the file's own or a kept word. */
interface Pool {
  ok: (w: string) => boolean;
  byLength: Map<number, string[]>;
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
  return { ok, byLength };
}

/** The pool's words of length `n`; for a length it lacks, words made of two shorter ones. */
function candidates(pool: Pool, n: number): string[] {
  const have = pool.byLength.get(n);
  if (have?.length) return have;
  const out = new Set<string>();
  for (let a = Math.min(n - 2, 9); a >= 2 && out.size < 400; a--) {
    const left = pool.byLength.get(a) ?? [],
      right = candidates(pool, n - a);
    for (let i = 0; i < left.length && out.size < 400; i += 3)
      for (let j = i % 5; j < right.length && out.size < 400; j += 7)
        if (pool.ok(left[i] + right[j])) out.add(left[i] + right[j]);
  }
  const list = [...out].sort();
  pool.byLength.set(n, list);
  return list;
}

const applyCase = (pattern: string, w: string) =>
  [...w].map((c, i) => (pattern[i] !== pattern[i].toLowerCase() ? c.toUpperCase() : c)).join('');

const widths = new Map<string, number>();
const width = (s: string, face: FaceId) => {
  const key = face + '\0' + s;
  let w = widths.get(key);
  if (w === undefined) widths.set(key, (w = measureText(s, { face, size: 1000 })));
  return w;
};

/** How far `word`, cased as each use, is from the original's width in the faces it is drawn in. */
function cost(word: string, uses: Map<string, Set<FaceId>>) {
  let c = 0;
  for (const [cased, faces] of uses) {
    const w = applyCase(cased, word);
    for (const f of faces) c += Math.abs(width(w, f) - width(cased, f));
  }
  return c;
}

/** A stable hash, to break ties between equally good words. */
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** A letter outside ASCII: another letter near it in the same script, of the same width. */
function otherLetter(c: string, uses: Map<string, Set<FaceId>>): string {
  const lower = c === c.toLowerCase(),
    code = c.codePointAt(0)!,
    out: string[] = [];
  for (let d = -48; d <= 48; d++) {
    const x = String.fromCodePoint(code + d);
    if (
      d &&
      /\p{L}/u.test(x) &&
      (x === x.toLowerCase()) === lower &&
      cost(x, new Map([[c, uses.get(c) ?? new Set()]])) === 0
    )
      out.push(x);
  }
  return out.length ? out[hash(c) % out.length] : c;
}

/**
 * The replacement of every piece, by its lowercase form. Id pieces go first and keep their sort
 * order (layout breaks ties by id), then the rest of the text in order of first use.
 */
function assign(found: Found, pool: Pool): Map<string, string> {
  const memo = new Map<string, string>(),
    used = new Set<string>();
  const ascii = (k: string) => /^[a-z]+$/.test(k);
  // Ids, in sorted order: each replacement must sort after the one before.
  const order = [...found.idPieces].filter(ascii).sort();
  const picks = ordered(
    order.map(k => ({
      key: k,
      fixed: kept(k, false),
      cands: candidates(pool, k.length),
      uses: found.pieces.get(k)!,
    })),
  );
  order.forEach((k, i) => {
    if (kept(k, false)) return;
    let w = picks[i];
    if (!w || used.has(w)) w = nearest(k, found.pieces.get(k)!, candidates(pool, k.length), used);
    memo.set(k, w);
    used.add(w);
  });
  for (const [k, uses] of found.pieces) {
    if (memo.has(k) || kept(k, false)) continue;
    if (!ascii(k)) {
      for (const cased of uses.keys()) memo.set(cased, otherLetter(cased, uses));
      continue;
    }
    const w = nearest(k, uses, candidates(pool, k.length), used);
    memo.set(k, w);
    used.add(w);
  }
  return memo;
}

/** The unused candidate nearest in width; a made-up word when every one is taken. */
function nearest(key: string, uses: Map<string, Set<FaceId>>, cands: string[], used: Set<string>) {
  let best = '',
    score = Infinity;
  const h = hash(key);
  for (let i = 0; i < cands.length; i++) {
    const w = cands[(i + h) % cands.length];
    if (used.has(w)) continue;
    const c = cost(w, uses);
    if (c < score) [best, score] = [w, c];
    if (c === 0) break;
  }
  if (best) return best;
  for (let n = 0; ; n++) {
    const made = [...key]
      .map((_, i) => (i % 2 ? 'aeiou' : 'bdfgklmnprstvz')[(h + n * 7 + i * 3) % (i % 2 ? 5 : 14)])
      .join('');
    if (!used.has(made)) return made;
  }
}

/**
 * The cheapest words for `items` that rise strictly in order, so renamed ids sort as the
 * originals did. A fixed item keeps its own word. Where no rising choice exists the order breaks
 * at a large cost; the caller replaces any word that comes out twice.
 */
function ordered(
  items: Array<{ key: string; fixed: boolean; cands: string[]; uses: Map<string, Set<FaceId>> }>,
): string[] {
  const BREAK = 1e9;
  let prev: Array<{ w: string; total: number }> = [];
  const back: number[][] = [],
    words: string[][] = [];
  for (const it of items) {
    const cands = it.fixed ? [it.key] : it.cands,
      totals: number[] = [],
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
      const c = it.fixed ? 0 : cost(w, it.uses);
      if (!prev.length) {
        totals.push(c);
        from.push(-1);
      } else if (low >= 0) {
        totals.push(c + prev[low].total);
        from.push(low);
      } else {
        totals.push(c + prev[any].total + BREAK);
        from.push(any);
      }
    }
    back.push(from);
    words.push(cands);
    prev = cands.map((w, k) => ({ w, total: totals[k] }));
  }
  const out: string[] = [];
  let at = prev.reduce((b, x, k) => (x.total < prev[b].total ? k : b), 0);
  for (let i = items.length - 1; i >= 0; i--) {
    out[i] = words[i][at];
    at = back[i][at];
  }
  return out;
}

// --- Rewrite -----------------------------------------------------------------------------------

function rewrite(source: string, declared: Set<string>, memo: Map<string, string>) {
  const swap = (p: string) => applyCase(p, memo.get(p) ?? memo.get(p.toLowerCase()) ?? p);
  const part = (x: string) => (declared.has(x) ? letters(x, 'label', swap, x => x) : x);
  const mapId = (value: string) => value.split(ID_PARTS).map(part).join('');
  const ids: Record<string, string> = {};
  const doc = readSource(source);
  walk(doc, {
    text: (value, _role, grammar) =>
      value
        .split('\n')
        .map(line => letters(line, grammar, swap, mapId))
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

type Drawing = { boxes: Box[]; faces: (role: Role) => FaceId[] } | { error: string };

/** The geometry of a diagram or a deck, and the faces its text is drawn in. */
async function drawing(source: string): Promise<Drawing> {
  try {
    const boxes: Box[] = [];
    const add = (prefix: string[], geo: ReturnType<typeof canonicalGeometry>) => {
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
      const laid = await layoutDeck(parseDeck(source));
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
          if (b.kind === 'diagram') add([l.name, b.id], canonicalGeometry(projectScene(b.scene)));
        }
      }
      const look = laid.slides[0]?.look;
      return { boxes, faces: facesOf(look, true) };
    }
    const scene = await compile(source),
      error = scene.diagnostics.find(d => d.level === 'error');
    if (error) return { error: error.message };
    add([], canonicalGeometry(projectScene(scene)));
    return { boxes, faces: facesOf(scene.look, false) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function facesOf(look: ResolvedAppearance | undefined, deck: boolean) {
  const title = look?.title.face ?? 'sans-600',
    note = look?.annotation.face ?? 'sans-500';
  const by: Record<Role, FaceId[]> = {
    node: [title],
    group: [look?.groupTitle.face ?? title],
    note: [note],
    heading: [title, note],
    prose: deck ? [...PROSE_FACES, title] : [title],
    detail: [look?.detail.face ?? note],
    code: [],
    hidden: [],
  };
  return (role: Role) => by[role];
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
