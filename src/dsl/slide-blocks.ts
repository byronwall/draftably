/**
 * The slide blocks other than text and the diagram: `stat`, `quote`, `table`, `image` and `qr`. Each is
 * read from its statement, measured at a width (the slide's fit search places it) and drawn from
 * that measurement, so `check`, SVG, PNG and PDF read one geometry. `src/dsl/slides.ts` arranges
 * them; this file owns what each one is.
 */
import { DslError, isIdentifier, type Statement } from './syntax';
import { alignOf, readTable as readCells, type Align } from '../model/code-table';
import {
  fontAttrs,
  layoutProse,
  proseSvg,
  readSpans,
  type ProseInk,
  type ProseLayout,
  type Span,
} from '../model/prose';
import { measureText, type FaceId } from '../model/fonts';
import {
  dataUri,
  IMAGE_LIMITS,
  imageSrcProblem,
  readImage,
  type ImageFiles,
  type ImageInfo,
} from '../model/image-file';
import { CONTRAST, ensureContrast, swatchFor, type ResolvedAppearance } from '../model/appearance';
import type { Rect } from '../model/types';
import { QR_QUIET, qrInks, qrMarkup, qrMatrix, readQr, type QrSpec } from '../model/qr';
import { esc } from '../model/xml';

/** Limits on a pasted table: a slide holds about ten rows, so these end in continuation or a note. */
export const TABLE_LIMITS = { rows: 200, columns: 12, cell: 300 } as const;

export interface StatBlock {
  kind: 'stat';
  id: string;
  value: string;
  label: string;
  /** `delta="+12%"`: drawn small beside the value, or under it, in the muted ink unless `color=`. */
  delta?: string;
  /** `color=`: the value's and the delta's family. */
  color?: string;
  line: number;
}

export interface QuoteBlock {
  kind: 'quote';
  id: string;
  spans: Span[];
  by?: string;
  line: number;
}

export interface TableBlock {
  kind: 'table';
  id: string;
  caption?: string;
  /** The header row, then the body rows: each cell's inline Markdown. */
  head: Span[][];
  rows: Span[][][];
  align: Align[];
  line: number;
}

export type ImageFit = 'contain' | 'cover' | 'bleed';

export interface ImageBlock {
  kind: 'image';
  id: string;
  caption?: string;
  src: string;
  fit: ImageFit;
  alt?: string;
  /** The file, read from its header; undefined draws a placeholder. */
  img?: ImageInfo;
  /** Why the file did not draw: an error from the host, or a warning that it has no file access. */
  problem?: { level: 'error' | 'warning'; message: string };
  /** A `qr` block: a QR code drawn in the picture's place, square, with no file. */
  qr?: QrSpec;
  line: number;
}

export type OtherBlock = StatBlock | QuoteBlock | TableBlock | ImageBlock;

/** The word that writes a block: its kind, except a `qr` block, which lays out as an image. */
export const blockCommand = <K extends string>(b: { kind: K; qr?: unknown }): K | 'qr' =>
  b.kind === 'image' && b.qr ? 'qr' : b.kind;

/** The words that make these blocks. */
export const BLOCK_WORDS = ['stat', 'quote', 'image', 'table', 'qr'] as const;

// --- Reading -----------------------------------------------------------------------------------

/** `[id] "quoted" ...`: the optional id, then the quoted words in order. */
function idAndQuoted(s: Statement, auto: string, usage: string) {
  const fail = (message: string): never => {
    throw new DslError(message, s.line);
  };
  let at = 0,
    id = auto;
  if (s.args[0] && !s.args[0].quoted) {
    if (!isIdentifier(s.args[0].value))
      fail(`Expected a ${s.command} id (letters, digits, _, . or -). ${usage}`);
    id = s.args[at++].value;
  }
  const words = s.args.slice(at);
  if (words.some(w => !w.quoted)) fail(`${s.command} takes an id and quoted text. ${usage}`);
  return { id, words: words.map(w => w.value), fail };
}

const attrsOf = (s: Statement, known: string[], usage: string) => {
  for (const [k] of s.attrs)
    if (!known.includes(k))
      throw new DslError(`Unknown ${s.command} attribute: ${k}. ${usage}`, s.line);
  return (k: string) => s.attrs.find(([key]) => key === k)?.[1].value;
};

