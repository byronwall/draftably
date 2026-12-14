import { isSection } from './slides';
import {
  bare,
  printSource,
  quoted,
  readSource,
  type SourceDoc,
  type HereBody,
  type Statement,
  type Word,
} from './syntax';

/**
 * Edits to a slide's own statements, for the editor's slide inspector. Each field writes one
 * statement: a block's line is rewritten in place, and a slide setting (subtitle, notes, build,
 * arrangement) is set, added in the slide's section or removed.
 */

/** A slide's section in `doc.lines`: its head, and the index of its last statement. */
export function sectionOf(doc: SourceDoc, line: number) {
  const head = doc.lines.findIndex(l => l.kind === 'statement' && l.line === line),
    heads = doc.lines.flatMap((l, i) =>
      l.kind === 'statement' && isSection(l.command) ? [i] : [],
    ),
    next = heads.find(i => i > head) ?? doc.lines.length;
  let end = next - 1;
  while (end > head && doc.lines[end].kind !== 'statement') end--;
  return { head, end, heads };
}

/** What a block's inspector shows: its quoted words, its settings and its body. */
export interface BlockSpec {
  /** Names of the quoted words, in order; the ones after `optional` may be left out. */
  words: string[];
  required: number;
  attrs: string[];
  body?: string;
}

export const BLOCK_SPECS: Record<string, BlockSpec> = {
  text: { words: ['Heading'], required: 0, attrs: ['color', 'frame'], body: 'Body' },
  stat: { words: ['Value', 'Label'], required: 2, attrs: ['delta', 'color'] },
  quote: { words: ['Quote'], required: 1, attrs: ['by'] },
  table: { words: ['Caption'], required: 0, attrs: [], body: 'Table' },
  image: { words: ['Caption'], required: 0, attrs: ['src', 'fit', 'alt'] },
  qr: {
    words: ['Caption'],
    required: 0,
    attrs: ['text', 'wifi', 'password', 'contact', 'ecc', 'style'],
  },
};

export interface BlockFields {
  words: string[];
  attrs: Record<string, string>;
  body?: string;
}

const indentOf = (lines: string[]) =>
  lines
    .filter(l => l.trim())
    .reduce<string | null>((a, l) => {
      const pad = /^\s*/.exec(l)![0];
      return a === null || pad.length < a.length ? pad : a;
    }, null) ?? '';

/** The fields of a block statement, as its inspector shows them. */
export function blockFields(s: Statement): BlockFields {
  const spec = BLOCK_SPECS[s.command],
    pad = s.body ? indentOf(s.body.lines) : '';
  return {
    words: s.args.filter(w => w.quoted).map(w => w.value),
    attrs: Object.fromEntries(
      (spec?.attrs ?? []).map(k => [k, s.attrs.find(([a]) => a === k)?.[1].value ?? '']),
    ),
    ...(s.body ? { body: s.body.lines.map(l => l.slice(pad.length)).join('\n') } : {}),
  };
}

/** The block statement with these fields: an empty optional word or setting is left out. */
export function withFields(s: Statement, f: BlockFields): Statement {
  const spec = BLOCK_SPECS[s.command],
    words = f.words.slice(0, spec.words.length);
  // A trailing empty optional word goes; one before a kept word stays, as `""`.
  while (words.length > spec.required && !words.at(-1)) words.pop();
  const known = new Set(spec.attrs),
    attrs: Array<[string, Word]> = [
      ...s.attrs.filter(([k]) => !known.has(k)),
      ...spec.attrs
        .filter(k => f.attrs[k]?.trim())
        .map(
          k => [k, keep(s.attrs.find(([a]) => a === k)?.[1], f.attrs[k].trim())] as [string, Word],
        ),
    ],
    // A body keeps its own indent; an empty one takes two spaces.
    pad = !s.body ? '' : s.body.lines.some(l => l.trim()) ? indentOf(s.body.lines) : '  ',
    body = s.body && f.body !== undefined ? hereBody(s.body, f.body, pad) : s.body;
  return {
    ...s,
    args: [...s.args.filter(w => !w.quoted), ...words.map(quoted)],
    attrs,
    ...(body ? { body } : {}),
  };
}

