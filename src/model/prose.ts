/**
 * Slide prose: a Markdown subset read into items, and laid out into lines of styled runs.
 * `layoutProse` is the only place that wraps; a slide's fit (`src/dsl/slides.ts`) measures its
 * result and `proseSvg` draws the same lines, so a measured block never draws a different shape.
 *
 * The subset: paragraphs, `-` or `*` bullets nested by two spaces, `1.` numbered items, a `##`
 * heading, `**bold**`, `*italic*`, `` `code` ``, `[link](href)`, a reference `[phrase](@id)` and a
 * line anchor `{#id}` at the end of a line.
 */
import { FACES, FALLBACK, measureText, type FaceId, type FontRole } from './fonts';
import { safeHref } from './rich-text';
import { esc } from './xml';

export interface Style {
  bold?: true;
  italic?: true;
  code?: true;
  href?: string;
  /** `[phrase](@id)`: a reference to an object; milestone 2 draws its badge. */
  ref?: string;
}

export interface Span extends Style {
  text: string;
}

export interface ProseItem {
  /** `note`: a `note near=<text>.<anchor>` line, drawn under its anchor in the muted ink. */
  kind: 'heading' | 'para' | 'bullet' | 'number' | 'note';
  /** Bullets and numbered items: depth, 0 at the left. */
  level: number;
  /** Numbered items: the number as written. */
  n?: number;
  spans: Span[];
  /** `{#id}` at the end of the line. */
  anchor?: string;
  /** 1-based line in the body. */
  line: number;
}