const FAMILY = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export function readStat(s: Statement, auto: string): StatBlock {
  const usage = 'Write: stat [id] "68%" "fewer failed checkouts" delta="+12%" color=green.',
    { id, words, fail } = idAndQuoted(s, auto, usage),
    attr = attrsOf(s, ['delta', 'color'], usage);
  if (words.length !== 2 || !words[0].trim()) fail(`stat takes a value and a label. ${usage}`);
  if (s.body) fail('stat takes no body.');
  const delta = attr('delta'),
    color = attr('color');
  if (words[0].length > 24) fail('A stat value is a number or a few characters: at most 24.');
  if (words[1].length > 160) fail('A stat label is at most 160 characters.');
  if (delta !== undefined && (!delta.trim() || delta.length > 16))
    fail('delta= takes a short change such as delta="+12%".');
  if (color !== undefined && !FAMILY.test(color))
    fail(`Expected color=<family> such as color=green; got ${color}.`);
  return {
    kind: 'stat',
    id,
    value: words[0],
    label: words[1],
    ...(delta ? { delta } : {}),
    ...(color && color !== 'auto' ? { color } : {}),
    line: s.line,
  };
}

export function readQuote(s: Statement, auto: string): QuoteBlock {
  const usage = 'Write: quote [id] "I stopped getting paged at night." by="On-call engineer".',
    { id, words, fail } = idAndQuoted(s, auto, usage),
    attr = attrsOf(s, ['by'], usage);
  if (words.length !== 1 || !words[0].trim()) fail(`quote takes one quoted text. ${usage}`);
  if (s.body) fail('quote takes no body.');
  if (words[0].length > 400) fail('A quote on a slide is at most 400 characters; cut it.');
  const by = attr('by');
  if (by !== undefined && (!by.trim() || by.length > 120))
    fail('by= names who said it, in at most 120 characters.');
  return { kind: 'quote', id, spans: readSpans(words[0]), ...(by ? { by } : {}), line: s.line };
}

export function readTableBlock(s: Statement, auto: string): TableBlock {
  const usage =
      'Write: table [id] ["caption"] <<T, the rows (pipes, or two or more spaces between cells), then T.',
    { id, words, fail } = idAndQuoted(s, auto, usage);
  attrsOf(s, [], usage);
  if (words.length > 1) fail(`table takes one quoted caption. ${usage}`);
  if (!s.body) fail(`A table needs a body. ${usage}`);
  const lines = s.body!.lines;
  if (lines.length > TABLE_LIMITS.rows + 3)
    fail(`Limit: ${TABLE_LIMITS.rows} rows in a slide table. Show the rows that make the point.`);
  const t = readCells(lines),
    rows = t.rows.filter(r => r.length);
  const n = Math.max(0, ...rows.map(r => r.length));
  if (t.over)
    fail(`A row has ${t.over} cells but the header has fewer; give every column a header.`);
  if (n < 2 || rows.length < 2)
    fail(`A table needs a header row, a row of data and two or more columns. ${usage}`);
  if (n > TABLE_LIMITS.columns)
    fail(`Limit: ${TABLE_LIMITS.columns} columns in a slide table; this one has ${n}.`);
  if (rows.length - 1 > TABLE_LIMITS.rows)
    fail(`Limit: ${TABLE_LIMITS.rows} rows in a slide table. Show the rows that make the point.`);
  if (rows.some(r => r.some(c => c.length > TABLE_LIMITS.cell)))
    fail(`Limit: ${TABLE_LIMITS.cell} characters in a table cell.`);
  const cells = rows.map(r => r.map(c => readSpans(c)));
  return {
    kind: 'table',
    id,
    ...(words[0] !== undefined ? { caption: words[0] } : {}),
    head: cells[0],
    rows: cells.slice(1),
    align: alignOf({ ...t, rows }),
    line: s.line,
  };
}

/**
 * `image [id] ["caption"] src="file.png" fit=contain|cover|bleed alt="…"`. The file comes from
 * the host (`images`): a refused or missing one is an error, no host at all a warning; both draw a
 * placeholder the size the image would take, so the slide's layout holds.
 */
