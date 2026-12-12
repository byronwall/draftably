import { spanOf } from './conflicts.ts';
import { STANDOFF_WEIGHT, standoffLines, standoffRuns } from './cost.ts';
import {
  atMost,
  below,
  blockedRuns,
  compress,
  distance,
  EPS,
  round,
  segments,
} from './geometry.ts';
import { Heap } from './heap.ts';
import type { NearBox, Obstacle, Point, Route, RoutingSettings, Work } from './types.ts';

const FAR = 100000;
/** Search window margins round the two boxes, tried in turn; null is the whole grid. */
export const WINDOWS = [80, null];
/** A search window: only grid lines inside it are used. */
export interface Window {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** A route segment as the search costs it: its ends, direction, box, and its route's ends. */
interface Track {
  a: Point;
  b: Point;
  h: boolean;
  /** Its route's number: routes with one id share it. */
  route: number;
  first: Point;
  last: Point;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
/**
 * A* over the grid of lines through the ends, the obstacles' sides, the standoff bands and a lane
 * beside every routed line. Returns the cheapest path from `start` to `end`, or null when none
 * is found within `limit` visits or `work` runs out (which marks it `out`).
 */
export function search(
  start: Point,
  end: Point,
  obs: Obstacle[],
  used: Route[],
  s: RoutingSettings,
  near: NearBox[] = [],
  limit = 16000,
  win: Window | null = null,
  work?: Work,
) {
  if (work && work.left <= 0) {
    work.out = true;
    return null;
  }
  const xs = [start.x, end.x],
    ys = [start.y, end.y];
  // A wall's far side (`obsFor`) lies millions of units out: a line there would let a search
  // escape round the walls instead of failing.
  for (const r of obs)
    for (const [list, v] of [
      [xs, r.x],
      [xs, r.x + r.w],
      [ys, r.y],
      [ys, r.y + r.h],
    ] as Array<[number[], number]>)
      if (Math.abs(v) < FAR) list.push(v);
  standoffLines(near, xs, ys);
  for (const p of [start, end]) {
    xs.push(p.x - s.edgeGap, p.x + s.edgeGap);
    ys.push(p.y - s.edgeGap, p.y + s.edgeGap);
  }
  // Extra lanes beside existing paths allow rerouting without bundling them.
  for (const r of used)
    for (const p of r.points) {
      xs.push(p.x - s.edgeGap, p.x + s.edgeGap);
      ys.push(p.y - s.edgeGap, p.y + s.edgeGap);
    }
  xs.push(Math.min(...xs) - 32, Math.max(...xs) + 32);
  ys.push(Math.min(...ys) - 32, Math.max(...ys) + 32);
  // A window keeps only the grid lines inside it, with its own edges as the outermost lanes.
  const inX = (v: number) => !win || (v >= win.x0 && v <= win.x1),
    inY = (v: number) => !win || (v >= win.y0 && v <= win.y1);
  if (win) {
    xs.push(win.x0, win.x1);
    ys.push(win.y0, win.y1);
  }
  const X = [...new Set(xs.filter(inX).map(round))].sort((a, b) => a - b),
    Y = [...new Set(ys.filter(inY).map(round))].sort((a, b) => a - b),
    nx = X.length,
    ny = Y.length;
  // Laying out the grid costs a step per cell, before its arrays are made.
  if (work && (work.left -= nx * ny) < 0) {
    work.out = true;
    return null;
  }
  const startCell = Y.indexOf(round(start.y)) * nx + X.indexOf(round(start.x)),
    endCell = Y.indexOf(round(end.y)) * nx + X.indexOf(round(end.x));
  const heap = new Heap(),
    // Per grid state (cell * 2 + axis): best cost so far and the state it came from. Per grid
    // edge (lower cell * 2 + axis): its cost, NaN until computed.
    scores = new Float64Array(nx * ny * 2).fill(Infinity),
    prev = new Int32Array(nx * ny * 2).fill(-1),
    cache = new Float64Array(nx * ny * 2).fill(NaN);
  // A segment farther than this from a grid edge can neither cross, share nor run parallel
  // within the edge gap, so its cost terms are zero; skipping it changes no result.
  const reach = Math.max(s.edgeGap, EPS) + 1;
  // Every grid edge lies inside the grid's box. An obstacle, standoff box or route segment that
  // cannot reach that box can neither block nor cost an edge, so each list keeps only those that
  // can, in their original order (so sums add up identically).
  const gx0 = X[0],
    gx1 = X[nx - 1],
    gy0 = Y[0],
    gy1 = Y[ny - 1],
    obsIn = obs.filter(r => r.x < gx1 && r.x + r.w > gx0 && r.y < gy1 && r.y + r.h > gy0),
    nearIn = near.filter(
      r =>
        r.x - r.band < gx1 &&
        r.x + r.w + r.band > gx0 &&
        r.y - r.band < gy1 &&
        r.y + r.h + r.band > gy0,
    );
  // Compile route geometry once per search; avoid allocating paths and segment
  // arrays for every grid edge visited by A*. Touching terminals are excluded.
  const existing: Track[] = [],
    routeOf = new Map<string, number>();
  for (const r of used) {
    const box = spanOf(r.points);
    if (
      box.x1 < gx0 - reach ||
      box.x0 > gx1 + reach ||
      box.y1 < gy0 - reach ||
      box.y0 > gy1 + reach
    )
      continue;
    let route = routeOf.get(r.id);
    if (route === undefined) routeOf.set(r.id, (route = routeOf.size));
    for (const [a, b] of segments(r.points))
      existing.push({
        a,
        b,
        h: Math.abs(a.y - b.y) < EPS,
        route,
        first: r.points[0],
        last: r.points.at(-1)!,
        x0: Math.min(a.x, b.x),
        x1: Math.max(a.x, b.x),
        y0: Math.min(a.y, b.y),
        y1: Math.max(a.y, b.y),
      });
  }
  // Shared and parallel runs use the same tests and sums, in the same order.
  const gap = s.edgeGap,
    laneLimit = gap - 0.05,
    { crossingPenalty, sharedPenalty, parallelPenalty } = s;
  // Per grid line, the tracks within `reach` of it, in their order: rows first, then columns.
  let near0: number[][] | null = null,
    near1: number[][] | null = null;
  const reaching = (horizontal: boolean) => {
    const lines = horizontal ? Y : X,
      out: number[][] = lines.map(() => []);
    existing.forEach((t, k) => {
      const lo = horizontal ? t.y0 : t.x0,
        hi = horizontal ? t.y1 : t.x1;
      // The lines at which neither `hi < at - reach` nor `lo > at + reach`, tested as written;
      // the bounds only skip lines a unit or more past them.
      for (
        let j = below(lines, lo - reach - 1);
        j < lines.length && lines[j] <= hi + reach + 1;
        j++
      )
        if (!(hi < lines[j] - reach || lo > lines[j] + reach)) out[j].push(k);
    });
    return out;
  };
  // What a grid line's edges cost is worked out for the whole line at once, when the search first
  // reaches it, in these arrays: edge `i` of the line runs from grid line `i` to `i + 1` across
  // it. `shared` and `lanes` hold its shared length and lane deficit, `standoff` its standoff
  // before the weight, `walled` whether an obstacle blocks it.
  const most = Math.max(nx, ny),
    shared = new Float64Array(most),
    lanes = new Float64Array(most),
    standoff = new Float64Array(most),
    walled = new Uint8Array(most),
    // Where routes cross the line, as coordinates along it. A route meets the line at a point
    // once: `chain` links each crossing to the one before it of the same route on this line,
    // from `last` (per route, valid when `seenOn` names this line).
    crossings = new Float64Array(existing.length),
    chain = new Int32Array(existing.length),
    last = new Int32Array(routeOf.size),
    seenOn = new Int32Array(routeOf.size);
  // A grid line has fixed crossing points. Count each route once per point, then query the
  // sorted coordinates for every grid edge. Parallel costs keep their original summation order.
  // Fills `cache` for every edge of row `j` (`horizontal`, an index into Y) or column `j` (into X).
  function onLine(horizontal: boolean, j: number) {
    const at = horizontal ? Y[j] : X[j],
      bucket = horizontal ? (near0 ??= reaching(true))[j] : (near1 ??= reaching(false))[j];
    const lo = horizontal ? 'y' : 'x',
      size = horizontal ? 'h' : 'w',
      t0 = horizontal ? 'y0' : 'x0',
      t1 = horizontal ? 'y1' : 'x1';
    const along = horizontal ? X : Y,
      m = along.length - 1,
      // Rows are numbered from 1 and columns after them, so no line is 0, the arrays' first value.
      line = horizontal ? j + 1 : ny + j + 1;
    shared.fill(0, 0, m);
    lanes.fill(0, 0, m);
    standoff.fill(0, 0, m);
    walled.fill(0, 0, m);
    blockedRuns(
      horizontal,
      at,
      along,
      obsIn.filter(r => r[lo] - 1 < at && r[lo] + r[size] + 1 > at),
      walled,
    );
    if (near.length)
      standoffRuns(
        horizontal,
        at,
        along,
        nearIn.filter(r => r[lo] - r.band - 1 <= at && r[lo] + r[size] + r.band + 1 >= at),
        standoff,
      );
    let n = 0;
    for (const k of bucket) {
      const t = existing[k];
      if (horizontal === t.h) {
        // A run along the line adds to the edges it overlaps, track by track in their order, so
        // each edge's sums are the ones a pass over every track gives.
        const t0 = horizontal ? t.x0 : t.y0,
          t1 = horizontal ? t.x1 : t.y1,
          separation = Math.abs(at - (horizontal ? t.a.y : t.a.x)),
          shares = !(separation > EPS),
          lane = separation < laneLimit;
        if (!shares && !lane) continue;
        // An edge that ends at or before the run starts, or starts at or after it ends, overlaps
        // it by nothing.
        for (let i = Math.max(0, atMost(along, t0) - 1); i < m && along[i] < t1; i++) {
          const overlap = Math.min(along[i + 1], t1) - Math.max(along[i], t0);
          if (shares && overlap > EPS) shared[i] += overlap;
          if (overlap > 1 && lane) lanes[i] += (overlap * (gap - separation)) / gap;
        }
        continue;
      }
      if (at < t[t0] - EPS || at > t[t1] + EPS) continue;
      const px = horizontal ? t.a.x : at,
        py = horizontal ? at : t.a.y;
      if (
        ((Math.abs(px - start.x) < EPS && Math.abs(py - start.y) < EPS) ||
          (Math.abs(px - end.x) < EPS && Math.abs(py - end.y) < EPS)) &&
        ((Math.abs(px - t.first.x) < EPS && Math.abs(py - t.first.y) < EPS) ||
          (Math.abs(px - t.last.x) < EPS && Math.abs(py - t.last.y) < EPS))
      )
        continue;
      const v = horizontal ? px : py;
      let q = seenOn[t.route] === line ? last[t.route] : -1;
      while (q >= 0 && crossings[q] !== v) q = chain[q];
      if (q >= 0) continue;
      chain[n] = seenOn[t.route] === line ? last[t.route] : -1;
      seenOn[t.route] = line;
      last[t.route] = n;
      crossings[n++] = v;
    }
    const sorted = crossings.subarray(0, n).sort();
    // Per edge, the crossings from `lo - EPS` to `hi + EPS`: both ends only move forward. The
    // cost is `Infinity` through an obstacle, else the edge's length, standoff, crossings, shared
    // length and lane deficit, added in that order.
    const step = horizontal ? 2 : 2 * nx,
      weigh = near.length > 0;
    for (let i = 0, a = 0, b = 0, c = horizontal ? j * nx * 2 : j * 2 + 1; i < m; i++, c += step) {
      const lo = along[i],
        hi = along[i + 1];
      while (a < n && sorted[a] < lo - EPS) a++;
      while (b < n && sorted[b] <= hi + EPS) b++;
      cache[c] = walled[i]
        ? Infinity
        : hi -
          lo +
          (weigh ? standoff[i] * STANDOFF_WEIGHT : 0) +
          (b - a) * crossingPenalty +
          shared[i] * sharedPenalty +
          lanes[i] * parallelPenalty;
    }
  }

  for (const dir of [0, 1]) {
    const key = startCell * 2 + dir;
    scores[key] = 0;
    heap.push(key, 0, distance(start, end));
  }
  let result: number | null = null,
    visits = 0;
  while (heap.length && visits++ < limit) {
    if (work && --work.left < 0) {
      work.out = true;
      return null;
    }
    heap.pop();
    const ckey = heap.key,
      cg = heap.g;
    if (cg !== scores[ckey]) continue;
    const cell = ckey >> 1,
      dir = ckey & 1;
    if (cell === endCell) {
      result = ckey;
      break;
    }
    const x = cell % nx,
      y = (cell - x) / nx;
    for (let i = 0; i < 4; i++) {
      const nd = i & 1,
        xx = i === 0 ? x + 1 : i === 2 ? x - 1 : x,
        yy = i === 1 ? y + 1 : i === 3 ? y - 1 : y;
      if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
      const nc = yy * nx + xx,
        key = nc * 2 + nd,
        // The grid edge between two neighbouring cells: the lower cell, and which way it runs.
        ck = (cell < nc ? cell : nc) * 2 + nd;
      let k = cache[ck];
      if (k !== k) {
        if (nd === 0) onLine(true, y);
        else onLine(false, x);
        k = cache[ck];
      }
      if (k === Infinity) continue;
      const g = cg + k + (dir !== nd ? s.bendPenalty : 0);
      if (g >= scores[key] - 0.001) continue;
      scores[key] = g;
      prev[key] = ckey;
      heap.push(key, g, g + Math.abs(X[xx] - end.x) + Math.abs(Y[yy] - end.y));
    }
  }
  if (result === null) return null;
  const ps: Point[] = [];
  for (let k = result; k !== -1; k = prev[k]) {
    const cell = Math.floor(k / 2);
    ps.push({ x: X[cell % nx], y: Y[Math.floor(cell / nx)] });
  }
  return compress(ps.reverse());
}