const ANCHOR = /\s*\{#([A-Za-z_][A-Za-z0-9_-]*)\}\s*$/;
const BULLET = /^([-*])\s+(.*)$/;
const NUMBER = /^(\d{1,4})[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;

/** The body's lines with their shared indent removed. */
function dedent(lines: string[]) {
  const indents = lines.filter(l => l.trim()).map(l => l.length - l.trimStart().length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map(l => l.slice(cut).replace(/\s+$/, ''));
}

/** Read a body into items. A line that is not a marker continues the item above it. */
export function readProse(body: string[]): ProseItem[] {
  const items: ProseItem[] = [];
  let open: ProseItem | undefined,
    fenced = false;
  dedent(body).forEach((raw, i) => {
    if (raw.trim().startsWith('```')) fenced = !fenced;
    if (!raw.trim()) {
      open = undefined;
      return;
    }
    const indent = raw.length - raw.trimStart().length,
      level = Math.floor(indent / 2);
    let text = raw.trim();
    // A line inside a fenced sample is sample text: a `{#k}` there is not an anchor.
    const anchor = fenced ? undefined : ANCHOR.exec(text)?.[1];
    if (anchor) text = text.replace(ANCHOR, '');
    const bullet = BULLET.exec(text),
      number = NUMBER.exec(text),
      heading = HEADING.exec(text);
    let item: ProseItem | undefined;
    if (heading) item = { kind: 'heading', level: 0, spans: [], line: i + 1 };
    else if (bullet) item = { kind: 'bullet', level, spans: [], line: i + 1 };
    else if (number) item = { kind: 'number', level, n: Number(number[1]), spans: [], line: i + 1 };
    if (!item && open) {
      // A plain line continues the paragraph or item above it.
      open.spans.push({ text: ' ' }, ...readSpans(text));
      if (anchor) open.anchor = anchor;
      return;
    }
    item ??= { kind: 'para', level: 0, spans: [], line: i + 1 };
    item.spans = readSpans(heading?.[1] ?? bullet?.[2] ?? number?.[2] ?? text);
    if (anchor) item.anchor = anchor;
    items.push(item);
    open = item.kind === 'heading' ? undefined : item;
  });
  return items;
}

const LINK = /^\[([^\]\n]+)\]\(([^)\s]+)\)/;

/**
 * Whether a `*` or `**` at `i` opens a mark that `text` closes later: an unclosed one is a
 * literal asterisk, so it never sets the rest of the line in bold or italic.
 */
function closes(text: string, i: number, mark: '*' | '**') {
  if (!/\S/.test(text[i + mark.length] ?? '')) return false;
  for (let j = i + mark.length + 1; j < text.length; j++) {
    if (text[j] === '`') {
      const end = text.indexOf('`', j + 1);
      if (end > 0) j = end;
      continue;
    }
    if (mark === '**' && text.startsWith('**', j) && /\S/.test(text[j - 1])) return true;
    if (mark === '*' && text[j] === '*') {
      // `**` inside an italic run is bold, not the italic's end.
      if (text[j + 1] === '*') {
        j++;
        continue;
      }
      if (/\S/.test(text[j - 1])) return true;
    }
  }
  return false;
}

/** Inline marks: `**bold**` and `*italic*` toggle; code and links are read whole. */
export function readSpans(text: string): Span[] {
  const out: Span[] = [];
  let bold = false,
    italic = false,
    buf = '';
  const style = (): Style => ({
    ...(bold ? { bold: true } : {}),
    ...(italic ? { italic: true } : {}),
  });
  const flush = () => {
    if (buf) out.push({ text: buf, ...style() });
    buf = '';
  };
  for (let i = 0; i < text.length;) {
    const rest = text.slice(i);
    if (rest.startsWith('**') && (bold || closes(text, i, '**'))) {
      flush();
      bold = !bold;
      i += 2;
    } else if (rest.startsWith('**')) {
      buf += '**';
      i += 2;
    } else if (rest[0] === '*' && (italic || closes(text, i, '*'))) {
      flush();
      italic = !italic;
      i += 1;
    } else if (rest[0] === '`' && rest.indexOf('`', 1) > 0) {
      flush();
      const end = rest.indexOf('`', 1);
      out.push({ text: rest.slice(1, end), code: true });
      i += end + 1;
    } else if (LINK.test(rest)) {
      flush();
      const m = LINK.exec(rest)!;
      const href = safeHref(m[2]),
        target = m[2].startsWith('@') ? { ref: m[2].slice(1) } : href ? { href } : {};
      out.push({ text: m[1], ...style(), ...target });
      i += m[0].length;
    } else {
      buf += rest[0];
      i += 1;
    }
  }
  flush();
  return out;
}

/** Every `[phrase](@id)` reference in the items, in order. */
export const proseRefs = (items: ProseItem[]) =>
  items.flatMap(it => it.spans.flatMap(s => (s.ref ? [s.ref] : [])));

/** Sizes to lay prose out at: body type, heading type, and whether spacing is tightened. */
export interface ProseType {
  size: number;
  heading: number;
  tight: boolean;
  /** The face headings draw in: the theme's title face. Bold Inter when not given. */
  headingFace?: FaceId;
  /** The least size any text draws at; code, which reads a little smaller, stops here. */
  floor?: number;
  /** References that draw a numbered badge after their phrase, by id. */
  badges?: ReadonlyMap<string, number>;
  /** Type size of a badge's number. */
  badgeSize?: number;
  /** Nested list items and notes read a step under the body: a plain type hierarchy. */
  nested?: number;
}

/** A badge's circle against its number's size, and the gap before it. */
const BADGE = 1.5,
  BADGE_GAP = 0.14;

export interface ProseRun {
  text: string;
  /** From the block's left edge; `w` includes a code run's padding. */
  x: number;
  w: number;
  face: FaceId;
  size: number;
  /** `code` draws on a tint; `link` underlined; `ref` in the accent ink; `badge` a numbered disc. */
  mark?: 'code' | 'link' | 'ref' | 'badge';
  href?: string;
  ref?: string;
  /** A badge's number. */
  badge?: number;
}

export interface ProseLine {
  /** Top of the line box, from the block's top; the text centres in `h`. */
  y: number;
  h: number;
  runs: ProseRun[];
  /** A bullet or number, drawn left of the text. */
  marker?: ProseRun;
  heading?: true;
  anchor?: string;
  /** Index of the item the line belongs to. */
  item: number;
  /** A note line: where its bar is drawn. */
  note?: number;
}

export interface ProseLayout {
  lines: ProseLine[];
  /** The widest line's right edge, and the height of the whole block. */
  w: number;
  h: number;
}

/** The face a span draws in; `**` in a heading stays bold. There is no bold italic face. */
function faceOf(s: Style, heading: FaceId | undefined): FaceId {
  if (s.code) return 'mono-500';
  if (heading) return heading;
  if (s.bold) return 'sans-700';
  return s.italic ? 'sans-400-italic' : 'sans-400';
}

/** Code reads a little smaller than the words round it, as mono type runs wide. */
const CODE_SIZE = 0.88;
const CODE_PAD = 0.22;

interface Piece extends Style {
  text: string;
  face: FaceId;
  size: number;
  w: number;
  badge?: number;
}

/** A span's words: each a list of pieces with no space between them (`**3**,`). */
function words(spans: Span[], size: number, heading: FaceId | undefined, type?: ProseType) {
  const out: Piece[][] = [[]];
  for (const [i, s] of spans.entries()) {
    const face = faceOf(s, heading),
      at = s.code ? Math.min(size, Math.max(size * CODE_SIZE, type?.floor ?? 0)) : size;
    if (s.code) {
      // A code span is one chip, glued to the text round it; `breakLines` splits it at its spaces
      // only when it is wider than the line.
      const text = s.text.trim().replace(/\s+/g, ' ');
      if (text)
        out.at(-1)!.push({
          ...s,
          text,
          face,
          size: at,
          w: measureText(text, { face, size: at }) + 2 * CODE_PAD * at,
        });
      continue;
    }
    for (const part of s.text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        if (out.at(-1)!.length) out.push([]);
        continue;
      }
      out
        .at(-1)!
        .push({ ...s, text: part, face, size: at, w: measureText(part, { face, size: at }) });
    }
    // A reference's badge follows its last word, glued to it.
    const n = s.ref && spans[i + 1]?.ref !== s.ref ? type?.badges?.get(s.ref) : undefined;
    if (n !== undefined) {
      const b = type!.badgeSize ?? size;
      out.at(-1)!.push({
        text: String(n),
        ref: s.ref,
        badge: n,
        face: 'sans-700',
        size: b,
        w: size * BADGE_GAP + badgeWidth(n, b),
      });
    }
  }
  return out.filter(w => w.length);
}

