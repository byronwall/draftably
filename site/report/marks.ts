/** Where a pointer is on the marks layer, in the drawing's `viewBox` units. */
import { markBox, type Mark } from '../../src/model/report';

export interface Point {
  x: number;
  y: number;
}

function toSegment(p: Point, m: Extract<Mark, { kind: 'arrow' }>) {
  const dx = m.x2 - m.x1,
    dy = m.y2 - m.y1,
    t = Math.max(
      0,
      Math.min(1, ((p.x - m.x1) * dx + (p.y - m.y1) * dy) / (dx * dx + dy * dy || 1)),
    );
  return Math.hypot(p.x - m.x1 - t * dx, p.y - m.y1 - t * dy);
}

/** The last drawn mark within `reach` of `p`, or -1. An arrow counts along its line only. */
export function markAt(marks: Mark[], p: Point, reach: number) {
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i];
    if (m.kind === 'arrow') {
      if (toSegment(p, m) <= reach) return i;
      continue;
    }
    const b = markBox(m);
    if (
      p.x >= b.x - reach &&
      p.x <= b.x + b.w + reach &&
      p.y >= b.y - reach &&
      p.y <= b.y + b.h + reach
    )
      return i;
  }
  return -1;
}
