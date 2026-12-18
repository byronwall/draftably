/** The color key drawn under an exported diagram, shared by `inspect --svg` and the editor's export. */
import {
  lineInk,
  NODE_SHADE,
  ICON_KEY_SHADE,
  swatchFor,
  type LegendEntry,
  type ResolvedAppearance,
} from './appearance';
import { measureText } from './fonts';
import {
  headOf,
  MARKER_SHAPES,
  MARKER_STROKE,
  markerFill,
  tailOf,
  type EndMarker,
} from './markers';
import { iconAt, type IconData } from './iconify';
import { MARKER, statusLabel, statusPaint, statusSwatch, type StatusCount } from './status';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The removed marker, a minus in a disc of radius `r`, centred at (x, y). */
export const markerMarkup = (x: number, y: number, ink: string, canvas: string, r = MARKER.r) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${ink}" stroke="${canvas}" stroke-width="${r / 4.5}"/>` +
  `<path d="M${x - r / 2},${y} h${r}" stroke="${canvas}" stroke-width="${r / 4}" stroke-linecap="round"/>`;

/** Space between entries that share a row. */
const GAP = 24;

/** Size of an entry's icon, drawn after its swatch. */
const LEGEND_ICON = 14;

/** Width of a row's swatch: a message's line is longer, for the marks at its ends. An icon
 * follows the swatch. A plain swatch and its icon grow with a slide's type (`look.scale`). */
const swatchW = (e: LegendEntry | undefined, k = 1) =>
  e?.caption
    ? -8 * k
    : e?.line && (e.head || e.tail)
      ? 44
      : e?.message && e.message !== 'action'
        ? 28
        : e?.image || (e?.icon && !e.family)
          ? LEGEND_ICON * k
          : 16 * k + (e?.icon ? (LEGEND_ICON + 6) * k : 0);

/** Width of one entry: its swatch, the gap after it, and its label. */
const entryW = (look: ResolvedAppearance, label: string, e?: LegendEntry) =>
  swatchW(e, look.scale) + 8 * look.scale + measureText(label, look.annotation);

/** A key line's ink: its `color=` family, or the theme's line color. */
export const rowInk = (look: ResolvedAppearance, e: LegendEntry) =>
  e.color ? lineInk(look, e.color, e.shade) : look.connection;

