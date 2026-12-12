/**
 * The paint of every drawn line, decided once (#751). The SVG export, the viewer, the timeline's
 * dependency marks and a slide's key all read this result, so a line and the key that explains
 * it can never disagree. It reads the drawn document: after the view, the stub fade and the
 * emphasis state have set each edge's `spot`. It needs no routes.
 */
import { contrast, lineInk, type ResolvedAppearance, type Shade } from './appearance';
import { drawnSwatch } from './colors';
import { ancestors } from './graph';
import { haloInk, isDiff, statusPaint } from './status';
import { timelineColor } from './timeline';
import type { Diagram } from './types';

export interface LinePaint {
  /** The stroke, the arrowhead and the label ink. */
  ink: string;
  /** The rule that won, highest first: a change mark, a ring, a fade or diff, `color=`, the theme. */
  by: 'status' | 'ring' | 'muted' | 'color' | 'theme';
  /** What the key lists: set only when `by` is `color`. */
  family?: string;
  shade?: Shade;
  /**
   * A casing color, when the fill the line draws on would hide its ink (under 4.5:1, the contrast
   * `lineInk` holds on the canvas). The ink never changes, so it stays the key's ink.
   */
  backing?: string;
}

/**
 * Each edge's paint, by id. A timeline link's quiet ink is measured on the timeline's fill, and a
 * line whose ink that fill would hide gets a backing.
 */
export function linePaints(doc: Diagram, look: ResolvedAppearance): Map<string, LinePaint> {
  const diff = isDiff(doc),
    fills = new Map<string, string>();
  for (const t of doc.layout.timelines ?? []) {
    const fill = t.scope === 'root' ? look.canvas : drawnSwatch(doc, look, t.scope, 'group').fill;
    for (const id of t.edges) fills.set(id, fill);
  }
  const out = new Map<string, LinePaint>();
  for (const e of doc.graph.edges) {
    const fill = fills.get(e.id),
      quiet = (plain: string) => (fill === undefined ? plain : timelineColor(look, 'muted', fill)),
      status = statusPaint(look, e.status).stroke;
    const paint: LinePaint = status
      ? { ink: status, by: 'status' }
      : e.spot === 'ring'
        ? { ink: haloInk(look), by: 'ring' }
        : diff || e.spot === 'dim'
          ? { ink: quiet(look.muted), by: 'muted' }
          : e.color
            ? {
                ink: lineInk(look, e.color, e.shade),
                by: 'color',
                family: e.color,
                ...(e.shade ? { shade: e.shade } : {}),
              }
            : { ink: quiet(look.connection), by: 'theme' };
    // A routed colored line is measured on every group it crosses: from each end up to the
    // nearest group around both ends. A plain line keeps the theme's own line, as before.
    const under =
      fill !== undefined
        ? [fill]
        : paint.by === 'color'
          ? crossed(doc, e.from, e.to).map(id => drawnSwatch(doc, look, id, 'group').fill)
          : [];
    if (under.some(f => contrast(paint.ink, f) < 4.5)) paint.backing = look.canvas;
    out.set(e.id, paint);
  }
  return out;
}

/**
 * The groups a line between two objects passes over: each end's groups, nearest first, up to and
 * including the nearest group around both ends. The line lies inside that group, so the groups
 * around it hold none of the line.
 */
function crossed(doc: Diagram, from: string, to: string): string[] {
  const a = ancestors(doc, from),
    b = ancestors(doc, to),
    shared = a.find(id => b.includes(id));
  const upTo = (list: string[]) => (shared ? list.slice(0, list.indexOf(shared)) : list);
  return [...new Set([...upTo(a), ...upTo(b), ...(shared ? [shared] : [])])];
}

/** The families the drawn lines wear: what a slide's key keeps for lines. */
export const wornColors = (paints: Map<string, LinePaint>) =>
  new Set([...paints.values()].flatMap(p => (p.by === 'color' ? [p.family!] : [])));
