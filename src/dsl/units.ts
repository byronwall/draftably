import type { Shade } from '../model/appearance';
import type { Model, ModelObject } from './syntax';

export interface UnitStyle {
  line: number;
  color?: string;
  shade?: Shade;
  shape?: 'box' | 'circle' | 'diamond';
  icon?: string;
  columns?: number;
  size?: number;
  gap?: number;
  extent?: number;
  caption?: 'count' | 'ratio';
}
export interface UnitChart {
  style: UnitStyle;
  count: number;
  extent: number;
  prior: number;
  // Each occupant style corresponds to a single occupied slot or a waiting item.
  marks?: UnitStyle[];
  resource?: boolean;
  seated?: number;
  waiting?: number;
}

export function resolveUnits(
  m: Model,
  styles: Map<string, UnitStyle>,
  fail: (message: string, line: number) => never,
) {
  const by = new Map(m.objects.map(o => [o.id, o]));
  for (const [id, s] of styles) {
    const o = by.get(id);
    if (!o || o.type !== 'node') return fail('Expected a node for units ' + id + '.', s.line);
    o.units = s;
  }
  const members = m.objects.filter(o => !o.chart && (o.units || o.on || o.overflowOf || o.freeOf));
  if (!members.length) return;
  const hosts = new Map<ModelObject, ModelObject[]>(),
    queues = new Map<string, ModelObject>();
  const get = (id: string, o: ModelObject) => {
    const n = by.get(id);
    if (!n || n.type !== 'node') return fail('Unknown unit node ' + id + '.', o.line);
    return n;
  };
  for (const o of members) {
    const s = (o.units ??= { line: o.line });
    if (o.on) {
      const host = get(o.on, o);
      if (host.parent !== o.parent || host.on || host.freeOf || host.overflowOf || host === o)
        fail('on= must name a sibling resource.', o.line);
      if (s.columns !== undefined || s.extent !== undefined || s.gap !== undefined || s.caption)
        fail('Set grid options on ' + host.id + '.', s.line);
      if (!hosts.has(host)) hosts.set(host, []);
      hosts.get(host)!.push(o);
    }
    const ref = o.overflowOf ?? o.freeOf;
    if (ref) {
      if (o.count !== undefined || o.wasCount !== undefined || o.on || (o.freeOf && o.overflowOf))
        fail('A derived node takes exactly one count source.', o.line);
      if (o.overflowOf) {
        if (queues.has(ref)) fail('Duplicate queue for ' + ref + '.', o.line);
        queues.set(ref, o);
      }
    }
  }
  for (const [host, kids] of hosts) {
    if (!host.units) {
      host.units = { line: host.line };
      members.push(host);
    }
    if (host.units.icon) fail('A place needs an outline. Put the icon on its occupant.', host.line);
    if (queues.has(host.id) && kids.some(k => queues.has(k.id)))
      fail('Choose a resource queue or separate occupant queues.', host.line);
    // Layout order can change during a drag. Only source declarations set priority.
  }
  let budget = 5000;
  for (const o of members) {
    if (
      o.shape !== 'box' ||
      o.qr ||
      o.icon ||
      o.row ||
      o.label.includes('\n') ||
      (o.wasShape && o.wasShape !== 'box')
    )
      fail('Units need a single-line box. Put icons on the units line.', o.line);
    if (
      m.layouts.some(
        l =>
          l.scope === o.parent &&
          (l.unit || l.table || l.algorithm === 'sequence' || l.algorithm === 'timeline'),
      )
    )
      fail('Use units in a flow, lanes or ordinary cells.', o.line);
    const ref = o.overflowOf ?? o.freeOf;
    if (ref) {
      const p = get(ref, o);
      if (!hosts.has(p) && !(o.overflowOf && p.on))
        fail('Expected a resource or an occupant for ' + ref + '.', o.line);
      if (o.overflowOf && hosts.has(p) && (o.units?.icon || o.units?.shape || o.units?.color))
        fail('A combined queue inherits its occupants’ marks.', o.line);
      if (p.parent !== o.parent && !m.edges.some(e => e.source === p.id && e.target === o.id)) {
        const id = 'units.' + o.id;
        if (by.has(id) || m.edges.some(e => e.id === id))
          fail('Another object already uses the derived connection ID ' + id + '.', o.line);
        m.edges.push({
          id,
          unitTie: true,
          source: p.id,
          target: o.id,
          label: '',
          line: o.line,
          dashed: true,
          styled: true,
          head: 'none',
          from: 'auto',
          to: 'auto',
        });
      }
    }
    for (const value of [o.count, o.wasCount])
      if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value)))
        fail('Units need a whole numeric count.', o.line);
    budget -= Math.max(Number(o.count ?? 0), Number(o.wasCount ?? 0), o.units?.extent ?? 0, 1);
    if (budget < 0) fail('Limit: 5,000 units per diagram.', o.line);
  }
  function allocate(before: boolean) {
    const charts = new Map<ModelObject, UnitChart>();
    const present = (o: ModelObject) =>
      !m.appearance.compare || o.status !== (before ? 'added' : 'removed');
    const queueFor = (id: string) => {
      const q = queues.get(id);
      return q && present(q) ? q : undefined;
    };
    for (const o of members) {
      const missing = !present(o);
      const count = missing ? 0 : Number((before ? o.wasCount : undefined) ?? o.count ?? 1);
      const prior = before || o.on ? 0 : Number(o.wasCount ?? 0);
      charts.set(o, { style: o.units!, count, prior, extent: 0 });
    }
    for (const [host, kids] of hosts) {
      const h = charts.get(host)!;
      h.resource = true;
      const marks: UnitStyle[] = [],
        waiting: UnitStyle[] = [];
      h.marks = marks;
      for (const kid of kids) {
        const c = charts.get(kid)!;
        const placed = Math.min(h.count - marks.length, c.count),
          left = c.count - placed;
        c.seated = placed;
        c.waiting = 0;
        for (let i = 0; i < placed; i++) marks.push(c.style);
        const queue = queueFor(kid.id);
        if (queue) {
          const q = charts.get(queue)!;
          q.count = left;
          q.style = { ...c.style, ...q.style };
          if (queue.units?.shape) delete q.style.icon;
          if (queue.units?.icon) delete q.style.shape;
        } else if (queueFor(host.id)) {
          for (let i = 0; i < left; i++) waiting.push(c.style);
        } else c.waiting = left;
      }
      const queue = queueFor(host.id);
      if (queue) Object.assign(charts.get(queue)!, { count: waiting.length, marks: waiting });
      for (const o of members)
        if (o.freeOf === host.id) charts.get(o)!.count = h.count - marks.length;
    }
    return charts;
  }
  const current = allocate(false),
    older = m.appearance.compare ? allocate(true) : current;
  for (const o of members) {
    const c = current.get(o)!,
      old = older.get(o)!;
    const required = o.on
      ? Math.max(c.waiting ?? 0, old.waiting ?? 0)
      : Math.max(c.count, old.count, c.prior);
    const extent = c.style.extent ?? required;
    if (required > extent)
      fail(o.id + ' needs ' + required + ' positions. Increase extent=' + extent + '.', o.line);
    if (c.style.caption === 'ratio' && c.style.extent === undefined)
      fail('caption=ratio needs extent=.', o.line);
    if (o.freeOf) {
      budget -= extent - Math.max(1, c.style.extent ?? 0);
      if (budget < 0) fail('Limit: 5,000 units per diagram.', o.line);
    }
    c.extent = old.extent = extent;
    o.chart = c;
    if (older !== current) o.beforeChart = old;
  }
}