/** The disc a badge draws: round for one digit, a pill for more. */
const badgeWidth = (n: number, size: number) =>
  Math.max(size * BADGE, measureText(String(n), { face: 'sans-700', size }) + size * 0.8);

const widthOf = (word: Piece[]) => word.reduce((sum, p) => sum + p.w, 0);

/**
 * The space after `word`, in the face and size of its last piece: a run glues the space into its
 * own text, so SVG draws it in that face. A mono space is twice an Inter space.
 */
const spaceAfter = (word: Piece[]) => {
  const p = word.at(-1)!;
  return measureText(' ', { face: p.face, size: p.size });
};

/** A word wider than `width` cut into pieces that fit, by character. */
function cut(word: Piece[], width: number): Piece[][] {
  const out: Piece[][] = [[]];
  let used = 0;
  for (const p of word)
    for (const ch of p.text) {
      const w = measureText(ch, p);
      if (used + w > width && out.at(-1)!.length) {
        out.push([]);
        used = 0;
      }
      const line = out.at(-1)!,
        last = line.at(-1);
      if (last && last.face === p.face && last.href === p.href && last.ref === p.ref)
        last.text += ch;
      else line.push({ ...p, text: ch });
      line.at(-1)!.w = measureText(line.at(-1)!.text, p);
      used += w;
    }
  return out;
}

/**
 * A word wider than the line with a code chip in it: the chip split at its spaces into chips that
 * each fit, greedily. The text before the chip stays on its first piece, the text after on its last.
 */
function splitChips(word: Piece[], width: number): Piece[][] {
  const at = word.findIndex(p => p.code && p.text.includes(' '));
  if (at < 0) return [word];
  const p = word[at],
    pad = 2 * CODE_PAD * p.size,
    chip = (text: string): Piece => ({ ...p, text, w: measureText(text, p) + pad }),
    parts: string[] = [];
  for (const w of p.text.split(' ')) {
    const last = parts.at(-1);
    if (last !== undefined && measureText(`${last} ${w}`, p) + pad <= width)
      parts[parts.length - 1] = `${last} ${w}`;
    else parts.push(w);
  }
  const out = parts.map(t => [chip(t)]);
  out[0].unshift(...word.slice(0, at));
  out.at(-1)!.push(...word.slice(at + 1));
  return out.flatMap(w => (widthOf(w) > width ? splitChips(w, width) : [w]));
}

/** Greedy line breaks; each space is measured in the face of the word before it. */
function breakLines(ws: Piece[][], width: number): Piece[][][] {
  const lines: Piece[][][] = [];
  let line: Piece[][] = [],
    used = 0;
  const fitted = ws
    .flatMap(w => (widthOf(w) > width ? splitChips(w, width) : [w]))
    .flatMap(w => (widthOf(w) > width ? cut(w, width) : [w]));
  for (const word of fitted) {
    const w = widthOf(word),
      space = line.length ? spaceAfter(line.at(-1)!) : 0;
    if (line.length && used + space + w > width) {
      lines.push(line);
      line = [];
      used = 0;
    }
    used += (line.length ? space : 0) + w;
    line.push(word);
  }
  if (line.length) lines.push(line);
  return lines.length ? lines : [[]];
}

const markOf = (p: Piece): ProseRun['mark'] =>
  p.badge !== undefined ? 'badge' : p.code ? 'code' : p.ref ? 'ref' : p.href ? 'link' : undefined;
