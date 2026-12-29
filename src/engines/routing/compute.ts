import { createContext, type Context } from './context.ts';
import { undetour } from './detour.ts';
import { find, retryLane, yieldSides } from './find.ts';
import { cmp } from './geometry.ts';
import { improve } from './improve.ts';
import { centre, nudge } from './nudge.ts';
import { planned } from './planned.ts';
import { repair } from './repair.ts';
import { tidy } from './tidy.ts';
import type { RouteInput, RoutingOptions, RoutingReport, RoutingResult } from './types.ts';

/**
 * Filled by `compute` when the detour pass shortened a line: `plain` finishes the same run without
 * that pass, as `compute` with `undetour: false` would, but from the routes and work the run had
 * before the pass instead of routing every line again.
 */
export interface Fork {
  plain?: () => RoutingResult;
}

/**
 * Routes every edge between boxes that stay where they are: each edge in turn (locked ones and
 * short ones first), then the improvement, repair, nudge and tidy passes unless `quick`.
 */
export function compute(
  input: RouteInput,
  rawOptions: RoutingOptions = {},
  fork?: Fork,
): RoutingResult {
  const ctx = createContext(input, rawOptions),
    { previous, edges, state } = ctx;
  // Planned routes stay as planned: the passes below trade a crossing for bends or a backwards
  // side, which the plan's ranks avoid.
  for (const e of edges) {
    if (rawOptions.stopWhenOut && ctx.work.out) {
      const now = ctx.metrics(state.routes);
      return {
        routes: state.routes,
        report: {
          ...now,
          initial: now,
          accepted: 0,
          nudged: 0,
          edges: state.routes.length,
          milliseconds: Date.now() - ctx.began,
          passes: 0,
          unfinished: 'lines',
          ...spentOf(ctx),
        },
      };
    }
    const plan = planned(ctx, e);
    if (plan) state.fixedPlans.add(e.id);
    const old = previous.get(e.id);
    state.routes.push(
      plan ?? yieldSides(ctx, e, state.routes, find(ctx, e, state.routes, old), old, true),
    );
  }
  ctx.work.lines = ctx.work.out;
  return finish(ctx, fork);
}

/** `spent` for the report: the steps used of `work`, when it was set. */
const spentOf = ({ rawOptions: { work }, work: { left } }: Context) =>
  work === undefined ? {} : { spent: Math.min(work, work - left) };

/** Run the quality passes with the routes in edge order. Fixed routes stay in their lanes. */
export function finish(ctx: Context, fork?: Fork): RoutingResult {
  const { rawOptions, work, facingFans, began, s, previous, edges, state, syncOpen, metrics } = ctx;
  const { openBands } = ctx;
  // Keep ordinary paths in place before a blocked lane tries a different approach.
  const recover = () => {
    for (const [i, route] of state.routes.entries()) {
      const e = edges[i];
      if (!route.blocked || (!e.autoLane && !e.yields)) continue;
      const others = state.routes.filter((_, j) => j !== i),
        old = previous.get(route.id);
      state.routes[i] = yieldSides(ctx, e, others, retryLane(ctx, e, others, route, old), old);
    }
  };
  if (rawOptions.quick) recover();
  syncOpen();
  const before = metrics(state.routes);
  const accepted = improve(ctx),
    repaired = repair(ctx);
  // The passes below replace routes and never change one in place, so the list, the work and
  // the open bands are all the run holds before the detour pass.
  const routesBefore = [...state.routes],
    workBefore = { ...work },
    openBefore = [...openBands];
  const shortened = undetour(ctx);
  if (shortened && fork)
    fork.plain = () => {
      state.routes = [...routesBefore];
      Object.assign(work, workBefore);
      openBands.clear();
      for (const id of openBefore) openBands.add(id);
      return rest(0);
    };
  return rest(shortened);

  function rest(shortened: number): RoutingResult {
    if (shortened) syncOpen();
    if (!rawOptions.quick) {
      recover();
      syncOpen();
    }
    const nudged = nudge(ctx),
      tidyOn = !rawOptions.quick && rawOptions.tidy !== false,
      tidied = tidyOn ? tidy(ctx) : 0,
      centred = tidyOn ? centre(ctx) : 0,
      routes = state.routes;
    for (const e of edges) {
      const r = e.wanted && routes.find(r => r.id === e.id);
      if (!r) continue;
      const yielded = (['from', 'to'] as const).filter(end => {
        const side = e.wanted![`${end}Side`];
        return side && side !== 'auto' && side !== r[`${end}Side`];
      });
      if (yielded.length) r.yielded = yielded;
    }
    routes.sort((a, b) => cmp(a.id, b.id));
    const report: RoutingReport = {
      ...metrics(routes),
      initial: before,
      accepted,
      ...(facingFans && !rawOptions.quick ? { repaired } : {}),
      nudged,
      ...(tidyOn ? { tidied, centred } : {}),
      ...(shortened ? { shortened } : {}),
      edges: routes.length,
      milliseconds: Date.now() - began,
      passes: rawOptions.quick ? 1 : s.passes,
      ...(work.out ? { unfinished: work.lines ? ('lines' as const) : ('passes' as const) } : {}),
      ...spentOf(ctx),
    };
    return { routes, report };
  }
}