export function readImageBlock(s: Statement, auto: string, images?: ImageFiles): ImageBlock {
  const usage =
      'Write: image [id] ["caption"] src="img/floor.png" fit=contain|cover|bleed alt="What it shows".',
    { id, words, fail } = idAndQuoted(s, auto, usage),
    attr = attrsOf(s, ['src', 'fit', 'alt'], usage);
  if (words.length > 1) fail(`image takes one quoted caption. ${usage}`);
  if (s.body) fail('image takes no body.');
  const src = attr('src'),
    fit = attr('fit') ?? 'contain',
    alt = attr('alt');
  if (src === undefined) fail(`An image needs src=. ${usage}`);
  if (!['contain', 'cover', 'bleed'].includes(fit))
    fail(`Expected fit=contain|cover|bleed; got ${fit}.`);
  if (alt !== undefined && alt.length > 300) fail('alt= is at most 300 characters.');
  if (words[0] !== undefined && words[0].length > 200)
    fail('An image caption is at most 200 characters.');
  const block: ImageBlock = {
    kind: 'image',
    id,
    ...(words[0] !== undefined ? { caption: words[0] } : {}),
    src: src!,
    fit: fit as ImageFit,
    ...(alt !== undefined ? { alt } : {}),
    line: s.line,
  };
  const bad = imageSrcProblem(src!),
    file = images?.[src!];
  if (bad) block.problem = { level: 'error', message: bad };
  else if (!images)
    block.problem = {
      level: 'warning',
      message: `image src="${src}" needs file access, so it draws a placeholder here. Draw the deck with the draftably CLI or draftably open to read the file.`,
    };
  else if (!file)
    block.problem = {
      level: 'error',
      message: `image src="${src}": no such file next to the .draft.`,
    };
  else if ('error' in file) block.problem = { level: 'error', message: file.error };
  else {
    const read = readImage(file.bytes, src!);
    if ('error' in read) block.problem = { level: 'error', message: read.error };
    else block.img = read;
  }
  return block;
}

/**
 * `qr [id] ["caption"] text="https://…"`, or `wifi="Guest" password="…"`, or
 * `contact="Name; email; phone"`, with `ecc=` and `style=dots`: a QR code laid out as a square
 * image, so it takes an image's place beside text and its caption under it.
 */
export function readQrBlock(s: Statement, auto: string): ImageBlock {
  const usage =
      'Write: qr [id] ["caption"] text="https://…", or wifi="Guest" password="…", or contact="Ada Lovelace; ada@example.com".',
    { id, words, fail } = idAndQuoted(s, auto, usage);
  attrsOf(s, ['text', 'wifi', 'password', 'contact', 'ecc', 'style'], usage);
  if (words.length > 1) fail(`qr takes one quoted caption. ${usage}`);
  if (s.body) fail('qr takes no body.');
  if (words[0] !== undefined && words[0].length > 200)
    fail('A qr caption is at most 200 characters.');
  const qr = readQr(
    k => s.attrs.find(([key]) => key === k)?.[1],
    f => f || 'text',
    fail,
  );
  if (!qr) fail(`qr needs what to encode. ${usage}`);
  // Say what the code holds, never a Wi-Fi password.
  const alt = qr!.wifi
    ? `QR code to join the Wi-Fi network ${qr!.wifi.ssid}`
    : qr!.contact !== undefined
      ? `QR code of a contact card: ${qr!.contact.split(';')[0].trim()}`
      : `QR code: ${qr!.text}`;
  return {
    kind: 'image',
    id,
    ...(words[0] !== undefined ? { caption: words[0] } : {}),
    src: '',
    fit: 'contain',
    alt,
    qr: qr!,
    line: s.line,
  };
}

/** Refuse a deck with more images than one export may hold. */
export function checkImageCount(count: number, line: number) {
  if (count > IMAGE_LIMITS.count)
    throw new DslError(
      `Limit: ${IMAGE_LIMITS.count} images in a deck; this one has ${count}.`,
      line,
    );
}

// --- Type ---------------------------------------------------------------------------------------

/** The sizes these blocks draw in: a slide's `typeScale`, of which they read these. */
export interface BlockType {
  /** Pixels per ladder pixel (`pageScale`): 1 at 1080 high. */
  unit: number;
  floor: number;
  body: number;
  heading: number;
  nested: number;
  /** The largest a stat's value draws: `STAT_TOP` at 1080. */
  display: number;
  /** A quote: a step above body; a lone quote a step more. */
  quote: number;
  quoteAlone: number;
}

const scaleOf = (t: BlockType) => t.unit;

// --- Stats --------------------------------------------------------------------------------------

export interface PlacedStat extends Rect {
  kind: 'stat';
  id: string;
  value: { text: string; size: number; face: FaceId; w: number; y: number };
  /** The delta's start and baseline inside the block: beside the value, or under it. */
  delta?: { text: string; size: number; x: number; y: number };
  label: ProseLayout;
  labelY: number;
  color?: string;
}

/** The space a stat's value takes at value size `size`; a delta that does not fit beside it goes under it. */
const valueWidth = (b: StatBlock, size: number, face: FaceId) =>
  measureText(b.value, { face, size });

/**
 * The value size a band of stats shares: the largest step from `top` down to the heading at which
 * every value fits its column. Values in a row read as one set at one size.
 */
