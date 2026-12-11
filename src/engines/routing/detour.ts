import type { Context } from './context.ts';
import { find, gapOf } from './find.ts';
import { pathLength } from './geometry.ts';
import { defaults } from './settings.ts';
import { DETOUR_RATIO } from './tuning.ts';

/**
 * A raised crossing cost does not send a line round the drawing (#879). After the improvement and
 * repair passes, each line over `DETOUR_RATIO` times the gap between its boxes is routed again at
 * the default crossing cost, and that route stands when the first is over `DETOUR_RATIO` times its
 * length. It runs after those passes because they weigh the whole drawing at the raised cost and
 * would take the detour back. Returns how many lines it shortened.
 */
export function undetour(ctx: Context) {
  const { s, edges, state, rawOptions } = ctx;
  if (rawOptions.quick || s.crossingPenalty <= defaults.crossingPenalty) return 0;
  const plain: Context = { ...ctx, s: { ...s, crossingPenalty: defaults.crossingPenalty } };
  let shortened = 0;
  for (const e of edges) {
    if (ctx.work.out) break;
    if (state.fixedPlans.has(e.id)) continue;
    const i = state.routes.findIndex(r => r.id === e.id),
      route = state.routes[i];
    if (route.blocked) continue;
    const length = pathLength(route.points);
    if (length <= DETOUR_RATIO * gapOf(ctx, e)) continue;
    const used = state.routes.filter((_, j) => j !== i),
      direct = find(plain, e, used, route);
    if (direct.blocked || length <= DETOUR_RATIO * pathLength(direct.points)) continue;
    state.routes[i] = direct;
    shortened++;
  }
  return shortened;
}
