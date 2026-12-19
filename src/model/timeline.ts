/**
 * A timeline drawing as one display list. The compiler lays it out once (`dsl/timeline.ts`) and
 * both renderers, the editor canvas and the SVG export, draw the same marks, so they cannot drift.
 * Colors stay semantic until drawing time, so a dark color scheme repaints without a recompile.
 */
import {
  contrast,
  ensureContrast,
  mixColors,
  swatchFor,
  type ResolvedAppearance,
  type Shade,
} from './appearance';
import type { LinePaint } from './paint';
import type { Rect } from './types';

/** What a mark is painted with: a theme role, or a color family at a strong or soft step. */
export type TimelineInk =
  | 'text'
  | 'muted'
  | 'grid'
  | 'rule'
  | 'shade'
  | 'canvas'
  /** A link between rows: drawn in its line's paint (`linePaints`), through `paintedMarks`. */
  | 'link'
  | { family: string; tone?: 'strong' | 'ink' | 'soft' | 'track' | 'tint' }
  /** A color already decided: what `paintedMarks` gives a link's marks. Never stored. */
  | { paint: string };

export type TimelineFont = 'name' | 'detail' | 'key' | 'band' | 'small' | 'label' | 'caps';

/**
 * `id` names the edge a mark draws (a link between rows), so a renderer tags it with `data-id`.
 * `row` names the row a mark belongs to (its bar, labels and gutter text), so the editor can take
 * a deleted row's marks off the drawing before the compile draws the timeline again.
 */
export type TimelineMark = { id?: string; row?: string } & (
  | {
      k: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      ink: TimelineInk;
      w: number;
      dash?: string;
      round?: boolean;
    }
  | { k: 'rect'; x: number; y: number; w: number; h: number; ink: TimelineInk; r?: number }
  | { k: 'dot'; x: number; y: number; r: number; ink: TimelineInk }
  | { k: 'path'; d: string; ink: TimelineInk; stroke?: number }
  | {
      k: 'text';
      x: number;
      y: number;
      text: string;
      ink: TimelineInk;
      font: TimelineFont;
      anchor?: 'start' | 'middle' | 'end';
    }
);

/** A timeline as the diagram holds it: its scope, where its plan's origin sits, and its rows. */
export interface PlacedTimeline extends TimelinePlan {
  /** The group the timeline lays out, or `root`. */
  scope: string;
  /** Where the plan's origin sits as compiled. */
  x: number;
  y: number;
  /** The origin's offset from the scope group's box, so the marks follow the group when it moves. */
  dx: number;
  dy: number;
  /** Every node the timeline draws: its rows and milestones. */
  ids: string[];
  /** Lines between two of its rows, drawn as dependency arrows on the chart, not routed. */
  edges: string[];
}

export interface TimelinePlan {
  /** The area every mark covers, in world units. */
  bounds: Rect;
  /** Each line drawn between two rows: its points and label box, for public geometry. */
  links?: Record<
    string,
    { from: string; to: string; points: Array<{ x: number; y: number }>; label?: Rect }
  >;
  /** Where each row, band and milestone draws its title, so the editor edits it in place. */
  titles?: Record<string, { x: number; y: number; w: number; font: TimelineFont }>;
  /** Drawn under the rows (grid, shading, rules) and over them (bars, labels). */
  under: TimelineMark[];
  over: TimelineMark[];
}

/**
 * The type a timeline font role uses. Each role is one of the theme's bundled faces (the bold
 * title face, the regular detail face, the annotation face) at its own size, so measurement,
 * export and the viewer's font loading all use the same face. Only sizes change here.
 */
export function timelineFont(look: ResolvedAppearance, font: TimelineFont) {
  switch (font) {
    case 'name':
      return { ...look.detail, size: look.title.size, lineHeight: look.title.lineHeight };
    case 'key':
      return look.title;
    case 'band':
      return { ...look.title, size: look.title.size + 3 };
    case 'detail':
      return look.annotation;
    case 'label':
      return { ...look.detail, size: look.annotation.size + 1 };
    case 'caps':
      return { ...look.title, size: look.annotation.size - 0.5 };
    case 'small':
      return look.annotation;
  }
}

/**
 * A concrete color for an ink, drawn on `backdrop`: the canvas, or the fill of the group that
 * holds the timeline. Every tone is measured against that backdrop, so a timeline inside a group
 * reads as well as one on the page:
 * - bars and marks (`strong`) keep 3:1, and text in a family color (`ink`) keeps 4.5:1;
 * - a progress track is the row's color faded 70% into the backdrop, and a period's wash 89%,
 *   so both stay visible on any fill without competing with the bars;
 * - `canvas` is the backdrop itself, so label backings and ring centers vanish into it.
 * A link's marks come here already painted (`paintedMarks`): the paint is the line's own.
 */