export function statSize(
  stats: StatBlock[],
  width: number,
  top: number,
  t: BlockType,
  look: ResolvedAppearance,
) {
  const face = look.title.face as FaceId;
  return (
    statSteps(t)
      .filter(x => x <= top + 1e-9)
      .find(size => stats.every(b => valueWidth(b, size, face) <= width)) ?? t.heading
  );
}

/**
 * The value steps of a stat, at 1080 high: the type scale's display steps and four above it, used
 * by stat values only, so a figure can be the largest thing on its slide and fill it.
 */
const STAT_STEPS = [192, 168, 144, 120, 96, 72, 56, 48, 40, 36, 32];
export const STAT_TOP = STAT_STEPS[0];

/** The stat value steps on this page, largest first, down to the heading. */
export const statSteps = (t: BlockType) =>
  STAT_STEPS.map(x => x * scaleOf(t)).filter(x => x >= t.heading - 1e-9);

export function measureStat(
  b: StatBlock,
  width: number,
  size: number,
  t: BlockType,
  look: ResolvedAppearance,
  lone: boolean,
  /** Put the delta under the value: true when it does not fit beside any value of the row. */
  under = false,
): Omit<PlacedStat, 'x' | 'y'> {
  const face = look.title.face as FaceId,
    vw = measureText(b.value, { face, size }),
    // A lone row's labels read two steps up, as a quote does, under the larger values.
    label = layoutProse([{ kind: 'para', level: 0, spans: readSpans(b.label), line: 0 }], width, {
      size: lone ? t.quote : t.body,
      heading: t.heading,
      tight: true,
    }),
    top = Math.max(3, size / 24) + size * 0.16,
    valueH = size * 1.08,
    beside = !under && !deltaUnder([b], width, size, t, look),
    // Under the value, the delta takes a line of its own at the body size.
    drop = b.delta && !beside ? t.body * 1.4 : 0,
    labelY = top + valueH + drop + t.body * 0.25,
    delta = b.delta
      ? beside
        ? { text: b.delta, size: t.body, x: vw + size * 0.16, y: top + valueH / 2 + size * 0.36 }
        : { text: b.delta, size: t.body, x: 0, y: top + valueH + t.body * 1.05 }
      : undefined;
  return {
    kind: 'stat',
    id: b.id,
    value: { text: b.value, size, face, w: vw, y: top },
    ...(delta ? { delta } : {}),
    label,
    labelY,
    ...(b.color ? { color: b.color } : {}),
    w: width,
    h: Math.round(labelY + label.h),
  };
}

/** Whether a delta in this row of stats goes under its value: one that does not fit beside does. */
export function deltaUnder(
  row: StatBlock[],
  width: number,
  size: number,
  t: BlockType,
  look: ResolvedAppearance,
) {
  const face = look.title.face as FaceId;
  return row.some(
    b =>
      !!b.delta &&
      measureText(b.value, { face, size }) +
        size * 0.16 +
        measureText(b.delta, { face, size: t.body }) >
        width,
  );
}

/** A stat's widest line: its value and delta, or its label. */
export const statInk = (p: Omit<PlacedStat, 'x' | 'y'>) =>
  Math.max(
    p.value.w,
    p.delta ? p.delta.x + measureText(p.delta.text, { face: p.value.face, size: p.delta.size }) : 0,
    p.label.w,
  );

/** A family's ink for text on `against`, held to the text contrast target. */
const familyInk = (look: ResolvedAppearance, family: string, against: string) =>
  ensureContrast(swatchFor(look, family, look.dark ? 300 : 700).fill, against, CONTRAST.connection);

export function statSvg(p: PlacedStat, look: ResolvedAppearance, ink: Inks) {
  // Value and label start at the column's left. A delta is muted: a fall is often good news, so
  // only `color=` gives it, and the value, a meaning.
  const size = p.value.size,
    x = p.x,
    value = p.color ? familyInk(look, p.color, ink.canvas) : ink.text,
    delta = p.color ? value : ink.muted,
    mid = p.y + p.value.y + (p.value.size * 1.08) / 2,
    out = [
      // A short rule in the accent marks each figure, as the title slide's bar does.
      `<rect x="${r(x)}" y="${r(p.y)}" width="${r(size * 0.8)}" height="${r(Math.max(3, size / 24))}" rx="${r(Math.max(1.5, size / 48))}" fill="${ink.accent}"/>`,
      `<text x="${r(x)}" y="${r(mid)}" dominant-baseline="central" ${fontAttrs(p.value.face, p.value.size)} fill="${value}">${esc(p.value.text)}</text>`,
    ];
  if (p.delta)
    out.push(
      // The delta sits small on the value's baseline, or on a line under it.
      `<text x="${r(x + p.delta.x)}" y="${r(p.y + p.delta.y)}" ${fontAttrs(p.value.face, p.delta.size)} fill="${delta}">${esc(p.delta.text)}</text>`,
    );
  out.push(
    proseSvg(p.label, p.x, p.y + p.labelY, {
      ...ink,
      text: ink.muted,
    }),
  );
  return out.join('');
}