/** A heredoc body of `text`; a line that reads as its closing tag gets the tag a number. */
function hereBody(was: HereBody, text: string, pad: string): HereBody {
  const lines = text.split('\n').map(l => (l.trim() ? pad + l : '')),
    taken = new Set(lines.map(l => l.trim()));
  let tag = was.tag;
  for (let n = 2; taken.has(tag); n++) tag = `${was.tag}${n}`;
  return tag === was.tag ? { ...was, lines } : { tag, lines, close: tag };
}

/** An unchanged value keeps the way the author wrote it. */
const keep = (was: Word | undefined, v: string): Word => (was?.value === v ? was : word(v));
const word = (v: string): Word => (/^[\w.%+\-#/:]+$/.test(v) ? bare(v) : quoted(v));

/**
 * The file with the `command` statement read from `line` replaced. Throws when that line holds
 * something else: the file changed since the slide was drawn.
 */
export function replaceStatement(
  file: string,
  line: number,
  command: string,
  next: (s: Statement) => Statement,
) {
  const doc = readSource(file),
    at = doc.lines.findIndex(
      l => l.kind === 'statement' && l.line === line && l.command === command,
    );
  if (at < 0) throw new Error('The file changed since this slide was drawn. Try again.');
  doc.lines[at] = next(doc.lines[at] as Statement);
  return printSource(doc);
}

/** A slide's settings, as the inspector's Slide section shows them. */
export interface SlideFields {
  title: string;
  subtitle: string;
  /** One speaker note per line. */
  notes: string;
  build: 'off' | 'auto' | 'bullet' | 'block';
  arrange: 'auto' | 'row' | 'column';
}

const stmt = (command: string, args: Word[], attrs: Array<[string, Word]> = []): Statement => ({
  kind: 'statement',
  command,
  args,
  attrs,
  line: 0,
});

/**
 * The file with the slide on `line` set to these fields. The title rewrites the slide line; a
 * subtitle goes right under it; notes, build and arrangement replace their old lines where the
 * first of them was, or go at the end of the slide.
 */
export function setSlide(file: string, line: number, f: SlideFields): string {
  const doc = readSource(file),
    { head, end } = sectionOf(doc, line),
    slide = doc.lines[head] as Statement,
    id = slide.args[0].value,
    own = (i: number) => i > head && i <= end && doc.lines[i].kind === 'statement',
    find = (test: (s: Statement) => boolean) =>
      doc.lines.flatMap((l, i) => (own(i) && test(l as Statement) ? [i] : [])),
    isArrange = (s: Statement) =>
      s.command === 'layout' && s.args[0]?.value === id && s.args.length > 1;
  doc.lines[head] = { ...slide, args: [slide.args[0], quoted(f.title), ...slide.args.slice(2)] };
  const put = new Map<number, Statement[]>(),
    drop = new Set<number>(),
    set = (where: number[], lines: Statement[], at: number) => {
      where.forEach(i => drop.add(i));
      if (lines.length) put.set(where[0] ?? at, [...(put.get(where[0] ?? at) ?? []), ...lines]);
    };
  set(
    find(s => s.command === 'subtitle'),
    f.subtitle.trim() ? [stmt('subtitle', [quoted(f.subtitle.trim())])] : [],
    head,
  );
  set(
    find(isArrange),
    f.arrange === 'auto' ? [] : [stmt('layout', [bare(id), bare(f.arrange)])],
    end,
  );
  set(
    find(s => s.command === 'build'),
    f.build === 'off' ? [] : [stmt('build', [], f.build === 'auto' ? [] : [['by', bare(f.build)]])],
    end,
  );
  set(
    find(s => s.command === 'say'),
    f.notes
      .split('\n')
      .map(n => n.trim())
      .filter(Boolean)
      .map(n => stmt('say', [quoted(n)])),
    end,
  );
  const lines = doc.lines.flatMap((l, i) => {
    const added = put.get(i) ?? [];
    // A new line takes the place of the old one, or goes after the head or the slide's last line.
    if (drop.has(i)) return added;
    return [l, ...added];
  });
  return printSource({ ...doc, lines });
}

/** The fields of the slide on `line`, read from its statements. */
export function slideFields(file: string, line: number): SlideFields {
  const doc = readSource(file),
    { head, end } = sectionOf(doc, line),
    slide = doc.lines[head] as Statement,
    id = slide.args[0].value,
    own = doc.lines.slice(head + 1, end + 1).filter((l): l is Statement => l.kind === 'statement'),
    build = own.find(s => s.command === 'build'),
    by = build?.attrs.find(([k]) => k === 'by')?.[1].value,
    arrange = own.find(s => s.command === 'layout' && s.args[0]?.value === id)?.args[1]?.value;
  return {
    title: slide.args[1]?.value ?? '',
    subtitle: own.find(s => s.command === 'subtitle')?.args[0]?.value ?? '',
    notes: own
      .filter(s => s.command === 'say')
      .map(s => s.args[0]?.value ?? '')
      .join('\n'),
    build: !build ? 'off' : by === 'bullet' || by === 'block' ? by : 'auto',
    arrange: arrange === 'row' || arrange === 'column' ? arrange : 'auto',
  };
}

/** A deck's own title band: the `deck` title and the `subtitle` lines above the first section. */
export interface DeckFields {
  title: string;
  /** One subtitle per line. */
  subtitles: string;
}

/** Where the first slide or panel starts in `doc.lines`: the deck's own lines come before it. */
const firstSection = (doc: SourceDoc) => {
  const i = doc.lines.findIndex(l => l.kind === 'statement' && isSection(l.command));
  return i < 0 ? doc.lines.length : i;
};

/** The deck's title and subtitles, read from the lines above its first section. */
export function deckFields(file: string): DeckFields {
  const doc = readSource(file),
    top = doc.lines
      .slice(0, firstSection(doc))
      .filter((l): l is Statement => l.kind === 'statement');
  return {
    title: top.find(s => s.command === 'deck')?.args[0]?.value ?? '',
    subtitles: top
      .filter(s => s.command === 'subtitle')
      .map(s => s.args[0]?.value ?? '')
      .join('\n'),
  };
}

/**
 * The file with the deck's title and subtitles set. The title rewrites the `deck` line, or adds
 * one at the top; the subtitles replace the old lines where the first was, or go under the `deck`
 * line. An empty subtitle line is dropped.
 */
export function setDeck(file: string, f: DeckFields): string {
  const doc = readSource(file),
    end = firstSection(doc),
    at = (command: string) =>
      doc.lines.flatMap((l, i) =>
        i < end && l.kind === 'statement' && l.command === command ? [i] : [],
      ),
    deck = at('deck')[0],
    old = at('subtitle'),
    subs = f.subtitles
      .split('\n')
      .map(t => t.trim())
      .filter(Boolean)
      .map(t => stmt('subtitle', [quoted(t)])),
    title = f.title.trim(),
    // The subtitles go where the first old one was, else under the deck line, else on top.
    put = old[0] ?? (deck === undefined ? -1 : deck);
  const lines = doc.lines.flatMap((l, i) => {
    if (old.includes(i)) return i === put ? subs : [];
    if (i === deck) {
      const head = title ? [{ ...(l as Statement), args: [quoted(title)] }] : [];
      return i === put ? [...head, ...subs] : head;
    }
    return [l];
  });
  if (put < 0) lines.unshift(...subs);
  if (deck === undefined && title) lines.unshift(stmt('deck', [quoted(title)]));
  return printSource({ ...doc, lines });
}
