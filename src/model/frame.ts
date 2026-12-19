/**
 * The frame round a diagram: the heading above the drawing and the key under it. `inspect --svg`,
 * the editor's exports and the viewer canvas all place them from here, so what the viewer shows is
 * what an export draws.
 */
import {
  resolveAppearance,
  type Heading,
  type LegendEntry,
  type ResolvedAppearance,
} from './appearance';
import { drawingBounds, type BoundedRoute } from './bounds';
import type { VisibleGraph } from './graph';
import { headingSize, subtitleMeasure, titleMeasure, type HeadingWrap } from './heading';
import { footnoteSize, type Footnote } from './footnote';
import { legendSize } from './legend';
import { placeNotes, type PlacedNote } from './note';
import { rectUnion } from './geometry';
import type { Diagram, Rect } from './types';
import { drawnLegend, usedStatuses, type StatusCount } from './status';

/** Space between the frame's edge and the drawing; the heading and the key align to it. */
export const FRAME_PAD = 40;
/** Narrowest frame a `diagram width=` line or a drag can set. */
export const MIN_FRAME_WIDTH = 160;

/** Space between the heading and the first frame note, and between notes. */
const NOTE_GAP = 8;

/** Measure the single drawing shown in the editor, including a comparison's merged version. */
export function drawingFrame(
  doc: Diagram,
  vg: VisibleGraph,
  rects: ReadonlyMap<string, Rect>,
  routes: readonly BoundedRoute[],
) {
  const look = resolveAppearance(doc.appearance),
    drawing = drawingBounds(doc, vg, rects, routes, FRAME_PAD),
    notes = placeNotes(doc, look, rects, routes),
    legend = drawnLegend(doc),
    statuses = usedStatuses(doc),
    heading = doc.appearance.heading;
  // A resize changes only the frame. Keep the drawing bounds and note placement between moves.
  return (width?: number) =>
    diagramFrame(
      look,
      width === undefined ? heading : { ...heading, width },
      legend,
      statuses,
      drawing,
      notes,
      doc.appearance.footnotes,
    );
}

/**
 * Lay out the frame round `area`, the drawing with `FRAME_PAD` already round it. The heading sits
 * above the area and the key at its bottom, both left-aligned with the drawing; footnotes sit
 * between the drawing and the key, wrapped to the frame. Frame notes stack
 * under the heading, and the area grows to hold anchored notes (`placeNotes`). The frame is at
 * least as wide as the heading, the notes, the key and the heading's `width`; extra width goes to
 * the right.
 */
export function diagramFrame(
  look: ResolvedAppearance,
  heading: Heading | undefined,
  legend: LegendEntry[],
  statuses: StatusCount[],
  drawing: Rect,
  notes: readonly PlacedNote[] = [],
  footnotes: readonly Footnote[] = [],
  mergedWrap?: HeadingWrap,
) {
  const anchored = notes.filter(n => !n.inFrame).map(n => n.rect),
    area = anchored.length ? rectUnion([drawing, rectUnion(anchored, FRAME_PAD)]) : drawing,
    inFrame = notes.filter(n => n.inFrame),
    // The saved width is a minimum. A comparison keeps the merged drawing's line breaks.
    wrapTo = (inner: number) =>
      mergedWrap ?? {
        title: titleMeasure(inner),
        subtitle: subtitleMeasure(look, inner),
      },
    content = Math.max(area.w - FRAME_PAD * 2, ...inFrame.map(n => n.rect.w)),
    own = headingSize(look, heading, wrapTo(content)),
    min = Math.max(content, own.w),
    naturalKey = legendSize(look, legend, statuses, min),
    natural = Math.max(min, naturalKey.w) + FRAME_PAD * 2,
    w = Math.max(natural, heading?.width ?? 0),
    inner = w - FRAME_PAD * 2,
    wrap = wrapTo(inner),
    lines = inner === content ? own : headingSize(look, heading, wrap),
    block = inFrame.reduce((h, n) => h + n.rect.h + NOTE_GAP, lines.h ? 0 : -NOTE_GAP),
    head = inFrame.length
      ? { w: Math.max(lines.w, ...inFrame.map(n => n.rect.w)), h: (lines.h || 20) + block }
      : lines,
    // The key flows left to right and wraps to the frame the drawing and heading set.
    key = inner === min ? naturalKey : legendSize(look, legend, statuses, inner),
    foot = footnoteSize(look, footnotes, inner),
    // With no key under them, footnotes need the frame's bottom margin themselves.
    footH = foot.h && !key.h ? foot.h + FRAME_PAD / 2 : foot.h,
    y = area.y - head.h,
    left = area.x + FRAME_PAD;
  // Frame notes start under the title and subtitle, which take the heading's height less its gap.
  let top = y + 28 + (lines.h ? lines.h - 20 + NOTE_GAP : 0);
  const placed = notes.map(n => {
    if (!n.inFrame) return n;
    const rect = { ...n.rect, x: left, y: top };
    top += n.rect.h + NOTE_GAP;
    return { ...n, rect };
  });
  return {
    x: area.x,
    y,
    w,
    h: area.h + head.h + footH + key.h,
    /** Width without the heading's `width`, which a drag never narrows past. */
    natural,
    head,
    key,
    heading: { x: left, y: y + 28, wrap },
    legend: { x: left, y: area.y + area.h - 12 + foot.h },
    /** The footnote block's top-left corner and layout. */
    foot: { ...foot, x: left, y: area.y + area.h - 12 },
    /** Every note, placed. */
    notes: placed,
  };
}

export type DiagramFrame = ReturnType<typeof diagramFrame>;