export function timelineColor(
  look: ResolvedAppearance,
  ink: TimelineInk,
  backdrop: string = look.canvas,
): string {
  if (ink === 'link') throw new Error('A timeline link draws in its paint: use paintedMarks.');
  if (typeof ink === 'object' && 'paint' in ink) return ink.paint;
  if (typeof ink === 'object') {
    const tone = ink.tone ?? 'strong';
    const family = (shade: number) => {
      // A file's own family may define other shades only: take the nearest one it has.
      const have = [...(look.families.get(ink.family)?.keys() ?? [])];
      const near = have.length
        ? have.reduce((a, b) => (Math.abs(b - shade) < Math.abs(a - shade) ? b : a))
        : shade;
      return swatchFor(look, ink.family, near as Shade).fill;
    };
    const strong = ensureContrast(family(look.dark ? 400 : 600), backdrop, 3);
    // A dark backdrop (a dark theme, or a dark group in a light one) needs stronger washes.
    const deep = contrast(backdrop, '#ffffff') > contrast(backdrop, '#000000');
    switch (tone) {
      case 'ink':
        return readable(family(look.dark ? 300 : 700), backdrop, 4.5);
      case 'track':
        return mixUntil(backdrop, strong, deep ? 0.38 : 0.3, 1.3);
      case 'tint':
        return mixUntil(backdrop, strong, deep ? 0.16 : 0.11, 1.12);
      case 'soft':
        return family(look.dark ? 900 : 100);
      default:
        return strong;
    }
  }
  // Text, and the gridlines and rules mixed from it, hold 4.5:1 on a dark group fill too.
  const text = readable(look.text, backdrop, 4.5);
  switch (ink) {
    case 'text':
      return text;
    case 'muted':
      return readable(look.muted, backdrop, 4.5);
    case 'grid':
      return mixColors(backdrop, text, look.dark ? 0.12 : 0.07);
    case 'rule':
      return mixColors(backdrop, text, look.dark ? 0.45 : 0.38);
    case 'shade':
      return mixColors(backdrop, text, look.dark ? 0.1 : 0.05);
    case 'canvas':
      return backdrop;
  }
}

const escText = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const INKS = ['text', 'muted', 'grid', 'rule', 'shade', 'canvas', 'link'];
const FONTS = ['name', 'detail', 'key', 'band', 'small', 'label', 'caps'];

/** Whether stored data is a mark this module draws, with safe values in every string field. */
export function validMark(m: unknown): m is TimelineMark {
  if (!m || typeof m !== 'object') return false;
  const v = m as Record<string, unknown>,
    ink = v.ink as { family?: unknown; tone?: unknown } | string;
  const inkOk =
    typeof ink === 'string'
      ? INKS.includes(ink)
      : !!ink &&
        typeof ink === 'object' &&
        typeof ink.family === 'string' &&
        /^[\w-]+$/.test(ink.family) &&
        Object.keys(ink).every(k => k === 'family' || k === 'tone') &&
        (ink.tone === undefined ||
          ['strong', 'ink', 'soft', 'track', 'tint'].includes(ink.tone as string));
  if (!inkOk || (v.id !== undefined && typeof v.id !== 'string')) return false;
  switch (v.k) {
    case 'line':
      return (
        ['x1', 'y1', 'x2', 'y2', 'w'].every(k => num(v[k])) &&
        (v.dash === undefined || (typeof v.dash === 'string' && /^[\d. ]+$/.test(v.dash)))
      );
    case 'rect':
      return ['x', 'y', 'w', 'h'].every(k => num(v[k])) && (v.r === undefined || num(v.r));
    case 'dot':
      return ['x', 'y', 'r'].every(k => num(v[k])) && v.hollow === undefined;
    case 'path':
      return (
        typeof v.d === 'string' &&
        /^[MLQZ\d.,\s-]+$/.test(v.d) &&
        (v.stroke === undefined || num(v.stroke))
      );
    case 'text':
      return (
        num(v.x) &&
        num(v.y) &&
        typeof v.text === 'string' &&
        FONTS.includes(v.font as string) &&
        (v.anchor === undefined || ['start', 'middle', 'end'].includes(v.anchor as string)) &&
        v.full === undefined
      );
  }
  return false;
}

/**
 * `color` faded into `bg` at `start`, made a little stronger until it reaches `min` contrast, so a
 * wash stays visible on any fill without growing louder than it needs to.
 */
function mixUntil(bg: string, color: string, start: number, min: number) {
  let t = start,
    out = mixColors(bg, color, t);
  while (contrast(out, bg) < min && t < 0.9) out = mixColors(bg, color, (t += 0.02));
  return out;
}

/** A color moved toward `min` contrast on `bg`; when that search falls short, black or white. */
function readable(color: string, bg: string, min: number) {
  const out = ensureContrast(color, bg, min);
  if (contrast(out, bg) >= min) return out;
  return contrast('#000000', bg) >= contrast('#ffffff', bg) ? '#000000' : '#ffffff';
}

/** Where a timeline's marks sit now: beside its group's current box, or as compiled for root. */
export function timelineOrigin(t: PlacedTimeline, scopeRect: Rect | undefined) {
  return scopeRect ? { x: scopeRect.x + t.dx, y: scopeRect.y + t.dy } : { x: t.x, y: t.y };
}