// --- Quotes -------------------------------------------------------------------------------------

export interface PlacedQuote extends Rect {
  kind: 'quote';
  id: string;
  text: ProseLayout;
  by?: ProseLayout;
  byY: number;
  /** Room the opening mark takes left of the text. */
  indent: number;
  size: number;
}

export function measureQuote(
  b: QuoteBlock,
  width: number,
  size: number,
  t: BlockType,
  look: ResolvedAppearance,
): Omit<PlacedQuote, 'x' | 'y'> {
  const indent = size * 1.2,
    face: FaceId = look.title.face === 'serif-600' ? 'serif-600' : 'sans-400-italic',
    text = layoutProse([{ kind: 'heading', level: 0, spans: b.spans, line: 0 }], width - indent, {
      size,
      heading: size,
      headingFace: face,
      tight: true,
    }),
    by = b.by
      ? layoutProse(
          [{ kind: 'para', level: 0, spans: [{ text: `— ${b.by}` }], line: 0 }],
          width - indent,
          {
            size: t.body,
            heading: t.heading,
            tight: true,
          },
        )
      : undefined,
    byY = text.h + (by ? t.body * 0.55 : 0);
  return {
    kind: 'quote',
    id: b.id,
    text,
    ...(by ? { by } : {}),
    byY,
    indent,
    size,
    w: Math.min(width, indent + Math.max(text.w, by?.w ?? 0)),
    h: Math.round(byY + (by?.h ?? 0)),
  };
}

export function quoteSvg(p: PlacedQuote, ink: Inks) {
  const mark = p.size * 2.2;
  return (
    // The opening mark hangs in the indent, its top level with the first line's cap height.
    `<text x="${r(p.x - p.size * 0.04)}" y="${r(p.y + mark * 0.74)}" ${fontAttrs('serif-600', mark)} fill="${ink.accent}">“</text>` +
    proseSvg(p.text, p.x + p.indent, p.y, ink) +
    (p.by ? proseSvg(p.by, p.x + p.indent, p.y + p.byY, { ...ink, text: ink.muted }) : '')
  );
}

// --- Tables -------------------------------------------------------------------------------------

export interface PlacedTable extends Rect {
  kind: 'table';
  id: string;
  caption?: ProseLayout;
  /** Top of the header row inside the block. */
  top: number;
  /** Each column's place, width and alignment, and the padding inside it on each side. */
  cols: Array<{ x: number; w: number; align: Align; left: number; right: number }>;
  /** The header first; each row's top inside the block and its height. */
  rows: Array<{ y: number; h: number; cells: ProseLayout[] }>;
  pad: number;
  /** Pixels per 1080 px of page: the rules' widths. */
  scale: number;
}

/** A cell measured on one line, by text and size: a table is measured many times in a fit search. */
const natural = new Map<string, { w: number; word: number }>();

function cellWidths(spans: Span[], size: number) {
  const key = `${size}|${JSON.stringify(spans)}`;
  let hit = natural.get(key);
  if (!hit) {
    const one = layoutProse([{ kind: 'para', level: 0, spans, line: 0 }], 1e6, {
        size,
        heading: size,
        tight: true,
      }),
      words = spans.flatMap(sp =>
        sp.text.split(/\s+/).map(w =>
          measureText(w, {
            face: sp.code ? 'mono-500' : sp.bold ? 'sans-700' : 'sans-400',
            size,
          }),
        ),
      );
    hit = { w: one.w, word: Math.max(0, ...words) };
    if (natural.size > 20_000) natural.clear();
    natural.set(key, hit);
  }
  return hit;
}

const bold = (spans: Span[]): Span[] => spans.map(sp => (sp.code ? sp : { ...sp, bold: true }));

/**
 * A table at `width`: each column as wide as its widest cell on one line when they all fit, else
 * at least its longest word, with the room left shared by how much each column would take.
 * `wide` is how far the narrowest columns still run past `width`.
 *
 * A table alone on its slide is the slide's content: its type goes a step above the body when
 * it fits, and its columns share the width up to `LONE_TABLE` at 1080, from the title's left
 * edge, so it lines up with the title as text does.
 */