const sameRun = (a: ProseRun, p: Piece) =>
  a.face === p.face &&
  a.size === p.size &&
  a.mark === markOf(p) &&
  a.href === p.href &&
  a.ref === p.ref;

/** One line's words as runs: a run never starts or ends on a space, so SVG keeps every gap. */
function runsOf(line: Piece[][], x0: number): ProseRun[] {
  const runs: ProseRun[] = [];
  let x = x0;
  line.forEach((word, i) => {
    if (i) x += spaceAfter(line[i - 1]);
    word.forEach((p, j) => {
      const last = runs.at(-1);
      // Within a word, or across a space between two words of one style, the run goes on.
      if (last && sameRun(last, p) && last.mark !== 'code' && last.mark !== 'badge') {
        const glue = j === 0 ? ' ' : '';
        last.text += glue + p.text;
        last.w = x + p.w - last.x;
      } else
        runs.push({
          text: p.text,
          x,
          w: p.w,
          face: p.face,
          size: p.size,
          ...(markOf(p) ? { mark: markOf(p) } : {}),
          ...(p.href ? { href: p.href } : {}),
          ...(p.ref ? { ref: p.ref } : {}),
          ...(p.badge !== undefined ? { badge: p.badge } : {}),
        });
      x += p.w;
    });
  });
  return runs;
}

/** The deepest indent a list draws; deeper items line up with it. */
const MAX_DEPTH = 3;

/**
 * Lay `items` out at `width`. Bullets hang: the marker sits in the indent and wrapped lines align
 * with the text after it. Each nested level indents by about one em.
 */
export function layoutProse(items: ProseItem[], width: number, type: ProseType): ProseLayout {
  const { size, tight } = type,
    lines: ProseLine[] = [],
    step = size * 1.2;
  let y = 0,
    prev: ProseItem | undefined,
    right = 0;
  for (const [index, item] of items.entries()) {
    const heading = item.kind === 'heading',
      note = item.kind === 'note',
      at = heading ? type.heading : item.level && type.nested ? type.nested : size,
      lh = Math.round(at * (heading ? 1.2 : 1.32)),
      list = item.kind === 'bullet' || item.kind === 'number';
    if (prev) {
      const inList =
        (list || note) &&
        (prev.kind === 'bullet' || prev.kind === 'number' || prev.kind === 'note');
      y +=
        size * (inList ? (tight ? 0.2 : 0.4) : heading ? (tight ? 0.6 : 0.9) : tight ? 0.45 : 0.7);
    }
    // Nesting past MAX_DEPTH draws at that depth, so deep lists keep to their column.
    const indent = list ? Math.min(item.level, MAX_DEPTH) * step : 0,
      marker = list ? (item.kind === 'bullet' ? (item.level ? '–' : '•') : `${item.n}.`) : '',
      markW = marker ? measureText(marker, { face: 'sans-400', size: at }) : 0,
      hang = list ? Math.max(at * 1.05, markW + at * 0.45) : 0,
      // A note hangs under the text of the item it is anchored to, after a bar.
      bar = note ? Math.max(0, item.level - 1) * step + (item.level ? size * 1.05 : 0) : 0,
      x0 = note ? bar + size * 0.6 : indent + hang,
      broken = breakLines(
        words(item.spans, at, heading ? (type.headingFace ?? 'sans-700') : undefined, type),
        Math.max(size * 4, width - x0),
      );
    broken.forEach((line, i) => {
      const runs = runsOf(line, x0);
      right = Math.max(right, runs.at(-1) ? runs.at(-1)!.x + runs.at(-1)!.w : 0);
      lines.push({
        y,
        h: lh,
        runs,
        ...(i === 0 && marker
          ? {
              marker: {
                text: marker,
                // A bullet centres in its hang; a number sits flush against the text.
                x:
                  item.kind === 'bullet' ? indent + (at * 0.9 - markW) / 2 : x0 - at * 0.45 - markW,
                w: markW,
                face: 'sans-400' as FaceId,
                size: at,
              },
            }
          : {}),
        ...(heading ? { heading: true as const } : {}),
        ...(i === 0 && item.anchor ? { anchor: item.anchor } : {}),
        item: index,
        ...(note ? { note: bar } : {}),
      });
      y += lh;
    });
    if (heading) y += size * (tight ? 0.15 : 0.3);
    prev = item;
  }
  return { lines, w: right, h: Math.round(y) };
}

/** Colors prose draws in. */
export interface ProseInk {
  text: string;
  muted: string;
  link: string;
  /** Tint behind code. */
  code: string;
  /** A reference's colors: its phrase, its badge's disc and the badge's number. */
  ref?: (id: string) => { text: string; fill: string; on: string };
}

