import { pairSums } from './conflicts.ts';
import type { Context } from './context.ts';
import { standoffCost } from './cost.ts';
import { find, gapOf } from './find.ts';
import { pathLength } from './geometry.ts';
import { defaults } from './settings.ts';
import { CROSSING_SHARE, DETOUR_CAP } from './tuning.ts';

/**
 * A flat crossing cost does not send a line round the drawing (#879). After the improvement and
 * repair passes, each line over `DETOUR_CAP` times the gap between its boxes is routed again with
 * a crossing priced at most `CROSSING_SHARE` of that gap, so one crossing cannot outweigh a long
 * way round. That route stands when the first is over `DETOUR_CAP` times its length and longer by
 * half the default crossing cost, or by three quarters of the gap when the gap is shorter, and when it runs no closer to cards and shares no more with other
 * lines. It runs after those passes because they weigh the whole drawing at the full cost and
 * would take the detour back. Returns how many lines it shortened.
 */
// A shortcut must save at least half the default crossing cost to replace a detour.
const MIN_SAVING = defaults.crossingPenalty / 2;

export function undetour(ctx: Context) {
  const { s, edges, state, rawOptions } = ctx;
  if (rawOptions.quick || rawOptions.undetour === false) return 0;
  let shortened = 0;
  for (const e of edges) {
    if (ctx.work.out) break;
    if (state.fixedPlans.has(e.id)) continue;
    const i = state.routes.findIndex(r => r.id === e.id),
      route = state.routes[i];
    if (route.blocked) continue;
    const length = pathLength(route.points),
      gap = gapOf(ctx, e);
    // On a compact drawing the gap itself is short, so the saving it asks for shrinks with it.
    const min = Math.min(MIN_SAVING, 0.75 * gap);
    // No route is shorter than the gap, so skip a line that cannot save enough to be replaced.
    if (length - gap < Math.max(min, length * (1 - 1 / DETOUR_CAP))) continue;
    const price = Math.min(s.crossingPenalty, CROSSING_SHARE * gap),
      cheap: Context = { ...ctx, s: { ...s, crossingPenalty: price } };
    const used = state.routes.filter((_, j) => j !== i),
      direct = find(cheap, e, used, route);
    if (direct.blocked) continue;
    const saved = length - pathLength(direct.points);
    if (length <= DETOUR_CAP * (length - saved) || saved < min) continue;
    // A shorter route squeezed past cards or along other lines reads worse than the detour.
    if (
      standoffCost(direct.points, ctx.near) >
      standoffCost(route.points, ctx.near) + s.standoff / 2
    )
      continue;
    const was = pairSums(route.points, used, s.edgeGap),
      now = pairSums(direct.points, used, s.edgeGap);
    if (now.shared > was.shared || now.laneDeficit > was.laneDeficit) continue;
    state.routes[i] = direct;
    shortened++;
  }
  return shortened;
}