export function measureTable(
  b: TableBlock,
  width: number,
  t: BlockType,
  look: ResolvedAppearance,
  lone = false,
): Omit<PlacedTable, 'x' | 'y'> & { wide: number } {
  if (lone) {
    const up = tableAt(b, width, t, look, t.heading);
    if (up.wide <= 0) return spread(up, Math.min(width, LONE_TABLE * scaleOf(t)));
    return spread(tableAt(b, width, t, look, t.body), Math.min(width, LONE_TABLE * scaleOf(t)));
  }
  return tableAt(b, width, t, look, t.body);
}

/** The widest a lone table draws, at 1080 high: past this, rows are hard to follow. */
const LONE_TABLE = 1400;

/** `p` widened to `width`: each column takes a share of the room by its own width. */
function spread<T extends Omit<PlacedTable, 'x' | 'y'> & { wide: number }>(p: T, width: number): T {
  const sum = p.cols.reduce((a, c) => a + c.w, 0);
  if (sum >= width || p.wide > 0) return p;
  const k = width / sum;
  let x = 0;
  const cols = p.cols.map(c => {
    const col = { ...c, x, w: c.w * k };
    x += col.w;
    return col;
  });
  return { ...p, cols, w: Math.max(x, p.caption?.w ?? 0) };
}

function tableAt(
  b: TableBlock,
  width: number,
  t: BlockType,
  look: ResolvedAppearance,
  size: number,
): Omit<PlacedTable, 'x' | 'y'> & { wide: number } {
  const pad = size * 0.55,
    padY = size * 0.32,
    all = [b.head.map(bold), ...b.rows],
    n = b.head.length,
    face = look.title.face as FaceId,
    caption = b.caption
      ? layoutProse([{ kind: 'heading', level: 0, spans: [{ text: b.caption }], line: 0 }], width, {
          size: t.body,
          heading: Math.max(t.body, size),
          headingFace: face,
          tight: true,
        })
      : undefined,
    top = caption ? caption.h + t.body * 0.2 : 0,
    // The outer columns take no padding on their outer side, so the first column's text starts
    // at the caption's and the title's left edge.
    left = (c: number) => (c === 0 ? 0 : pad),
    right = (c: number) => (c === n - 1 ? 0 : pad);
  const nat = Array.from(
      { length: n },
      (_, c) => Math.max(...all.map(row => cellWidths(row[c] ?? [], size).w)) + left(c) + right(c),
    ),
    least = Array.from({ length: n }, (_, c) =>
      Math.min(
        nat[c],
        Math.max(...all.map(row => cellWidths(row[c] ?? [], size).word)) + left(c) + right(c),
      ),
    );
  const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
  let widths = nat,
    wide = 0;
  if (sum(nat) > width) {
    const extra = width - sum(least),
      give = nat.map((x, c) => x - least[c]),
      total = sum(give);
    widths = extra < 0 ? least : least.map((x, c) => x + (total ? (extra * give[c]) / total : 0));
    wide = Math.max(0, -extra);
  }
  const cols: PlacedTable['cols'] = [];
  let x = 0;
  for (let c = 0; c < n; c++) {
    cols.push({ x, w: widths[c], align: b.align[c] ?? 'left', left: left(c), right: right(c) });
    x += widths[c];
  }
  const rows: PlacedTable['rows'] = [];
  let y = top;
  for (const row of all) {
    const cells = cols.map((col, c) =>
        layoutProse(
          [{ kind: 'para', level: 0, spans: row[c] ?? [], line: 0 }],
          col.w - col.left - col.right,
          {
            size,
            heading: size,
            tight: true,
            floor: t.floor,
          },
        ),
      ),
      h = Math.max(...cells.map(l => l.h)) + 2 * padY;
    rows.push({ y, h, cells });
    y += h;
  }
  return {
    kind: 'table',
    id: b.id,
    ...(caption ? { caption } : {}),
    top,
    cols,
    rows,
    pad,
    scale: scaleOf(t),
    wide,
    w: Math.max(x, caption?.w ?? 0),
    h: Math.round(y),
  };
}

