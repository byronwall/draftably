/**
 * The paint of every drawn line, decided once (#751). The SVG export, the viewer, the timeline's
 * dependency marks and a slide's key all read this result, so a line and the key that explains
 * it can never disagree. It reads the drawn document: after the view has set each stub line's
 * `stub` and the emphasis state each edge's `spot`. It needs no routes; a routed line's casing, which
 * depends on where its route runs, comes from `routeBacking`.
 */
import { contrast, lineInk, type ResolvedAppearance } from './appearance';
import { drawnSwatch } from './colors';
import { haloInk, isDiff, statusPaint } from './status';
import { timelineColor } from './timeline';
import type { Surface } from './surface';
import type { Diagram, Point } from './types';

export interface LinePaint {
  /** The stroke, the arrowhead and the label ink. */
  ink: string;
  /** The stroke and arrowhead of a plain line, in a theme that draws them quieter than its label. */
  line?: string;
  /** The rule that won, highest first: a change mark, a stub fade, a ring, a fade or diff, `color=`, the theme. */
  by: 'status' | 'ring' | 'muted' | 'color' | 'theme';
  /** The `color=` family: set only when `by` is `color`. */
  family?: string;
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
      : e.stub
        ? { ink: quiet(look.muted), by: 'muted' }
        : e.spot === 'ring'
          ? { ink: haloInk(look), by: 'ring' }
          : diff || e.spot === 'dim'
            ? { ink: quiet(look.muted), by: 'muted' }
            : e.color
              ? {
                  ink: lineInk(look, e.color, e.shade),
                  by: 'color',
                  family: e.color,
                }
              : {
                  ink: quiet(look.connection),
                  by: 'theme',
                  ...(fill === undefined && look.line !== look.connection
                    ? { line: look.line }
                    : {}),
                };
    if (fill !== undefined && contrast(paint.ink, fill) < 4.5) paint.backing = look.canvas;
    out.set(e.id, paint);
  }
  return out;
}

/** What a line and its ends are stroked with; its label takes `ink`. */
export const strokeOf = (p: LinePaint) => p.line ?? p.ink;

/**
 * A routed line's casing: the canvas, where a fill its route passes over would hide its ink
 * (under 4.5:1). The export and the viewer each ask with the line's route and the surfaces they
 * draw, so both case the same lines. A colored line and a plain one get it (#978); a change mark,
 * a ring or a fade keeps its own ink.
 */
export function routeBacking(
  paint: LinePaint,
  points: Point[],
  under: (p: Point) => Surface,
  canvas: string,
): string | undefined {
  if (paint.by !== 'color' && paint.by !== 'theme') return undefined;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      if (
        contrast(paint.ink, under({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }).fill) <
        4.5
      )
        return canvas;
    }
  }
  return undefined;
}
