/**
 * Moves for `draftably vary`: a flow direction for the root or one group, and `near` lines that put
 * a connected box or group beside its neighbour. Each is one line in the file. `vary` draws the
 * likeliest ones and adds them up while the drawing keeps getting easier to follow.
 *
 * A stated direction or `fit=` stays, and so does an object that already has a position line. A
 * `near` line may take a box out of a stated `row` or `column`, as one written by hand does.
 */
import type { Scene } from '../dsl/compile';
import type { DrawnRoute } from '../model/routes';
import type { Edit } from './variants';

export interface Move {
  /** What it places: a search uses one move for each. */
  key: string;
  edit: Edit;
}

/** Built-in recipes whose children `near` can place and a direction can turn. */
const OPEN = ['flow', 'row', 'column'];
/** Room between two boxes that a `near` line joins: plain, and above a label between them. */
const GAP = 48,
  LABEL_GAP = 56;
const FAN = 3;

const along = (r: DrawnRoute) =>
  r.points
    .slice(1)
    .reduce((n, p, i) => n + Math.hypot(p.x - r.points[i].x, p.y - r.points[i].y), 0);

/** Every move worth trying on this drawing, the ones that touch the longest lines first. */
export function moves(scene: Scene, routes: DrawnRoute[]): Move[] {
  const m = scene.model,
    by = new Map(m.objects.map(o => [o.id, o])),
    layouts = new Map(m.layouts.map(l => [l.scope, l])),
    root = layouts.get('root');
  /** Whether a scope places its children by a recipe or engine that a `near` line can adjust. */
  const open = (scope: string) => {
    const l = layouts.get(scope);
    return !l || !!l.engine || OPEN.includes(l.algorithm);
  };
  if (!open('root') || root?.mindmap || root?.orgchart) return [];

  const out: Array<Move & { reach: number }> = [],
    total = routes.reduce((n, r) => n + along(r), 0);
  const turn = (scope: string, attrs: Record<string, string>, reach: number) =>
    out.push({ key: `layout:${scope}`, edit: { kind: 'layout', scope, attrs }, reach });
  // `fit=` already compares both directions, with and without folds.
  if (!root || (root.algorithm === 'flow' && !root.engine && !root.fit)) {
    const stated = root && root.direction !== 'auto' ? root.direction : undefined;
    for (const direction of stated ? [stated] : ['right', 'down']) {
      if (!stated) turn('root', { direction }, total);
      if (root?.fold !== 'never') turn('root', { direction, fold: 'never' }, total);
    }
  }

  // An object and its groups, outermost last. A soft group places nothing, so it is left out.
  const chain = (id: string) => {
    const ids: string[] = [];
    for (let o = by.get(id); o; o = by.get(o.parent)) if (!o.frame) ids.push(o.id);
    return ids;
  };
  const chains = routes.map(r => ({ r, from: chain(r.from), to: chain(r.to), length: along(r) }));
  for (const g of m.objects) {
    if (g.type !== 'group' || g.frame || layouts.has(g.id)) continue;
    if (m.objects.filter(o => o.parent === g.id).length < 2) continue;
    const reach = chains
      .filter(c => c.from.includes(g.id) || c.to.includes(g.id))
      .reduce((n, c) => n + c.length, 0);
    if (reach) for (const direction of ['right', 'down']) turn(g.id, { direction }, reach);
  }

  // Each line joins two siblings: its ends, or the groups around them that share a parent.
  const fed = new Set<string>(),
    pairs = new Map<string, { a: string; b: string; reach: number; label: number }>();
  for (const { r, from, to, length } of chains) {
    const parent = from.find(id => to.includes(id)) ?? 'root',
      a = from[from.indexOf(parent) - 1] ?? (parent === 'root' ? from.at(-1) : undefined),
      b = to[to.indexOf(parent) - 1] ?? (parent === 'root' ? to.at(-1) : undefined);
    if (!a || !b || a === b || !open(parent)) continue;
    fed.add(b);
    const key = pairs.has(`${b} ${a}`) ? `${b} ${a}` : `${a} ${b}`,
      pair = pairs.get(key) ?? { a, b, reach: 0, label: 0 };
    pair.reach += length;
    pair.label = Math.max(pair.label, r.label?.w ?? 0);
    pairs.set(key, pair);
  }
  // A box taken out of its soft group would split the group's tint.
  const placed = new Set([
    ...m.hints.flatMap(h => ('ids' in h ? h.ids : h.type === 'size' ? [] : [h.id])),
    ...m.objects.filter(o => by.get(o.parent)?.frame).map(o => o.id),
  ]);
  const fan = new Map<string, number>();
  for (const { a } of pairs.values()) fan.set(a, (fan.get(a) ?? 0) + 1);
  for (const { a, b, reach, label } of pairs.values()) {
    const across = label ? Math.max(GAP, Math.ceil(label / 4) * 4 + 40) : GAP,
      down = label ? LABEL_GAP : GAP;
    // The target goes after its source in reading order, so its line never runs backward. Only a
    // start goes before its target: any other source stays with what feeds it. Three or more
    // targets of one source read as a row, so none leaves it.
    for (const [id, ref, side, gap] of [
      [b, a, 'right', across],
      [b, a, 'below', down],
      [a, b, 'left', across],
      [a, b, 'above', down],
    ] as const)
      if (!placed.has(id) && (id === b ? fan.get(a)! < FAN : !fed.has(id)))
        out.push({ key: `near:${id}`, edit: { kind: 'near', id, ref, side, gap }, reach });
  }
  return out.sort((x, y) => y.reach - x.reach).map(({ key, edit }) => ({ key, edit }));
}