export function tableSvg(p: PlacedTable, ink: Inks) {
  const s = p.scale,
    right = p.x + p.cols.reduce((a, c) => a + c.w, 0),
    out: string[] = [];
  if (p.caption) out.push(proseSvg(p.caption, p.x, p.y, ink));
  const line = (y: number, color: string, width: number) =>
    `<rect x="${r(p.x)}" y="${r(y - width / 2)}" width="${r(right - p.x)}" height="${r(width)}" fill="${color}"/>`;
  p.rows.forEach((row, i) => {
    const y = p.y + row.y;
    // A rule under the header; hairlines between rows, light enough to read past.
    if (i === 1) out.push(line(y, ink.muted, Math.max(1.5, 2 * s)));
    else if (i > 1) out.push(line(y, ink.rule, Math.max(1, 1.2 * s)));
    row.cells.forEach((cell, c) => {
      const col = p.cols[c],
        inner = col.w - col.left - col.right,
        at = p.x + col.x + col.left;
      out.push(
        proseSvg(
          col.align === 'right'
            ? aligned(cell, inner, 'right')
            : col.align === 'center'
              ? aligned(cell, inner, 'center')
              : cell,
          at,
          y + (row.h - cell.h) / 2,
          ink,
        ),
      );
    });
  });
  return out.join('');
}

/** Each line of `l` moved right so it ends at `width` (or centres in it). */
function aligned(l: ProseLayout, width: number, how: 'right' | 'center'): ProseLayout {
  return {
    ...l,
    lines: l.lines.map(line => {
      const end = line.runs.at(-1) ? line.runs.at(-1)!.x + line.runs.at(-1)!.w : 0,
        dx = Math.max(0, how === 'right' ? width - end : (width - end) / 2);
      return { ...line, runs: line.runs.map(run => ({ ...run, x: run.x + dx })) };
    }),
  };
}

// --- Images -------------------------------------------------------------------------------------

export interface PlacedImage extends Rect {
  kind: 'image';
  id: string;
  /** Where the picture draws, inside the block; `cover` and `bleed` crop it to `clip`. */
  pic: Rect;
  clip: Rect;
  caption?: ProseLayout;
  /** Where the caption starts, from the block's left edge: a QR code's quiet zone in. */
  captionX?: number;
  captionY: number;
  fit: ImageFit;
  img?: ImageInfo;
  /** What a placeholder says, and the size it says it at. */
  alt: string;
  font: number;
  qr?: QrSpec;
}

/** A missing picture's shape: a landscape slot, so the slide's layout holds. */
const PLACEHOLDER_ASPECT = 4 / 3;

/**
 * An image in a slot `w` by `h`: `contain` keeps its aspect inside what the caption leaves,
 * `cover` fills that and crops evenly. The block is as wide as the picture.
 */
export function measureImage(
  b: ImageBlock,
  w: number,
  h: number,
  t: BlockType,
): Omit<PlacedImage, 'x' | 'y'> {
  const aspect = b.qr ? 1 : b.img ? b.img.w / b.img.h : PLACEHOLDER_ASPECT,
    capOf = (width: number) =>
      b.caption
        ? layoutProse([{ kind: 'para', level: 0, spans: readSpans(b.caption), line: 0 }], width, {
            size: t.nested,
            heading: t.heading,
            tight: true,
          })
        : undefined,
    gap = b.caption ? t.nested * 0.55 : 0;
  // The caption is measured at the slot's width first, to know the room it leaves.
  const first = capOf(Math.max(w, t.body * 8)),
    room = Math.max(1, h - (first ? first.h + gap : 0));
  let pw = w,
    ph = room;
  if (b.fit === 'contain') {
    pw = Math.min(w, room * aspect);
    ph = pw / aspect;
  }
  // A QR code's quiet zone is light space inside its square: its caption lines up with the
  // modules and takes the place of the zone under them.
  const quiet = b.qr ? (pw * QR_QUIET) / (qrMatrix(b.qr).size + 2 * QR_QUIET) : 0,
    caption = capOf(Math.max(pw - quiet, t.body * 8)),
    clip = { x: 0, y: 0, w: pw, h: ph },
    pic = coverRect(clip, aspect, b.fit !== 'contain');
  return {
    kind: 'image',
    id: b.id,
    pic,
    clip,
    ...(caption ? { caption } : {}),
    captionX: quiet,
    captionY: ph - quiet + gap,
    fit: b.fit,
    ...(b.img ? { img: b.img } : {}),
    ...(b.qr ? { qr: b.qr } : {}),
    alt: b.alt ?? b.caption ?? b.src,
    font: t.nested,
    w: Math.max(pw, quiet + (caption?.w ?? 0)),
    h: Math.round(ph + (caption ? gap + caption.h - quiet : 0)),
  };
}

/** The picture's rectangle in `r`: the same rectangle, or one that covers it, centred. */
function coverRect(r: Rect, aspect: number, cover: boolean): Rect {
  if (!cover) return { ...r };
  const w = Math.max(r.w, r.h * aspect),
    h = w / aspect;
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}

