import type { Diagram, NodeGeometry, NodeLayout } from '../model/types.ts';

/**
 * What the drawing shows while groups are collapsed: the group's card stands for everything in
 * it. The stored frame and the members keep their open geometry, which no engine may measure as
 * if it were drawn. With nothing collapsed, every object stands for itself.
 */
export function cards(doc: Pick<Diagram, 'graph' | 'collapsed'>) {
  const parents = new Map([...doc.graph.nodes, ...doc.graph.groups].map(n => [n.id, n.parentId])),
    collapsed = new Set(doc.collapsed);
  /** The object drawn for `id`: its outermost collapsed group, or itself. */
  const proxy = (id: string) => {
    let shown = id;
    if (collapsed.size)
      for (let p = parents.get(id); p; p = parents.get(p)) if (collapsed.has(p)) shown = p;
    return shown;
  };
  /** `r`, the stored box of `id`, at the size it is drawn. */
  const drawn = (id: string, r: NodeLayout): NodeLayout =>
    collapsed.has(id) ? { ...r, w: Math.min(r.w, 210), h: 58 } : r;
  return {
    proxy,
    drawn,
    /** Whether `id` is drawn itself, not hidden in a collapsed group. */
    visible: (id: string) => proxy(id) === id,
    /** The box a link that ends on `id` reaches in the drawing. */
    card: (nodes: NodeGeometry, id: string): NodeLayout => {
      const shown = proxy(id);
      return nodes[shown] && drawn(shown, nodes[shown]);
    },
  };
}