/**
 * The marks with each link's marks in its line's paint, as `linePaints` decides it. Where the
 * paint has a backing, a casing in it goes under the line and arrowhead, and the label's backing
 * takes it, so the link reads on a fill close to its ink.
 */
export const paintedMarks = (marks: TimelineMark[], paints: Map<string, LinePaint>) =>
  marks.flatMap((m): TimelineMark[] => {
    const paint = m.id ? paints.get(m.id) : undefined;
    // A link whose line was just deleted keeps its marks until the timeline is laid out again;
    // it draws nothing meanwhile.
    if (!paint) return m.ink === 'link' ? [] : [m];
    const backing = paint.backing ? { paint: paint.backing } : undefined;
    if (m.ink === 'canvas') return [backing ? { ...m, ink: backing } : m];
    if (m.ink !== 'link') return [m];
    const inked = { ...m, ink: { paint: paint.ink } };
    if (!backing) return [inked];
    if (m.k === 'line') return [{ ...m, ink: backing, w: m.w + 3, round: true }, inked];
    if (m.k === 'path') return [{ ...m, ink: backing, stroke: (m.stroke ?? 0) + 3 }, inked];
    return [inked];
  });

/** One mark as SVG markup, for the string renderer. */
export function markSvg(look: ResolvedAppearance, m: TimelineMark, backdrop?: string): string {
  let out = shapeSvg(look, m, backdrop);
  if (m.id && (m.k === 'line' || (m.k === 'path' && m.stroke)))
    out = out.replace(/\/>$/, ' class="edge-stroke"/>');
  // A link may share its id with a row, so the viewer tells them apart by `data-kind`.
  return m.id ? `<g data-id="${escText(m.id)}" data-kind="edge">${out}</g>` : out;
}

function shapeSvg(
  look: ResolvedAppearance,
  m: TimelineMark,
  backdrop?: string,
  paint?: string,
): string {
  const c = paint ?? timelineColor(look, m.ink, backdrop);
  switch (m.k) {
    case 'line':
      return `<line x1="${m.x1}" y1="${m.y1}" x2="${m.x2}" y2="${m.y2}" stroke="${c}" stroke-width="${m.w}"${m.dash ? ` stroke-dasharray="${m.dash}"` : ''}${m.round ? ' stroke-linecap="round"' : ''}/>`;
    case 'rect':
      return `<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}"${m.r ? ` rx="${m.r}"` : ''} fill="${c}"/>`;
    case 'dot':
      return `<circle cx="${m.x}" cy="${m.y}" r="${m.r}" fill="${c}"/>`;
    case 'path':
      return m.stroke
        ? `<path d="${m.d}" fill="none" stroke="${c}" stroke-width="${m.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
        : `<path d="${m.d}" fill="${c}"/>`;
    case 'text': {
      const f = timelineFont(look, m.font);
      return `<text x="${m.x}" y="${m.y}" dominant-baseline="central"${m.anchor && m.anchor !== 'start' ? ` text-anchor="${m.anchor}"` : ''} font-family="${escText(f.family)}" font-size="${f.size}" font-weight="${f.weight}" fill="${c}">${escText(m.text)}</text>`;
    }
  }
}

/**
 * The whole timeline as SVG, with a transparent hit area over each row, so a click anywhere on a
 * row (its title, its bar) reaches that row. `hit` wraps each area, for example in a link. The
 * line and arrowhead of a link between rows get a transparent copy above them, the line a wider
 * one, so a click on the link reaches the link and not the row it crosses.
 */
export function timelineSvg(
  look: ResolvedAppearance,
  plan: TimelinePlan,
  rows: Array<{ id: string; rect: Rect }>,
  paints: Map<string, LinePaint>,
  hit: (id: string, markup: string) => string = (_id, markup) => markup,
  backdrop?: string,
): string {
  return [
    '<g class="timeline">',
    ...plan.under.map(m => markSvg(look, m, backdrop)),
    ...paintedMarks(plan.over, paints).map(m => markSvg(look, m, backdrop)),
    ...rows.map(({ id, rect: r }) =>
      hit(
        id,
        `<rect data-id="${escText(id)}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="transparent"/>`,
      ),
    ),
    ...plan.over.flatMap(m => {
      if (!m.id) return [];
      const at = `data-id="${escText(m.id)}" data-kind="edge"`,
        stroke = 'fill="none" stroke="transparent" stroke-width="10"';
      if (m.k === 'line')
        return [`<line ${at} x1="${m.x1}" y1="${m.y1}" x2="${m.x2}" y2="${m.y2}" ${stroke}/>`];
      if (m.k === 'path' && m.stroke) return [`<path ${at} d="${m.d}" ${stroke}/>`];
      // A label is left out: a second copy of its text would read twice in the SVG.
      if (m.k === 'text') return [];
      return [`<g ${at}>${shapeSvg(look, m, backdrop, 'transparent')}</g>`];
    }),
    '</g>',
  ].join('\n');
}