/** A bleed image: the whole page, cropped evenly. */
export function bleedImage(
  b: ImageBlock,
  page: { w: number; h: number },
  t: BlockType,
): PlacedImage {
  const aspect = b.img ? b.img.w / b.img.h : PLACEHOLDER_ASPECT,
    clip = { x: 0, y: 0, w: page.w, h: page.h };
  return {
    kind: 'image',
    id: b.id,
    x: 0,
    y: 0,
    w: page.w,
    h: page.h,
    pic: coverRect(clip, aspect, true),
    clip,
    captionY: 0,
    fit: 'bleed',
    ...(b.img ? { img: b.img } : {}),
    alt: b.alt ?? b.caption ?? b.src,
    font: t.nested,
  };
}

/**
 * How an export carries an image: a `data:` URI, or undefined when it cannot draw that format
 * (`resvg` has no WebP), so a placeholder draws instead. The default keeps the file's own bytes.
 */
export type ImageHref = (img: ImageInfo) => string | undefined;
export const embedImage: ImageHref = img => dataUri(img);

/** Inks a block draws in, on the page or on a bleed slide's scrim. */
export interface Inks extends ProseInk {
  /** What the text stands on, for contrast. */
  canvas: string;
  accent: string;
  /** A hairline between table rows. */
  rule: string;
}

export function imageSvg(
  p: PlacedImage,
  look: ResolvedAppearance,
  ink: Inks,
  href: ImageHref,
  uid: string,
) {
  const x = p.x + p.clip.x,
    y = p.y + p.clip.y,
    s = p.font / 30,
    link = p.img ? href(p.img) : undefined,
    out: string[] = [];
  if (p.qr) {
    // A code of a web link is a link too, so a reader of the PDF or SVG can click it.
    const web = /^https?:\/\/\S+$/i.test(p.qr.text);
    out.push(
      ...(web ? [`<a href="${esc(p.qr.text)}">`] : []),
      `<g data-image="${esc(uid)}" role="img" aria-label="${esc(p.alt)}">`,
      qrMarkup(p.qr, x, y, p.clip.w, qrInks(ink.text, ink.canvas), undefined, `${uid}-qr`),
      '</g>',
      ...(web ? ['</a>'] : []),
    );
  } else if (link) {
    const pic = `<image x="${r(p.x + p.pic.x - x)}" y="${r(p.y + p.pic.y - y)}" width="${r(p.pic.w)}" height="${r(p.pic.h)}" preserveAspectRatio="none" href="${link}"><title>${esc(p.alt)}</title></image>`;
    // `cover` and `bleed` crop to their slot: a nested viewport clips in browsers, resvg and PDF.
    out.push(
      `<svg x="${r(x)}" y="${r(y)}" width="${r(p.clip.w)}" height="${r(p.clip.h)}" viewBox="0 0 ${r(p.clip.w)} ${r(p.clip.h)}" overflow="hidden" data-image="${esc(uid)}" role="img" aria-label="${esc(p.alt)}">${pic}</svg>`,
    );
  } else {
    const box = swatchFor(look, 'slate', look.dark ? 800 : 100, 'group').fill,
      line = swatchFor(look, 'slate', look.dark ? 600 : 300).fill,
      size = p.font;
    out.push(
      `<g data-image="${esc(uid)}" data-placeholder="">`,
      `<rect x="${r(x)}" y="${r(y)}" width="${r(p.clip.w)}" height="${r(p.clip.h)}" fill="${box}" stroke="${line}" stroke-width="${r(2 * s)}" stroke-dasharray="${r(10 * s)} ${r(8 * s)}"/>`,
      `<text x="${r(x + p.clip.w / 2)}" y="${r(y + p.clip.h / 2)}" dominant-baseline="central" text-anchor="middle" ${fontAttrs('sans-400', size)} fill="${ink.muted}">${esc(clipText(p.alt, p.clip.w * 0.9, size))}</text>`,
      '</g>',
    );
  }
  if (p.caption)
    out.push(
      proseSvg(p.caption, p.x + (p.captionX ?? 0), p.y + p.captionY, { ...ink, text: ink.muted }),
    );
  return out.join('');
}

/** `text` cut with an ellipsis to fit `width` at `size`. */
function clipText(text: string, width: number, size: number) {
  if (measureText(text, { face: 'sans-400', size }) <= width) return text;
  let out = text;
  while (out.length > 1 && measureText(out + '…', { face: 'sans-400', size }) > width)
    out = out.slice(0, -1);
  return out.trimEnd() + '…';
}

const r = (n: number) => Math.round(n * 100) / 100;
