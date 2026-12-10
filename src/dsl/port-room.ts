/**
 * Port room: a box whose side faces more lines than it has port slots grows along that side, so
 * every line can meet it there. Without the room the router sends the extra lines to another
 * side, often round the outside of a group (#849). The compiler lays the scene out once, plans
 * the room on that arrangement, and lays it out again with it, as it does for channels.
 */
import type { ModelEdge } from './syntax';

interface Box {
  id: string;
  type: string;
  shape?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How far in from a corner the router keeps a port (`slot`'s span), at each end of a side. */
const INSET = 12;
/** The router's default port gap. */
const PORT_GAP = 16;

/**
 * The size each box needs: a side faced by `k` lines, more than its slots at the port gap hold,
 * needs room for `k + 1` gaps, one spare for a line held level with its other end off the slots.
 * Only the side the router would pick for each line counts: the other end's middle lies past it,
 * mostly in that direction. `skip` names boxes that keep their size (a `size` line, an engine).
 */
export function planPortRoom(
  objects: Box[],
  edges: ModelEdge[],
  routing: { edgeGap?: number; portGap?: number } = {},
  skip: (id: string) => boolean = () => false,
): Map<string, { w?: number; h?: number }> {
  const byId = new Map(objects.map(o => [o.id, o])),
    pitch = Math.max(routing.portGap ?? PORT_GAP, routing.edgeGap ?? PORT_GAP),
    slots = (length: number) => 1 + 2 * Math.floor((length - 2 * INSET) / 2 / pitch + 1e-6),
    centre = (o: Box) => ({ x: o.x + o.w / 2, y: o.y + o.h / 2 }),
    counts = new Map<string, Record<'left' | 'right' | 'top' | 'bottom', number>>();
  const face = (n: Box, other: Box) => {
    const o = centre(other),
      c = centre(n),
      level = Math.abs(o.x - c.x) >= Math.abs(o.y - c.y);
    if (level) return o.x > n.x + n.w ? 'right' : o.x < n.x ? 'left' : undefined;
    return o.y > n.y + n.h ? 'bottom' : o.y < n.y ? 'top' : undefined;
  };
  for (const e of edges) {
    if (e.source === e.target) continue;
    const a = byId.get(e.source),
      b = byId.get(e.target);
    if (!a || !b) continue;
    for (const [n, other, side] of [
      [a, b, e.from],
      [b, a, e.to],
    ] as const) {
      // A side set in the file is the author's: it takes no part in the count.
      if (n.type !== 'node' || (side && side !== 'auto')) continue;
      const at = face(n, other);
      if (!at) continue;
      const c = counts.get(n.id) ?? { left: 0, right: 0, top: 0, bottom: 0 };
      c[at]++;
      counts.set(n.id, c);
    }
  }
  const room = new Map<string, { w?: number; h?: number }>();
  for (const [id, c] of counts) {
    const n = byId.get(id)!;
    if (skip(id) || !['box', 'pill', undefined].includes(n.shape)) continue;
    const need = (k: number, length: number) =>
      k > slots(length) ? 2 * INSET + (k + 1) * pitch : 0;
    const h = Math.max(need(c.left, n.h), need(c.right, n.h)),
      w = Math.max(need(c.top, n.w), need(c.bottom, n.w));
    if (h > n.h || w > n.w) room.set(id, { ...(h > n.h ? { h } : {}), ...(w > n.w ? { w } : {}) });
  }
  return room;
}