/** A mark at one end of a key's line, tip at `x`, as the drawing's `<marker>` draws it. */
function endMark(
  kind: EndMarker,
  x: number,
  y: number,
  tail: boolean,
  look: ResolvedAppearance,
  ink = look.connection,
) {
  if (kind === 'none') return '';
  // The mark's own `x` sits where the line stops, as `markerBox` places it.
  const s = MARKER_SHAPES[kind],
    at = tail
      ? `translate(${x + s.stop + s.x} ${y - s.h / 2}) scale(-1 1)`
      : `translate(${x - s.stop - s.x} ${y - s.h / 2})`;
  return `<path transform="${at}" d="${s.d}" fill="${markerFill(kind, ink, look.canvas)}" stroke="${ink}" stroke-width="${MARKER_STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** The mark of a kind of message: its line and ends, or a local action's box. A line row with ends draws the same way. */
function messageSwatch(e: LegendEntry, left: number, mid: number, look: ResolvedAppearance) {
  const ink = rowInk(look, e);
  if (e.message === 'action')
    return `<rect x="${left}" y="${mid - 6}" width="16" height="12" rx="3" fill="none" stroke="${ink}" stroke-width="1.4"/>`;
  const ends = e.message ? { message: e.message } : { head: e.head ?? 'none', tail: e.tail },
    [head, tail] = [headOf(ends), tailOf(ends)],
    stop = (k: EndMarker) => (k === 'none' ? 0 : MARKER_SHAPES[k].stop),
    right = left + swatchW(e);
  return (
    `<line x1="${left + stop(tail)}" y1="${mid}" x2="${right - stop(head)}" y2="${mid}" stroke="${ink}" stroke-width="1.4" stroke-linecap="round"${e.message === 'reply' || e.line === 'dashed' ? ' stroke-dasharray="5 5"' : ''}/>` +
    endMark(tail, left, mid, true, look, ink) +
    endMark(head, right, mid, false, look, ink)
  );
}

/**
 * Lay out the key: every `legend` entry, then every change mark used with its count, left to
 * right, starting a new row only where the next entry would pass `max`. A short key is one row
 * under the drawing. Zero size when there is nothing to show.
 */
export function legendSize(
  look: ResolvedAppearance,
  legend: LegendEntry[] = [],
  statuses: StatusCount[] = [],
  max = Infinity,
) {
  const k = look.scale,
    row = Math.round(look.annotation.lineHeight + 8 * k),
    entries: { legend?: LegendEntry; status?: StatusCount; label: string }[] = [
      ...legend.map(e => ({ legend: e, label: e.label })),
      ...statuses.map(s => ({ status: s, label: statusLabel(s) })),
    ];
  let x = 0,
    y = 0,
    w = 0;
  const items = entries.map(e => {
    const ew = entryW(look, e.label, e.legend);
    if (x && x + ew > max) {
      x = 0;
      y += row;
    }
    const at = { ...e, x, y, width: ew };
    w = Math.max(w, x + ew);
    x += ew + GAP * k;
    return at;
  });
  return { w, h: items.length ? y + row + 12 * k : 0, row, items };
}

export type LegendLayout = ReturnType<typeof legendSize>;

/**
 * SVG markup for the key laid out by `legendSize`, with its top-left corner at (x, y). `icons`
 * holds the data of the icons entries name.
 */
export function legendMarkup(
  look: ResolvedAppearance,
  key: LegendLayout,
  x: number,
  y: number,
  icons?: Record<string, IconData>,
) {
  const { row } = key,
    k = look.scale,
    { family, size, weight } = look.annotation;
  return key.items
    .map(e => {
      const left = x + e.x,
        top = y + 12 * k + e.y,
        mid = top + row / 2;
      let swatch: string;
      if (e.legend?.caption)
        return `<text x="${left}" y="${mid}" dominant-baseline="central" font-family="${esc(family)}" font-size="${size}" font-weight="${weight}" fill="${look.muted}">${esc(e.label)}</text>`;
      if (e.legend?.activation)
        // A short lifeline with a bar on it.
        swatch =
          `<line x1="${left + 8}" y1="${mid - 9}" x2="${left + 8}" y2="${mid + 9}" stroke="${look.muted}" stroke-width="1" stroke-dasharray="3 3"/>` +
          `<rect x="${left + 4}" y="${mid - 6}" width="8" height="12" rx="1.5" fill="${look.canvas}" stroke="${look.connection}" stroke-width="1.2"/>`;
      else if (e.legend?.message || e.legend?.head || e.legend?.tail)
        swatch = messageSwatch(e.legend, left, mid, look);
      else if (e.legend?.line) {
        // A line row draws a short connection in the style it explains.
        swatch = `<line x1="${left}" y1="${mid}" x2="${left + 16 * k}" y2="${mid}" stroke="${rowInk(look, e.legend)}" stroke-width="${1.4 * k}"${e.legend.line === 'dashed' ? ` stroke-dasharray="${5 * k} ${5 * k}"` : ''}/>`;
      } else if (e.legend?.image) {
        const d = LEGEND_ICON * k;
        swatch =
          '<image x="' +
          left +
          '" y="' +
          (mid - d / 2) +
          '" width="' +
          d +
          '" height="' +
          d +
          '" preserveAspectRatio="xMidYMid meet" href="' +
          esc(e.legend.image) +
          '"/>';
      } else if (e.legend?.icon && !e.legend.family) {
        swatch = '';
      } else if (e.legend) {
        const c = swatchFor(look, e.legend.family!, e.legend.shade ?? NODE_SHADE, 'node');
        swatch = box(left, top, row, `fill="${c.fill}" stroke="${c.stroke}"`, k);
      } else {
        // A change entry draws a box with that mark's fill, border, dash, fade and marker.
        const s = e.status!.status,
          p = statusPaint(look, s),
          c = statusSwatch(look, s, 'node');
        swatch =
          box(
            left,
            top,
            row,
            `fill="${c.fill}" stroke="${c.stroke}" stroke-width="${p.width ?? 1}"${p.dash ? ` stroke-dasharray="3 2"` : ''} opacity="${p.opacity}"`,
          ) +
          (p.marker ? markerMarkup(left + 16, top + (row - 12) / 2, c.stroke, look.canvas, 4) : '');
      }
      if (e.legend?.icon)
        swatch += iconAt(
          icons,
          e.legend.icon,
          left + swatchW(e.legend, k) - LEGEND_ICON * k,
          mid - (LEGEND_ICON * k) / 2,
          LEGEND_ICON * k,
          e.legend.color
            ? swatchFor(look, e.legend.color, e.legend.shade ?? ICON_KEY_SHADE).fill
            : look.text,
          `legend-icon-${e.x}-${e.y}`,
        );
      return (
        swatch +
        `<text x="${left + swatchW(e.legend, k) + 8 * k}" y="${mid}" dominant-baseline="central" font-family="${esc(family)}" font-size="${size}" font-weight="${weight}" fill="${look.text}">${esc(e.label)}</text>`
      );
    })
    .join('');
}

const box = (left: number, top: number, row: number, paint: string, k = 1) =>
  `<rect x="${left}" y="${top + (row - 12 * k) / 2}" width="${16 * k}" height="${12 * k}" rx="${3 * k}" ${paint}/>`;