/** Which lines a build step or state draws: by item index, hidden ones keep their space. */
export interface ProseShow {
  hidden?: (item: number) => boolean;
  /** Faded lines draw at this opacity. */
  faded?: (item: number) => boolean;
  fade?: number;
}

/** SVG font attributes for a face at a size. */
export const fontAttrs = (face: FaceId, size: number) => {
  const f = FACES[face];
  // Face ids start with their role (sans-, serif-, mono-), which names the fallback stack.
  const stack = `'${f.family}', ${FALLBACK[face.split('-')[0] as FontRole]}`;
  return `font-family="${esc(stack)}" font-size="${round(size)}" font-weight="${f.weight}"${f.style ? ` font-style="${f.style}"` : ''}`;
};

const round = (n: number) => Math.round(n * 100) / 100;

/** The lines of `layout` drawn with their top-left corner at `x`, `y`. */
export function proseSvg(
  layout: ProseLayout,
  x: number,
  y: number,
  ink: ProseInk,
  show: ProseShow = {},
) {
  const out: string[] = [];
  for (const line of layout.lines) {
    if (show.hidden?.(line.item)) continue;
    const mid = round(y + line.y + line.h / 2),
      faded = show.faded?.(line.item),
      text = line.note !== undefined ? ink.muted : ink.text;
    if (faded) out.push(`<g opacity="${show.fade ?? 0.45}">`);
    if (line.note !== undefined)
      out.push(
        `<rect x="${round(x + line.note)}" y="${round(y + line.y)}" width="${round(Math.max(2, line.h * 0.07))}" height="${line.h}" fill="${ink.muted}" opacity="0.5"/>`,
      );
    if (line.marker)
      out.push(
        `<text x="${round(x + line.marker.x)}" y="${mid}" dominant-baseline="central" ${fontAttrs(line.marker.face, line.marker.size)} fill="${ink.muted}">${esc(line.marker.text)}</text>`,
      );
    for (const r of line.runs) {
      if (r.mark === 'badge') {
        out.push(badgeSvg(x + r.x + r.w, mid, r, ink));
        continue;
      }
      if (r.mark === 'code')
        out.push(
          `<rect x="${round(x + r.x)}" y="${round(mid - r.size * 0.72)}" width="${round(r.w)}" height="${round(r.size * 1.44)}" rx="${round(r.size * 0.2)}" fill="${ink.code}"/>`,
        );
      const tx = x + r.x + (r.mark === 'code' ? CODE_PAD * r.size : 0),
        fill =
          r.mark === 'ref'
            ? (ink.ref?.(r.ref!).text ?? ink.link)
            : r.mark === 'link'
              ? ink.link
              : text,
        under = r.mark === 'link' ? ' text-decoration="underline"' : '',
        t = `<text x="${round(tx)}" y="${mid}" dominant-baseline="central" ${fontAttrs(r.face, r.size)} fill="${fill}"${under}${r.ref ? ` data-ref="${esc(r.ref)}"` : ''}>${esc(r.text)}</text>`;
      out.push(r.href ? `<a href="${esc(r.href)}">${t}</a>` : t);
    }
    if (faded) out.push('</g>');
  }
  return out.join('');
}

/**
 * A numbered badge whose right edge is at `right`, centred on `mid`: the same disc a reference's
 * object carries (`badgeAt`).
 */
function badgeSvg(right: number, mid: number, r: ProseRun, ink: ProseInk) {
  const w = badgeWidth(r.badge!, r.size);
  return badgeAt(
    right - w / 2,
    mid,
    r.badge!,
    r.size,
    ink.ref?.(r.ref!) ?? {
      fill: ink.link,
      on: '#FFFFFF',
    },
  );
}

/** A numbered disc centred at `cx`, `cy`, its number at `size`. */
export function badgeAt(
  cx: number,
  cy: number,
  n: number,
  size: number,
  ink: { fill: string; on: string },
  ring?: string,
) {
  const w = badgeWidth(n, size),
    h = size * BADGE;
  return (
    `<g class="slide-badge" data-badge="${n}"><rect x="${round(cx - w / 2)}" y="${round(cy - h / 2)}" width="${round(w)}" height="${round(h)}" rx="${round(h / 2)}" fill="${ink.fill}"${ring ? ` stroke="${ring}" stroke-width="${round(size * 0.14)}"` : ''}/>` +
    `<text x="${round(cx)}" y="${round(cy)}" dominant-baseline="central" text-anchor="middle" ${fontAttrs('sans-700', size)} fill="${ink.on}">${n}</text></g>`
  );
}
