import {
  RouteLab,
  type PriorRoute,
  type Route,
  type RoutingReport,
  type RoutingResult,
} from '../engines/routing-engine';
import { TITLE_CLEAR } from '../engines/routing/tuning';
import {
  clamp,
  contains,
  cornerAt,
  inside,
  manhattan,
  overlaps,
  rounded,
  roundedPath,
  type Corners,
} from './geometry';
import { resolveAppearance, type ResolvedAppearance } from './appearance';
import { measureText, truncateText } from './fonts';
import { SOFT_PAD, SOFT_TITLE } from '../dsl/frame';
import {
  ACTION_PAD,
  actionSize,
  edgeLabelLines,
  edgeLabelSize,
  edgeIconRoom,
  LABEL_NARROW_WRAPS,
  groupTitleAt,
  ICON_TILE,
  isService,
  SELF_LOOP,
  nodeLook,
  wordsOf,
  wordsRect,
  type LineLabel,
} from './labels';
import { isBare } from './colors';
import { ARROW_HALF_HEIGHT, ARROW_REACH, hasMarkers, markerRects, stoppedPoints } from './markers';
import { codeLayout } from './code';
import { statusPaint } from './status';
import { Budget } from './budget';
import { drawnRect, rangeLabelBoxes, rangePort } from './ranges';
import {
  ancestors,
  cellsBandOf,
  findEdge,
  findNode,
  isCell,
  isCollapsed,
  styleOf,
  type VisibleEdge,
  type VisibleGraph,
} from './graph';
import type { Activation, Diagram, EdgeLayout, Lane, Point, Rect, ShapeKind, Side } from './types';

export const SIDE_VECTORS: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

/** Where a connection meets a shape's outline on the given side. */
export function portPoint(shape: ShapeKind, r: Rect, side: Side, offset = 0): Point {
  let x = r.x + r.w / 2,
    y = r.y + r.h / 2;
  const round = shape === 'circle' || shape === 'icon';
  // A marker's bar is too thin to spread ports along: lines meet it in the middle.
  if (shape === 'marker') offset = 0;
  if (side === 'left' || side === 'right') {
    y += clamp(offset, -r.h / 2 + 12, r.h / 2 - 12);
    let inset = 0;
    if (round)
      inset = (r.w / 2) * (1 - Math.sqrt(Math.max(0, 1 - ((y - r.y - r.h / 2) / (r.h / 2)) ** 2)));
    if (shape === 'diamond') inset = (Math.abs(y - r.y - r.h / 2) / (r.h / 2)) * (r.w / 2);
    x = side === 'left' ? r.x + inset : r.x + r.w - inset;
  } else {
    x += clamp(offset, -r.w / 2 + 12, r.w / 2 - 12);
    let inset = 0;
    if (round)
      inset = (r.h / 2) * (1 - Math.sqrt(Math.max(0, 1 - ((x - r.x - r.w / 2) / (r.w / 2)) ** 2)));
    if (shape === 'diamond') inset = (Math.abs(x - r.x - r.w / 2) / (r.w / 2)) * (r.h / 2);
    y = side === 'top' ? r.y + inset : r.y + r.h - inset;
  }
  return { x: rounded(x), y: rounded(y) };
}

/** Side of `r` facing `p`. */
export function sideToward(r: Rect, p: Point): Side {
  const cx = r.x + r.w / 2,
    cy = r.y + r.h / 2;
  if (Math.abs(p.x - cx) > Math.abs(p.y - cy)) return p.x > cx ? 'right' : 'left';
  return p.y > cy ? 'bottom' : 'top';
}

export interface EdgeLabelBox extends Point {
  w: number;
  h: number;
  score?: number;
  /** A narrower width the label's text wraps to than `LABEL_WRAP`, chosen to clear other lines. */
  wrap?: number;
  /** A short connector from a detached label to its own route. */
  leader?: { path: string; points: Point[] };
}

/** Lines and borders a label may sit on only when nothing better is free. */
export interface LabelAvoid {
  /** Other edges' routes. Routes that leave from this edge's first point share its trunk. */
  routes?: Point[][];
  /** Thin strips along group borders. */
  borders?: Rect[];
  /** The marks at line ends. A spot that hides one costs as much as a line through the text. */
  marks?: Rect[];
  /** The open group that holds both ends. A spot not inside it costs a little less than a line. */
  home?: Rect;
  /** The edge's own line is dashed: a spot must leave enough of it showing (`OWN_RUN`). */
  dashed?: boolean;
}

/** Whether an orthogonal segment passes through a rectangle. */
const segmentHits = (a: Point, b: Point, r: Rect) =>
  Math.max(a.x, b.x) > r.x &&
  Math.min(a.x, b.x) < r.x + r.w &&
  Math.max(a.y, b.y) > r.y &&
  Math.min(a.y, b.y) < r.y + r.h;

/** Bounds of the quadratic corner bends drawn by roundedPath. */
export function routeBends(points: Point[], radius: Corners): Rect[] {
  return points.slice(1, -1).flatMap((p, i) => {
    const a = points[i],
      b = points[i + 2],
      r = cornerAt(points, i + 1, radius);
    if (!r || (a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y)) return [];
    const before = { x: p.x + Math.sign(a.x - p.x) * r, y: p.y + Math.sign(a.y - p.y) * r },
      after = { x: p.x + Math.sign(b.x - p.x) * r, y: p.y + Math.sign(b.y - p.y) * r };
    return [
      {
        x: Math.min(before.x, after.x),
        y: Math.min(before.y, after.y),
        w: Math.abs(before.x - after.x),
        h: Math.abs(before.y - after.y),
      },
    ];
  });
}

/** Length of a rounded corner of radius 1: `roundedPath` draws it as a quadratic curve. */
const CORNER_LENGTH = 1.6232;

/**
 * Where the drawn line reaches the straight part of each segment of `drawn`, measured along it
 * from its start, and how far that part starts in from the segment's first point. The dash
 * pattern runs from the drawn start, through each rounded corner (`roundedPath`).
 */
function dashStarts(drawn: Point[], radius: Corners) {
  const corner = (k: number) => cornerAt(drawn, k, radius);
  const out: Array<{ at: number; inset: number }> = [];
  let at = 0;
  for (let i = 1; i < drawn.length; i++) {
    const inset = corner(i - 1),
      end = corner(i);
    out[i] = { at, inset };
    at += manhattan(drawn[i - 1], drawn[i]) - inset - end + end * CORNER_LENGTH;
  }
  return out;
}

/**
 * A bowed connector only when its entire path and attachment are clear. It attaches as near the
 * label's middle as it can, and further along the segment when that point is blocked (#878). On
 * a dashed line it attaches to the middle of a painted dash; `drawn` is the line as painted
 * (`stoppedPoints`), whose start and rounded corners set where the dashes fall. Each spot it
 * tries charges `work`, the label share; once that runs out it stops and draws no leader (#1067).
 */
export function labelLeader(
  label: EdgeLabelBox,
  points: Point[],
  obstacles: Rect[],
  otherRoutes: Point[][],
  dash?: string,
  radius: Corners = 6,
  drawn: Point[] = points,
  work?: Budget,
): { path: string; points: Point[] } | undefined {
  const box = { x: label.x - label.w / 2, y: label.y - label.h / 2, w: label.w, h: label.h },
    candidates: Array<{ path: string; points: Point[]; length: number }> = [],
    // A spot tests two bows of 16 pieces against every obstacle and line.
    step = 1 + ((obstacles.length + otherRoutes.length) >> 2);
  if (work?.over) {
    work.skip();
    return;
  }
  const nearLabel = grown(box, label.h / 2);
  if (points.some((p, i) => i > 0 && segmentHits(points[i - 1], p, nearLabel))) return;
  const starts = dash ? dashStarts(drawn, radius) : [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      flat = a.y === b.y;
    if (!flat && a.x !== b.x) continue;
    const startInset = Math.max(10, cornerAt(points, i - 1, radius)),
      endInset = Math.max(10, cornerAt(points, i, radius)),
      forward = flat ? b.x > a.x : b.y > a.y,
      lo = (flat ? Math.min(a.x, b.x) : Math.min(a.y, b.y)) + (forward ? startInset : endInset),
      hi = (flat ? Math.max(a.x, b.x) : Math.max(a.y, b.y)) - (forward ? endInset : startInset),
      from = flat ? Math.max(lo, box.x + 4) : Math.max(lo, box.y + 4),
      to = flat ? Math.min(hi, box.x + box.w - 4) : Math.min(hi, box.y + box.h - 4);
    if (from > to) continue;
    const middle = clamp(flat ? label.x : label.y, from, to),
      axes: number[] = [];
    if (dash) {
      const [on, off, ...rest] = dash.split(/[ ,]+/).map(Number);
      if (!(on > 0 && off > 0) || rest.length) continue;
      // The middles of the dashes painted on this segment.
      const period = on + off,
        { at, inset } = starts[i],
        origin = flat ? drawn[i - 1].x : drawn[i - 1].y,
        direction = Math.sign((flat ? b.x : b.y) - origin),
        first = inset + ((((on / 2 - at) % period) + period) % period);
      for (let d = first; d < manhattan(drawn[i - 1], drawn[i]); d += period) {
        const value = origin + direction * d;
        if (value >= from && value <= to) axes.push(value);
      }
    } else for (let v = from; v <= to; v += 4) axes.push(v);
    if (!dash) axes.push(middle);
    axes.sort((p, q) => Math.abs(p - middle) - Math.abs(q - middle));
    const edge = flat ? (a.y < box.y ? box.y : box.y + box.h) : a.x < box.x ? box.x : box.x + box.w,
      cross = flat ? a.y : a.x,
      gap = Math.abs(edge - cross);
    if (
      gap <= label.h / 2 ||
      gap > 60 ||
      (flat ? a.y >= box.y && a.y <= box.y + box.h : a.x >= box.x && a.x <= box.x + box.w)
    )
      continue;
    axes: for (const axis of axes) {
      if (spend(work, step)) return;
      const start = flat ? { x: axis, y: cross } : { x: cross, y: axis },
        end = flat ? { x: axis, y: edge } : { x: edge, y: axis };
      for (const bow of [8, -8]) {
        const control = flat
            ? { x: axis + bow, y: (cross + edge) / 2 }
            : { x: (cross + edge) / 2, y: axis + bow },
          curve = Array.from({ length: 17 }, (_, k) => {
            const t = k / 16,
              u = 1 - t;
            return {
              x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
              y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
            };
          });
        const areas = curve.slice(1).map((p, j) =>
          grown(
            {
              x: Math.min(p.x, curve[j].x),
              y: Math.min(p.y, curve[j].y),
              w: Math.abs(p.x - curve[j].x),
              h: Math.abs(p.y - curve[j].y),
            },
            3,
          ),
        );
        if (
          areas.some(
            area =>
              obstacles.some(r => overlaps(area, r)) ||
              points.some((p, j) => j > 0 && j !== i && segmentHits(points[j - 1], p, area)) ||
              otherRoutes.some(route =>
                route.some((p, j) => j > 0 && segmentHits(route[j - 1], p, area)),
              ),
          )
        )
          continue;
        candidates.push({
          path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
          points: curve,
          length: gap,
        });
        break axes;
      }
    }
  }
  return candidates.sort((a, b) => a.length - b.length)[0];
}

/** A spot for an edge's label, with what it crosses (`cost`) and how well it reads (`score`). */
interface LabelSpot extends EdgeLabelBox {
  cost: number;
  score: number;
}

/** `r` grown by `d` on every side. */
const grown = (r: Rect, d: number) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });

/** Room a label wants between itself and another edge's line. */
const LINE_CLEARANCE = 8;

/**
 * Every spot on the edge's own route, or just beside it, that covers no shape or group title.
 * Another edge through the text misleads the reader (5) and one through its padding seems to stop
 * at it (3); a line touching it or a group border under it (2), or a line within
 * `LINE_CLEARANCE` or a shared trunk (1), only crowds it.
 */
/** Gap a label keeps from a box when its line offers a spot that far away. */
const BOX_CLEARANCE = 10;
/**
 * Cost of a spot beside a level line instead of on it. More than a crowding line or a nearby
 * label costs, so a label stays on its own line, sliding along it first, and steps beside it only
 * when another line would run through it there.
 */
const OFF_LINE = 2;
/**
 * Dashed line a label leaves showing on each side, past the arrowhead (#880). A label on a short
 * straight dashed line that leaves less than twice this in all hides the dashes, so the line reads
 * as solid: that costs as much as a line through its padding, and the label steps beside the line.
 * Where more shows, on either side, the line still reads as dashed and the label stays (a spot that
 * hid less of it could put another line through the text). A solid line keeps its label on it, as
 * `labelRoom` sizes the gap for.
 */
const OWN_RUN = 12;
/** Drops a spot over a group's frame below every spot of equal cost: more than any score. */
const OVER_FRAME = 1e6;
/**
 * What a label spot costs for hiding a corner of a line: as much as another line through its text,
 * since the reader loses the path either way (#907). It is charged once for the label's own line and
 * once for the other lines: a spot that hides both ends of a short jog still lets the reader see the
 * line come in and go on. Another line's corner counts only under the text, on top of that line
 * through the text, so a label steps off a crossing at a turn before one along a straight run.
 */
const CORNER = 5;
/**
 * What a label's best spot on or beside its line may cost before the nearest clear spot off the line
 * is weighed against it: two lines through the text, or a line through it at a turn.
 */
const CROSSED = 10;
/**
 * The most a rescue spot may cost: beside the line (`OFF_LINE`) with a line or a box near it, or a
 * group border under it. A spot with a line against it, a mark or a turn under it, or outside the
 * label's group is no rescue.
 */
const RESCUE_COST = 4;

function labelSpots(
  label: LineLabel,
  points: Point[],
  obstacles: Rect[],
  look: ResolvedAppearance,
  avoid: LabelAvoid,
  wrap?: number,
  work?: Budget,
  /** Also try spots beside an upright run of a solid line (`placeEdgeLabels` rescue). */
  aside = false,
) {
  const { w, h } = edgeLabelSize(label, look, false, wrap),
    spots: LabelSpot[] = [];
  // Out of work: no spots, and no lines gathered to cost them against. Gathering them costs a
  // step a line.
  if (work && (work.over || spend(work, avoid.routes?.length ?? 0))) {
    work.skip();
    return { w, h, spots, cost: (_p: Point) => 0 };
  }
  const box = (p: Point) => ({ x: p.x - w / 2, y: p.y - h / 2, w, h });
  const start = points[0],
    lines = (avoid.routes ?? []).map(route => ({
      route,
      shared: !!start && !!route[0] && manhattan(route[0], start) < 1,
      x0: Math.min(...route.map(p => p.x)),
      x1: Math.max(...route.map(p => p.x)),
      y0: Math.min(...route.map(p => p.y)),
      y1: Math.max(...route.map(p => p.y)),
    }));
  // The lines `cost` tests: all of them, or only those near the segment being tried.
  let local = lines;
  // The text itself, inside the label's padding: 8px each side, its lines of the annotation type.
  const ink =
    look.annotation.size +
    (edgeLabelLines(wordsOf(label), look, false, wrap).length - 1) * look.annotation.lineHeight;
  const textOf = (p: Point) => ({
    x: p.x - w / 2 + 8,
    y: p.y - ink / 2,
    w: Math.max(1, w - 16),
    h: ink,
  });
  const cost = (p: Point, clearText = false) => {
    const r = box(p),
      text = textOf(p),
      through = grown(r, -1),
      touch = grown(r, 3),
      near = grown(r, LINE_CLEARANCE),
      halo = grown(text, HALO_WIDTH / 2),
      // Every box tested below lies inside this one. A line whose own box misses it can hit
      // none of them (`segmentHits` is strict), so skipping it changes no cost.
      x0 = Math.min(near.x, halo.x),
      x1 = Math.max(near.x + near.w, halo.x + halo.w),
      y0 = Math.min(near.y, halo.y),
      y1 = Math.max(near.y + near.h, halo.y + halo.h);
    let c = 0;
    for (const { route, shared, ...b } of local) {
      if (b.x1 <= x0 || b.x0 >= x1 || b.y1 <= y0 || b.y0 >= y1) continue;
      const hits = (q: Rect) => route.some((s, i) => i && segmentHits(route[i - 1], s, q));
      if (clearText && hits(halo)) return Infinity;
      if (hits(text)) c += shared ? 1 : 5;
      else if (hits(through)) c += shared ? 1 : 3;
      else if (!shared && hits(touch)) c += 2;
      else if (!shared && hits(near)) c += 1;
    }
    for (const b of avoid.borders ?? []) if (overlaps(r, b, 2)) c += 2;
    for (const m of avoid.marks ?? []) if (overlaps(r, m, 1)) c += 5;
    if (avoid.home && !contains(grown(avoid.home, -2), r)) c += 4;
    // A label pressed against a box reads as part of it; a spot a little further along is clearer.
    if (obstacles.some(o => overlaps(r, o, BOX_CLEARANCE))) c += 1;
    return c;
  };
  // Shifts across an upright segment that put the label's edge just past a parallel line beside
  // it, keeping the segment at least 6px inside the label.
  const beside = (a: Point, b: Point) => {
    const lo = Math.min(a.y, b.y) - h,
      hi = Math.max(a.y, b.y) + h,
      out: number[] = [];
    for (const { route } of lines)
      for (let i = 1; i < route.length; i++) {
        const p = route[i - 1],
          q = route[i];
        if (p.x !== q.x || Math.max(p.y, q.y) < lo || Math.min(p.y, q.y) > hi) continue;
        const d = p.x - a.x;
        if (!d || Math.abs(d) > w) continue;
        const offset = d < 0 ? d + 4 + w / 2 : d - 4 - w / 2;
        if (Math.abs(offset) <= w / 2 - 6 && Math.abs(offset) > h - 4) out.push(offset);
      }
    return out;
  };
  // The corners where lines turn (`CORNER`): the label's own, under any of the label, and the other
  // lines', under its text. A line that shares the trunk turns where this one does.
  const cornersOf = (ps: Point[]) =>
    ps.slice(1, -1).filter((p, i) => {
      const a = ps[i],
        b = ps[i + 2];
      return !(a.x === p.x && p.x === b.x) && !(a.y === p.y && p.y === b.y);
    });
  // A turn that lies on a line sharing the trunk is a branch off it, as an org chart's leg leaves
  // its bar: that line goes on through the turn, so the reader still follows the path there.
  const onLine = (route: Point[], p: Point) =>
    route.some((b, i) => {
      const a = route[i - 1];
      if (!a) return false;
      if (a.x === b.x && a.x === p.x) return p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
      if (a.y === b.y && a.y === p.y) return p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x);
      return false;
    });
  const own = cornersOf(points).filter(
      p =>
        !lines.some(
          l =>
            l.shared &&
            cornersOf(l.route).every(q => q.x !== p.x || q.y !== p.y) &&
            onLine(l.route, p),
        ),
    ),
    others = lines.flatMap(l => (l.shared ? [] : cornersOf(l.route)));
  const corners = (at: Point) => {
    const hides = (ps: Point[], g: Rect) =>
      ps.some(p => p.x > g.x && p.x < g.x + g.w && p.y > g.y && p.y < g.y + g.h);
    return (hides(own, grown(box(at), 2)) ? CORNER : 0) + (hides(others, textOf(at)) ? CORNER : 0);
  };
  // What a spot on segment `i` costs for hiding its own line next to an end (`OWN_RUN`).
  const ownRun = (r: Rect, i: number) => {
    if (!avoid.dashed) return 0;
    const a = points[i - 1],
      b = points[i],
      flat = a.y === b.y,
      [at, lo, hi] = flat ? (['x', r.x, r.x + r.w] as const) : (['y', r.y, r.y + r.h] as const),
      across = flat ? a.y - r.y : a.x - r.x;
    if (across <= 0 || across >= (flat ? r.h : r.w)) return 0;
    // The run left between the label and each end of the segment, signed along the segment.
    const run = (p: Point, q: Point) => (q[at] > p[at] ? lo - p[at] : p[at] - hi);
    // Only a straight line can be hidden whole: a bent one shows its dashes on its other runs.
    if (points.length !== 2) return 0;
    return Math.max(0, run(a, b)) + Math.max(0, run(b, a) - ARROW_REACH) < 2 * OWN_RUN ? 3 : 0;
  };
  // On a straight dashed line, a label over a group's frame hides where the line starts. Beside the
  // line costs the same (`OFF_LINE`) and shows both, so of equal spots the clear one wins.
  const overFrame = (r: Rect) =>
    !!avoid.dashed && points.length === 2 && !!avoid.borders?.some(b => overlaps(r, b, 2));
  // A spot costs two steps, and one more per 16 boxes and lines it is tested against.
  const step = 2 + ((lines.length + obstacles.length) >> 4);
  // The lines near one segment's spots (#830): every box `cost` tests a spot against lies within
  // `reach` of it, so a line whose own box misses the segment's spots, grown by that, costs none
  // of them. Testing only these gives the same costs with far fewer lines.
  const reach = Math.max(LINE_CLEARANCE, HALO_WIDTH / 2) + 1,
    nearOf = (a: Point, b: Point, offsets: number[], flat: boolean) => {
      const far = Math.max(0, ...offsets.map(Math.abs)),
        dx = w / 2 + reach + (flat ? 0 : far),
        dy = h / 2 + reach + (flat ? far : 0),
        x0 = Math.min(a.x, b.x) - dx,
        x1 = Math.max(a.x, b.x) + dx,
        y0 = Math.min(a.y, b.y) - dy,
        y1 = Math.max(a.y, b.y) + dy;
      return lines.filter(l => l.x1 > x0 && l.x0 < x1 && l.y1 > y0 && l.y0 < y1);
    };
  segs: for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      len = manhattan(a, b);
    if (len < 8) continue;
    const flat = a.y === b.y,
      base = len + (flat ? 50 : 0),
      // Beside a level segment the label sits just above or below it; a vertical segment runs
      // through the label, which may shift a little to either side, or far enough to clear a
      // line running alongside while its own line still crosses it. A short line with marks
      // adds a spot a step further out, which clears the tallest mark.
      clear = avoid.marks?.length ? [-(h / 2 + 7), h / 2 + 7] : [],
      // A tall label may also shift a little up or down while its line still runs through it, to
      // fit between two lines that run alongside.
      shift = h / 2 - 6,
      offsets = flat
        ? [0, -(h / 2 + 4), h / 2 + 4, ...clear, ...(shift > 8 ? [-shift, shift] : [])]
        : [
            0,
            -(h - 4),
            h - 4,
            ...beside(a, b),
            ...(avoid.dashed || aside ? [-(w / 2 + 6), w / 2 + 6] : []),
          ],
      steps = Math.max(2, Math.ceil(len / 6));
    local = nearOf(a, b, offsets, flat);
    // An odd number of steps skips the exact center. In a narrow gap that can
    // be the only spot with enough clearance from both endpoint boxes.
    for (let k = 0; k <= steps + (steps % 2); k++) {
      const t = k > steps ? 0.5 : k / steps,
        along = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      for (const offset of offsets) {
        const p = flat ? { x: along.x, y: along.y + offset } : { x: along.x + offset, y: along.y };
        if (spend(work, step)) break segs;
        if (obstacles.some(o => overlaps(box(p), o, 4))) continue;
        const crowding = cost(p, k > steps) + ownRun(box(p), i) + corners(p);
        if (!Number.isFinite(crowding)) continue;
        spots.push({
          ...p,
          w,
          h,
          ...(wrap ? { wrap } : {}),
          cost: crowding + (Math.abs(offset) > (flat ? shift : w / 2) ? OFF_LINE : 0),
          // Prefer long level segments, the middle of a segment, on the line, then above it.
          score:
            base -
            Math.abs(t - 0.5) * len * 0.5 -
            Math.abs(offset) * 3 +
            (offset < 0 ? 1 : 0) -
            (overFrame(box(p)) ? OVER_FRAME : 0),
        });
      }
    }
  }
  local = lines;
  // The fallback (`shiftedLabel`) costs its spots the same way, corners included.
  return { w, h, spots, cost: (p: Point) => cost(p) + corners(p) };
}

/**
 * Spend `n` of the label budget (see `Allowance`): true, and marked cut, when that leaves it
 * overdrawn. Past it, a label takes the spots found so far, or the middle of its first segment.
 */
const spend = (work: Budget | undefined, n: number) =>
  !!work && work.charge(n) === 'over' && (work.skip(), true);

/**
 * Whether a label at `r` lacks room: it stands more than half its height off its own line
 * (`points`), or another line (`others`) runs through it, or within `pad` of it.
 */
function lacksRoom(r: Rect, points: Point[], others: Point[][], pad = -1) {
  const off = Math.min(
    Infinity,
    ...points.slice(1).map((b, k) => {
      const a = points[k];
      return Math.hypot(
        Math.max(0, r.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - (r.x + r.w)),
        Math.max(0, r.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - (r.y + r.h)),
      );
    }),
  );
  const g = grown(r, pad);
  return (
    off > r.h / 2 ||
    others.some(route => route.some((q, k) => k && segmentHits(route[k - 1], q, g)))
  );
}

/**
 * The routes whose label lacks room on the routed drawing (see `lacksRoom`), and whether a line
 * runs through it.
 */
export function lackingLabels(routes: Array<Pick<DrawnRoute, 'id' | 'points' | 'label'>>) {
  return routes.flatMap(r => {
    const l = r.label;
    if (!l) return [];
    const others = routes.filter(o => o !== r).map(o => o.points);
    const box = { x: l.x - l.w / 2, y: l.y - l.h / 2, w: l.w, h: l.h };
    return lacksRoom(box, r.points, others)
      ? [{ id: r.id, crossed: lacksRoom(box, [box, box], others) }]
      : [];
  });
}

/** One edge label for `placeEdgeLabels`: its text, its route, and what it should keep clear of. */
export interface LabelJob {
  label: LineLabel;
  points: Point[];
  avoid?: LabelAvoid;
  /** The user's nudge, added to the chosen spot. */
  dx?: number;
  dy?: number;
}

/**
 * Place every edge label at once, after all routes exist. Each label takes a spot on its own
 * route that covers no shape, group title or other label, and crosses as few other lines as it
 * can; a label closer to another than its own height costs as much as a line beside it. Labels
 * with a clean spot go first, then one repair sweep moves each label to its best spot given all
 * the others. Only a label with every spot near its route blocked moves away from it, and then as
 * little as possible.
 */
export function placeEdgeLabels(
  jobs: LabelJob[],
  obstacles: Rect[],
  look: ResolvedAppearance = resolveAppearance(),
  fixed: Rect[] = [],
  work?: Budget,
): EdgeLabelBox[] {
  const out = () => !!work && work.over;
  const prepared = jobs.map(j => {
      const at = labelSpots(j.label, j.points, obstacles, look, j.avoid ?? {}, undefined, work),
        full = edgeLabelLines(wordsOf(j.label), look).length;
      // A label that no spot clears of the lines around it also tries narrower wraps. Each extra
      // line costs a little, so a label keeps its own shape wherever that is about as clear.
      if (Math.min(Infinity, ...at.spots.map(s => s.cost)) < 3) return at;
      for (const wrap of LABEL_NARROW_WRAPS) {
        if (out()) {
          work!.skip();
          break;
        }
        const narrow = labelSpots(j.label, j.points, obstacles, look, j.avoid ?? {}, wrap, work),
          extra = edgeLabelLines(wordsOf(j.label), look, false, wrap).length - full;
        if (narrow.w >= at.w - 8 || extra <= 0) continue;
        at.spots.push(...narrow.spots.map(s => ({ ...s, cost: s.cost + extra })));
      }
      return at;
    }),
    chosen: Array<EdgeLabelBox | null> = jobs.map(() => null),
    costs = jobs.map(() => 0);
  const rectOf = (i: number, s: EdgeLabelBox) => ({
    x: s.x + (jobs[i].dx ?? 0) - s.w / 2,
    y: s.y + (jobs[i].dy ?? 0) - s.h / 2,
    w: s.w,
    h: s.h,
  });
  const othersOf = (i: number) => [
    ...fixed,
    ...chosen.flatMap((c, k) => (k !== i && c ? [rectOf(k, c)] : [])),
  ];
  /** Label `i`'s cheapest spot clear of `others`, and what it costs there. */
  const cheapest = (i: number, others: Rect[]) => {
    let best: LabelSpot | null = null,
      bestCost = Infinity;
    for (const s of prepared[i].spots) {
      if (spend(work, 2 + (others.length >> 4))) break;
      const r = rectOf(i, s);
      if (others.some(o => overlaps(r, o, 6))) continue;
      // A label within its height of another reads as one phrase with it: that costs as much as
      // stepping off the line, so a close pair (a two-way link) sits beside its lines instead.
      const c = s.cost + others.filter(o => overlaps(r, o, s.h)).length * OFF_LINE;
      if (c < bestCost || (c === bestCost && s.score > best!.score)) [best, bestCost] = [s, c];
    }
    if (!best) return null;
    const { cost: _cost, ...spot } = best as LabelSpot;
    return { spot: spot as EdgeLabelBox, cost: bestCost };
  };
  const pick = (i: number) => {
    const others = othersOf(i),
      found = cheapest(i, others);
    if (found) [chosen[i], costs[i]] = [found.spot, found.cost];
    // A spot that only crosses lines (`CROSSED`) also weighs the nearest clear spot off the line.
    if (!found || found.cost >= CROSSED) {
      const { w, h, cost } = prepared[i],
        box = (p: Point) => ({ x: p.x - w / 2, y: p.y - h / 2, w, h });
      const shifted = shiftedLabel(
        jobs[i].points,
        w,
        h,
        obstacles,
        others,
        p =>
          obstacles.some(o => overlaps(box(p), o, 4)) || others.some(o => overlaps(box(p), o, 6)),
        cost,
        jobs[i].avoid?.home,
        work,
      );
      const off = cost(shifted) + 8;
      if (!found || off < found.cost) [chosen[i], costs[i]] = [shifted, off];
    }
  };
  // Labels with a clean spot go first, so one that crosses lines wherever it goes never takes it.
  const least = prepared.map(p => Math.min(Infinity, ...p.spots.map(s => s.cost))),
    order = jobs.map((_, i) => i).sort((a, b) => least[a] - least[b] || a - b);
  for (const i of order) pick(i);
  for (const i of order) pick(i);
  // A label still crossing lines may take its best spot from a label that has another clear one:
  // it does when the labels it displaces move and, all told, fewer lines run through labels.
  const sum = () => costs.reduce((a, b) => a + b, 0);
  for (const i of order) {
    if (out()) {
      work!.skip();
      break;
    }
    if (costs[i] < 3) continue;
    const solo = cheapest(i, fixed);
    if (!solo || solo.cost >= costs[i]) continue;
    const was = sum(),
      saved = [[...chosen], [...costs]] as const;
    [chosen[i], costs[i]] = [solo.spot, solo.cost];
    const mine = rectOf(i, solo.spot);
    for (const k of order)
      if (k !== i && chosen[k] && overlaps(rectOf(k, chosen[k]!), mine, 6)) pick(k);
    const kept = cheapest(i, othersOf(i));
    if (kept && kept.spot.x === solo.spot.x && kept.spot.y === solo.spot.y) costs[i] = kept.cost;
    else costs[i] = Infinity;
    if (sum() >= was) {
      chosen.splice(0, chosen.length, ...saved[0]);
      costs.splice(0, costs.length, ...saved[1]);
    }
  }
  // Rescue: a label that ended with another line through it, or off its own line,
  // takes a clear spot on or beside its line when one exists: beside an upright run too, and in a
  // narrower wrap. A label that has room where it is never moves, so only these labels change.
  const lacks = (i: number, s: EdgeLabelBox, pad: number) =>
    lacksRoom(rectOf(i, s), jobs[i].points, jobs[i].avoid?.routes ?? [], pad);
  for (const i of order) {
    const j = jobs[i];
    if (out()) break;
    if (!chosen[i] || j.dx || j.dy || !lacks(i, chosen[i]!, -1)) continue;
    const others = othersOf(i),
      full = edgeLabelLines(wordsOf(j.label), look).length;
    let best: LabelSpot | null = null;
    for (const wrap of [undefined, ...LABEL_NARROW_WRAPS]) {
      const at = labelSpots(j.label, j.points, obstacles, look, j.avoid ?? {}, wrap, work, true),
        extra = wrap ? edgeLabelLines(wordsOf(j.label), look, false, wrap).length - full : 0;
      if (wrap && (at.w >= prepared[i].w - 8 || extra <= 0)) continue;
      for (const s of at.spots) {
        const c = s.cost + extra;
        if (
          c > RESCUE_COST + extra ||
          (best && (c > best.cost || (c === best.cost && s.score <= best.score)))
        )
          continue;
        if (others.some(o => overlaps(rectOf(i, s), o, s.h)) || lacks(i, s, 3)) continue;
        best = { ...s, cost: c };
      }
    }
    if (!best) continue;
    const { cost: _cost, score: _score, ...spot } = best;
    chosen[i] = spot as EdgeLabelBox;
  }
  return chosen.map((c, i) => ({
    ...c!,
    x: c!.x + (jobs[i].dx ?? 0),
    y: c!.y + (jobs[i].dy ?? 0),
  }));
}

/**
 * Choose a label spot on the edge's own route, clear of the labels already placed: see
 * `placeEdgeLabels`.
 */
export function placeEdgeLabel(
  label: string,
  points: Point[],
  obstacles: Rect[],
  existing: Rect[] = [],
  look: ResolvedAppearance = resolveAppearance(),
  avoid: LabelAvoid = {},
): EdgeLabelBox {
  return placeEdgeLabels([{ label, points, avoid }], obstacles, look, existing)[0];
}

/** Whether the label `l` lies across the frame of `home`, partly in it and partly out. */
const straddles = (l: EdgeLabelBox, home: Rect) => {
  const r = { x: l.x - l.w / 2, y: l.y - l.h / 2, w: l.w, h: l.h };
  return overlaps(r, home) && !contains(grown(home, -2), r);
};

/**
 * Last resort when every spot on or beside the route is covered: the nearest clear spot. It never
 * lies across the frame of the label's own group, where it reads as the group's caption (#755).
 */
function shiftedLabel(
  points: Point[],
  w: number,
  h: number,
  obstacles: Rect[],
  existing: Rect[],
  blocked: (p: Point) => boolean,
  cost: (p: Point) => number = () => 0,
  home?: Rect,
  work?: Budget,
): EdgeLabelBox {
  const a0 = points[0] || { x: 0, y: 0 },
    b0 = points[1] || a0,
    middle = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2, w, h };
  if (work && work.over) {
    work.skip();
    return middle;
  }
  const shifted: EdgeLabelBox[] = [],
    // A spot made costs a quarter step; one tried, two and a step per 16 boxes and labels.
    step = 2 + ((obstacles.length + existing.length) >> 4);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      len = manhattan(a, b);
    if (!len) continue;
    const nx = a.y === b.y ? 0 : a.x === b.x ? 1 : -(b.y - a.y) / len,
      ny = a.y === b.y ? 1 : a.x === b.x ? 0 : (b.x - a.x) / len,
      radius = (w * Math.abs(nx) + h * Math.abs(ny)) / 2,
      pScore = len + (a.y === b.y ? 50 : 0),
      // Slides along the segment, up to the label's own length, so it can step past a line that
      // crosses the spot beside a short gap.
      reach = w * Math.abs(ny) + h * Math.abs(nx),
      slides = Array.from(
        { length: 2 * Math.ceil(reach / 6) + 1 },
        (_, k) => (k - Math.ceil(reach / 6)) * 6,
      );
    for (const t of [0.5, 0.35, 0.65]) {
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
        along = p.x * nx + p.y * ny,
        offsets = new Set<number>();
      for (const [rects, pad] of [
        [obstacles, 5],
        [existing, 7],
      ] as const) {
        for (const o of rects) {
          const cx = o.x + o.w / 2,
            cy = o.y + o.h / 2,
            center = cx * nx + cy * ny,
            extent = (o.w * Math.abs(nx) + o.h * Math.abs(ny)) / 2 + radius + pad + 1;
          offsets.add(center - extent - along);
          offsets.add(center + extent - along);
        }
      }
      // Just inside the label's own group, where a short gap leaves room only by its frame, and
      // just outside it, where even that is too tight (#755).
      if (home) {
        const center = (home.x + home.w / 2) * nx + (home.y + home.h / 2) * ny,
          half = (home.w * Math.abs(nx) + home.h * Math.abs(ny)) / 2;
        for (const extent of [half - radius - 2, half + radius + 4]) {
          offsets.add(center - extent - along);
          offsets.add(center + extent - along);
        }
      }
      for (const offset of offsets) {
        if (spend(work, slides.length >> 2)) break;
        for (const slide of offset ? slides : []) {
          const q = { x: p.x + nx * offset + ny * slide, y: p.y + ny * offset - nx * slide };
          shifted.push({ ...q, w, h, score: pScore - (Math.abs(offset) + Math.abs(slide)) * 2 });
        }
      }
    }
  }
  // The nearest clear spot, where a line through the text (cost 5) counts as 40px further: the
  // label may step past a line or two, or out of its group, but never flees far from its edge.
  // Of equal ranks, the spot made first. A cost is never negative, so no spot ranks above its
  // score: spots are tried best score first, and the rest are skipped once none can win.
  const order = shifted.map((_, i) => i).sort((i, j) => shifted[j].score! - shifted[i].score!);
  let best = -1,
    top = -Infinity;
  for (const i of order) {
    const s = shifted[i];
    if (s.score! < top) break;
    if (spend(work, step)) break;
    if (blocked(s) || (home && straddles(s, home))) continue;
    const rank = s.score! - cost(s) * 16;
    if (rank > top || (rank === top && i < best)) [best, top] = [i, rank];
  }
  return best >= 0 ? shifted[best] : middle;
}

export interface DrawnRoute extends Route {
  label: EdgeLabelBox | null;
  path: string;
  /**
   * Short pieces of the line where it crosses another line or a group's frame: the only places a
   * canvas-colored halo is drawn under it, so the crossing reads as a clean break. Empty when the
   * line crosses nothing.
   */
  halo: string;
  /**
   * For a line to or from a cell with no side on its group's outline: the stretch from the outline
   * across other cells to that cell's edge. It is drawn over the cells, with a dot at the edge.
   */
  cross?: [Point, Point];
}

export interface SceneRoutes {
  routes: DrawnRoute[];
  result: RoutingResult;
}

/** How far inside a box's corner a lane turns. */
const LANE_INSET = 12;
/** How far off a side's middle a return or skip lane arrives: one port gap. */
const LANE_PORT = 16;

/**
 * An edge's routing settings, with its lane turned into bends and sides: out of the source to
 * the lane, along it, and into the target. A lane with `leave` or `enter` turns at that coordinate beside
 * the source or target, to meet it side on. A lane that no longer lies between the two ends (a
 * node was dragged across it) is ignored, as is any lane on an edge with its own bends.
 */
export function laneBends(cfg: EdgeLayout, a: Rect, b: Rect): EdgeLayout {
  const { lane, ...rest } = cfg;
  if (!lane || cfg.waypoints?.length) return rest;
  const level = 'y' in lane,
    at = 'y' in lane ? lane.y : lane.x,
    [u, v] = level ? (['x', 'y'] as const) : (['y', 'x'] as const),
    depth = (r: Rect) => (level ? r.h : r.w),
    length = (r: Rect) => (level ? r.w : r.h);
  if (lane.out) return outLane(rest, lane, a, b);
  if (!(a[v] + depth(a) < at && at < b[v])) return rest;
  const point = (along: number, across: number) =>
    level ? { x: rounded(along), y: rounded(across) } : { x: rounded(across), y: rounded(along) };
  // Every turn sits at a box's corner, inset like a port: on the side nearest the lane, at the
  // end the line runs toward. A port anywhere on that side then runs on without doubling back.
  const back = b[u] + length(b) / 2 < a[u] + length(a) / 2,
    waypoints =
      lane.leave !== undefined
        ? [point(lane.leave, a[v] + depth(a) - LANE_INSET), point(lane.leave, at)]
        : [point(back ? a[u] + LANE_INSET : a[u] + length(a) - LANE_INSET, at)];
  // A line that leaves past the band's end runs back along the lane from `leave`: it turns at
  // the first corner of the target it reaches, or drops at `leave` when that is over the target.
  // The far corner would make it double back to a port nearer the middle.
  if (lane.enter !== undefined)
    waypoints.push(point(lane.enter, at), point(lane.enter, b[v] + LANE_INSET));
  else if (lane.leave !== undefined)
    waypoints.push(point(clamp(lane.leave, b[u] + LANE_INSET, b[u] + length(b) - LANE_INSET), at));
  else waypoints.push(point(back ? b[u] + length(b) - LANE_INSET : b[u] + LANE_INSET, at));
  // The lane decides which way the edge leaves and arrives, so the router needn't try the rest.
  return {
    fromSide: lane.leave !== undefined ? (level ? 'right' : 'bottom') : level ? 'bottom' : 'right',
    toSide: lane.enter !== undefined ? (level ? 'left' : 'top') : level ? 'top' : 'left',
    ...rest,
    waypoints: waypoints.filter((p, i) => !i || manhattan(p, waypoints[i - 1]) >= 1),
  };
}

/**
 * A return or skip lane beyond both ends (`Lane.out`): out of the source's side facing the lane,
 * from its corner toward the target, along the lane, and at `enter` into the target's side facing
 * back toward the source. Ignored once an end has moved past the lane or the turn.
 */
function outLane(rest: EdgeLayout, lane: Lane, a: Rect, b: Rect): EdgeLayout {
  const level = 'y' in lane,
    at = 'y' in lane ? lane.y : lane.x,
    [u, v] = level ? (['x', 'y'] as const) : (['y', 'x'] as const),
    depth = (r: Rect) => (level ? r.h : r.w),
    length = (r: Rect) => (level ? r.w : r.h),
    before = at < a[v],
    back = b[u] + length(b) / 2 < a[u] + length(a) / 2,
    enter = lane.enter;
  const beyond = (r: Rect) => (before ? at < r[v] : at > r[v] + depth(r));
  if (enter === undefined || !beyond(a) || !beyond(b)) return rest;
  const point = (along: number, across: number) =>
    level ? { x: rounded(along), y: rounded(across) } : { x: rounded(across), y: rounded(along) };
  if (lane.face) {
    // Square into the target's face toward the lane: the gap beside it holds another label.
    if (enter < b[u] || enter > b[u] + length(b)) return rest;
    const toward = level ? (before ? 'top' : 'bottom') : before ? 'left' : 'right';
    return {
      fromSide: toward,
      toSide: toward,
      ...rest,
      waypoints: [
        point(back ? a[u] + LANE_INSET : a[u] + length(a) - LANE_INSET, at),
        point(enter, at),
      ],
    };
  }
  if (back ? enter <= b[u] + length(b) : enter >= b[u]) return rest;
  const offset = (before ? -1 : 1) * Math.min(LANE_PORT, depth(b) / 2 - LANE_INSET);
  return {
    fromSide: level ? (before ? 'top' : 'bottom') : before ? 'left' : 'right',
    toSide: level ? (back ? 'right' : 'left') : back ? 'bottom' : 'top',
    ...rest,
    waypoints: [
      point(back ? a[u] + LANE_INSET : a[u] + length(a) - LANE_INSET, at),
      point(enter, at),
      // Into the target one port gap off its middle, on the lane's side: clear of the flow's
      // own line through the middle of that side.
      point(enter, b[v] + depth(b) / 2 + offset),
    ],
    toOffset: offset,
  };
}

/** Engine input for the visible part of a diagram with the given rectangles. */
const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** The side among `sides` that faces `toward` most. */
function facing(r: Rect, sides: Side[], toward: Point) {
  const c = centre(r),
    d = { x: toward.x - c.x, y: toward.y - c.y };
  const score = (s: Side) => SIDE_VECTORS[s].x * d.x + SIDE_VECTORS[s].y * d.y;
  return sides.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/** How far outside the outline a line to a cell with no free side ends its routed part. */
const STUB_GAP = 14;

/** A line's end at a cell whose sides are all inside its group. */
interface CrossEnd {
  /** The outline side it enters by, and a thin stub just outside it that the router aims for. */
  side: Side;
  stub: Rect;
  /** From just outside the outline to the cell's edge. */
  cross: [Point, Point];
}

/**
 * Where lines meet cells. A cell can be reached only through the sides it has on its group's
 * outline (its top faces the title band), so a line ends on the free side facing its other end.
 * A cell with no free side is reached across the cells in the way, from the outline side facing
 * the other end: the router aims for a stub outside the outline, and the line runs on from there.
 */
function cellEnds(doc: Diagram, vg: VisibleGraph, rects: Map<string, Rect>) {
  const sides = new Map<string, { from?: Side; to?: Side }>(),
    crosses = new Map<string, { from?: CrossEnd; to?: CrossEnd }>();
  for (const e of vg.edges) {
    const cfg = doc.layout.edges[e.id] || {};
    for (const [end, id, other, set] of [
      ['from', e.a, e.b, cfg.fromSide],
      ['to', e.b, e.a, cfg.toSide],
    ] as const) {
      const r = rects.get(id),
        g = rects.get(findNode(doc, id)?.parentId ?? ''),
        o = rects.get(other);
      if (set || !r || !g || !o || !isCell(doc, id)) continue;
      const near = (a: number, b: number) => Math.abs(a - b) < 0.5,
        parent = findNode(doc, id)?.parentId ?? '',
        // A cell over an empty slot meets the outline through it (#975).
        below = doc.graph.nodes.some(n => {
          const q = n.id !== id && n.parentId === parent ? rects.get(n.id) : undefined;
          return !!q && q.y >= r.y + r.h - 0.5 && q.x < r.x + r.w - 0.5 && q.x + q.w > r.x + 0.5;
        });
      const free: Side[] = [
        ...(near(r.x, g.x) ? (['left'] as const) : []),
        ...(near(r.x + r.w, g.x + g.w) ? (['right'] as const) : []),
        // A table's rows are met from the left or right, never below the last one.
        ...(!below && !doc.layout.containers[parent]?.table ? (['bottom'] as const) : []),
      ];
      if (free.length) {
        sides.set(e.id, { ...sides.get(e.id), [end]: facing(r, free, centre(o)) });
        continue;
      }
      const side = facing(g, ['left', 'right', 'top', 'bottom'], centre(o)),
        c = centre(r),
        out = SIDE_VECTORS[side],
        // The stub sits clear of the outline, so the router keeps its distance from the cells.
        at = {
          x: (side === 'left' ? g.x : side === 'right' ? g.x + g.w : c.x) + out.x * STUB_GAP,
          y: (side === 'top' ? g.y : side === 'bottom' ? g.y + g.h : c.y) + out.y * STUB_GAP,
        },
        edge = {
          x: side === 'left' ? r.x : side === 'right' ? r.x + r.w : c.x,
          y: side === 'top' ? r.y : side === 'bottom' ? r.y + r.h : c.y,
        },
        stub = out.y
          ? { x: at.x - 16, y: out.y < 0 ? at.y - 2 : at.y, w: 32, h: 2 }
          : { x: out.x < 0 ? at.x - 2 : at.x, y: at.y - 16, w: 2, h: 32 };
      crosses.set(e.id, {
        ...crosses.get(e.id),
        [end]: { side, stub, cross: [at, edge] },
      });
      sides.set(e.id, { ...sides.get(e.id), [end]: side });
    }
  }
  return { sides, crosses };
}

/**
 * How far below the middle of its node's side a line to a code range ends: at the range's middle
 * line. Undefined when the node is hidden in a collapsed group or the range is cut off.
 */
function rangeOffset(
  doc: Diagram,
  look: ResolvedAppearance,
  r: Rect | undefined,
  node: string,
  shown: string,
  name: string | undefined,
) {
  const n = name && node === shown ? findNode(doc, node) : undefined,
    range = n?.code?.ranges?.find(x => x.name === name);
  if (!range || !r) return undefined;
  const at = rangePort(
    n!.code!,
    codeLayout(n!.code!, n!.title, look, { width: r.w, height: r.h }),
    look,
    range,
  );
  return at === undefined ? undefined : at - r.h / 2;
}

/**
 * The side a line to the whole of `id` takes when `id` is a code node with range labels outside
 * its right edge: the one of left, top and bottom that faces `other`, and on the top or bottom
 * its port's offset to the middle of the drawn box. Undefined otherwise.
 */
export function routeInput(doc: Diagram, vg: VisibleGraph, all: Map<string, Rect>) {
  const look = resolveAppearance(doc.appearance),
    { sides, crosses } = cellEnds(doc, vg, all);
  // A line to a cell with no free side is routed to its stub outside the outline. A line to an
  // open group ends on the group's frame: a stub the frame's size, inside the group, so the frame
  // is not an obstacle to its own line. Lines at one group share its stub; a stub per line would
  // cover the others' ends and block them.
  const stubs = new Map<string, Rect>(),
    stubParent = new Map<string, string>(),
    framed = new Set(vg.groups.filter(g => !g.frame && !isCollapsed(doc, g.id)).map(g => g.id));
  for (const e of vg.edges) {
    const c = crosses.get(e.id);
    if (c?.from) stubs.set(`${e.id}:from`, c.from.stub);
    if (c?.to) stubs.set(`${e.id}:to`, c.to.stub);
    for (const [end, id] of [
      ['from', e.a],
      ['to', e.b],
    ] as const)
      if (framed.has(id) && !c?.[end]) {
        stubs.set(`${id}:frame`, all.get(id)!);
        stubParent.set(`${id}:frame`, id);
      }
  }
  const rects = all,
    service = (n: { id: string }) =>
      isService(findNode(doc, n.id) ?? {}, styleOf(doc, n.id).shape) && !isCell(doc, n.id);
  return {
    nodes: [
      ...vg.nodes.map(n => {
        // A code node's lines meet its drawn box; its outside range labels are obstacles below.
        const r = drawnRect(n, look, rects.get(n.id)!),
          shape = styleOf(doc, n.id).shape;
        // The router keeps ports 12px in from a corner; a marker's thin bar gets room to meet
        // lines at its middle.
        return shape === 'marker' && r.w < 32
          ? { ...n, ...r, x: r.x + r.w / 2 - 16, w: 32, shape }
          : {
              ...n,
              ...r,
              shape,
              ...(service(n) ? { core: ICON_TILE * nodeLook(doc, n.id, look).scale } : {}),
            };
      }),
      ...[...stubs].map(([id, r]) => ({
        id,
        title: '',
        ...r,
        shape: 'box' as ShapeKind,
        ...(stubParent.has(id) ? { parentId: stubParent.get(id), frame: true } : {}),
      })),
    ],
    // Outside range labels: no line crosses one. They sit flush on their leaders, so they get no
    // clearance: a line leaves its range along the leader, just under its label.
    marks: vg.nodes.flatMap(n => rangeLabelBoxes(n, look, rects.get(n.id)!)),
    // A soft or frameless group has no border for a line to cross or run along.
    groups: vg.groups
      .filter(g => !g.frame)
      .map(g => {
        const r = rects.get(g.id)!,
          collapsed = isCollapsed(doc, g.id),
          cells = collapsed ? undefined : cellsBandOf(doc, g.id),
          title = groupTitleAt(g, r.w, look, { cells, collapsed });
        return {
          ...g,
          ...r,
          collapsed,
          ...(doc.layout.containers[g.id]?.lane ? { lane: true } : {}),
          ...(cellsBandOf(doc, g.id) !== undefined ? { cells: true } : {}),
          // Room the title's icon and text take from the frame's left edge.
          titleWidth: title.x + Math.max(...title.lines.map(t => measureText(t, title.type))) + 8,
          // A wrapped title makes the band it blocks taller by a line per extra line. A title on
          // the frame's line blocks only its lower half: the rest is outside the frame.
          ...(title.tab
            ? { titleHeight: title.tab.h / 2 }
            : g.titleLines
              ? { titleHeight: 28 + (g.titleLines - 1) * look.groupTitle.lineHeight }
              : {}),
        };
      }),
    // Text no line runs through: a soft group's title on the tint, and the half of a title on a
    // frame's line that is above the frame. A line to that frame then meets it beside the title.
    titles: vg.groups.flatMap(g => {
      if (!g.title || isCollapsed(doc, g.id)) return [];
      const r = rects.get(g.id)!,
        id = g.id + ':title';
      if (g.frame === 'soft') {
        const h = g.hull?.[0] ?? { x: 0, y: 0, w: r.w, h: r.h },
          type = look.annotation,
          text = truncateText(g.title, Math.max(40, h.w - 2 * SOFT_PAD), type);
        return {
          id,
          x: r.x + h.x + SOFT_TITLE.x,
          y: r.y + h.y + SOFT_TITLE.y - type.lineHeight / 2,
          w: measureText(text, type),
          h: type.lineHeight,
        };
      }
      const tab =
        !g.frame && cellsBandOf(doc, g.id) === undefined
          ? groupTitleAt(g, r.w, look).tab
          : undefined;
      // It ends a little above the frame, so with its clearance it does not reach inside.
      return tab ? { id, x: r.x + tab.x, y: r.y + tab.y, w: tab.w, h: -tab.y - TITLE_CLEAR } : [];
    }),
    // Sequence messages are drawn straight on their rows (`messageRoute`), not routed.
    edges: vg.edges
      .filter(e => doc.layout.edges[e.id]?.row === undefined)
      .map(e => {
        const end = (key: string, id: string) =>
            stubs.has(key) ? key : stubs.has(`${id}:frame`) ? `${id}:frame` : id,
          from = end(`${e.id}:from`, e.a),
          to = end(`${e.id}:to`, e.b),
          side = sides.get(e.id),
          // An end on a code range meets the node's left or right side at the range's lines.
          fromAt =
            from === e.from
              ? rangeOffset(doc, look, rects.get(from), e.from, e.a, e.fromRange)
              : undefined,
          toAt =
            to === e.to ? rangeOffset(doc, look, rects.get(to), e.to, e.b, e.toRange) : undefined,
          ranged = fromAt !== undefined || toAt !== undefined,
          // A table's row is met from the left or right only, so its set side stays.
          row = [e.a, e.b].some(
            id => doc.layout.containers[findNode(doc, id)?.parentId ?? '']?.table,
          );
        return {
          ...e,
          from,
          to,
          ranges: [
            ...(fromAt !== undefined ? [`${e.from}.${e.fromRange}`] : []),
            ...(toAt !== undefined ? [`${e.to}.${e.toRange}`] : []),
          ],
          autoLane: !!doc.layout.edges[e.id]?.lane && !doc.layout.edges[e.id]?.waypoints?.length,
          // Sides the file sets give way when no clear route keeps them; a cell's or a range's
          // side is where the drawing puts it.
          ...(!side && !ranged && !row && !doc.layout.edges[e.id]?.fixed ? { yields: true } : {}),
          cfg: laneBends(
            {
              ...doc.layout.edges[e.id],
              ...(side?.from ? { fromSide: side.from } : {}),
              ...(side?.to ? { toSide: side.to } : {}),
              ...(fromAt !== undefined ? { fromAt } : {}),
              ...(toAt !== undefined ? { toAt } : {}),
              // A planned route meets the middle of a side; a range's port is elsewhere.
              ...(ranged ? { plan: undefined } : {}),
            },
            stubs.get(from) ?? rects.get(e.a)!,
            stubs.get(to) ?? rects.get(e.b)!,
          ),
        };
      }),
  };
}

/** Line a label wants left showing at each end of its run, as the compiler sizes a gap. */
const LABEL_RUN = 14;
/** Shortest run a slid bend leaves at the other end, for the corner and an arrowhead. */
const BEND_STUB = 16;
/** Closest a slid segment may run beside another line. */
const BEND_PARALLEL = 8;

/**
 * A labelled route with no run the label clears slides one bend along, so one run holds the label
 * away from the bend; a label on the corner reads as part of neither run. `w` and `h` are the
 * label's box. The bend moves the least that gives a run the label plus `LABEL_RUN` at each end,
 * or as close to that as the route allows while the label still clears both ends. The move stands
 * only when the route stays out of every box, crosses no more lines and runs beside no more.
 */
export function roomForLabel(
  points: Point[],
  w: number,
  h: number,
  boxes: Rect[],
  others: Point[][],
): Point[] {
  const level = (a: Point, b: Point) => Math.abs(a.y - b.y) < 0.5,
    // A label sits beside a level run, which must clear its width; an upright run passes through
    // the label and must show `LABEL_RUN` of line above and below it.
    clear = (ps: Point[]) =>
      ps
        .slice(1)
        .some((b, i) => manhattan(ps[i], b) >= (level(ps[i], b) ? w + 8 : h + 2 * LABEL_RUN));
  if (clear(points)) return points;
  // Another line crossing a segment, or running beside it closer than `BEND_PARALLEL`.
  const beside = (s: Seg, t: Seg) => {
    if (level(...s) !== level(...t)) return false;
    const c = level(...s) ? 'y' : 'x',
      d = c === 'y' ? 'x' : 'y';
    return (
      Math.abs(s[0][c] - t[0][c]) < BEND_PARALLEL &&
      Math.min(Math.max(s[0][d], s[1][d]), Math.max(t[0][d], t[1][d])) >
        Math.max(Math.min(s[0][d], s[1][d]), Math.min(t[0][d], t[1][d]))
    );
  };
  const conflicts = (ps: Point[]) =>
    segsOf(ps).reduce(
      (n, s) =>
        n +
        others.reduce(
          (m, o) => m + segsOf(o).filter(t => crossing(s, t) || beside(s, t)).length,
          0,
        ),
      0,
    );
  const before = conflicts(points);
  let best: Point[] | null = null,
    moved = Infinity;
  // Segment `i` runs from points[i] to points[i + 1]; it moves across itself, which lengthens one
  // neighbouring run and shortens the other.
  for (let i = 1; i + 2 < points.length; i++) {
    const [p, a, b, q] = points.slice(i - 1, i + 3),
      c = level(a, b) ? 'y' : 'x',
      need = (level(a, b) ? h : w) + 2 * LABEL_RUN,
      enough = (level(a, b) ? h : w) + 8,
      span = Math.abs(q[c] - p[c]) - BEND_STUB;
    // Both neighbours must run the same way, so the bend can slide between their far ends.
    if (Math.sign(a[c] - p[c]) !== Math.sign(q[c] - b[c]) || span < enough) continue;
    const dir = Math.sign(q[c] - p[c]),
      run = Math.min(need, span);
    for (const v of [p[c] + dir * run, q[c] - dir * run]) {
      const next = points.map((pt, j) => (j === i || j === i + 1 ? { ...pt, [c]: v } : pt)),
        changed = next.slice(i - 1, i + 3);
      if (Math.abs(v - a[c]) >= moved || Math.abs(v - a[c]) < 0.5) continue;
      // The ends keep their ports; the slid segment itself keeps clear of boxes and borders.
      if (segsOf(changed).some(([s, t]) => boxes.some(r => segmentHits(s, t, r)))) continue;
      if (boxes.some(r => segmentHits(next[i], next[i + 1], grown(r, BEND_PARALLEL)))) continue;
      if (conflicts(next) > before) continue;
      best = next;
      moved = Math.abs(v - a[c]);
    }
  }
  return best ?? points;
}

/** The visible line, including the marker setback and rounded corners. */
export function drawnPath(
  points: Point[],
  edge: Diagram['graph']['edges'][number] | undefined,
  radius: Corners,
) {
  return roundedPath(edge ? stoppedPoints(points, edge) : points, radius);
}

/**
 * The widest corner a curved line takes, the straight run it keeps at its ends, and its clearance.
 * `line` is one more than `HALO_REACH`, so a halo lies on a straight run.
 */
const CURVE = { max: 96, stub: 6, box: 4, line: 8 };

/**
 * The corners of a line under `lines=curved`. A corner of radius `r` stays between its two sides
 * and the curve `√u + √v = √r`, with `u` and `v` measured along the sides, so the widest radius
 * that clears a rectangle comes straight from its nearest point. `solid` is what the line must
 * keep off: boxes, labels, marks and other lines, already grown by their clearance. A line that
 * crosses another does it on a straight run, where its halo is drawn.
 */
export function curveRadii(points: Point[], radius: number, solid: Rect[]): number[] {
  return points.map((p, i) => {
    const least = cornerAt(points, i, radius),
      a = points[i - 1],
      b = points[i + 1];
    if (!a || !b || a.x === b.x || a.y === b.y) return least;
    // An end segment has one corner to serve; the others share theirs between two.
    const side = (q: Point, end: boolean) =>
      end ? manhattan(p, q) - CURVE.stub : manhattan(p, q) / 2;
    let r = Math.min(CURVE.max, side(a, i === 1), side(b, i === points.length - 2));
    const reach = (q: Point, o: Rect) =>
      q.x > p.x
        ? [o.x - p.x, o.x + o.w - p.x]
        : q.x < p.x
          ? [p.x - o.x - o.w, p.x - o.x]
          : q.y > p.y
            ? [o.y - p.y, o.y + o.h - p.y]
            : [p.y - o.y - o.h, p.y - o.y];
    for (const o of solid) {
      if (r <= least) break;
      const [u, uEnd] = reach(a, o),
        [v, vEnd] = reach(b, o);
      if (uEnd <= 0 || vEnd <= 0 || u >= r || v >= r) continue;
      r = Math.min(r, (Math.sqrt(Math.max(u, 0)) + Math.sqrt(Math.max(v, 0))) ** 2);
    }
    return Math.max(r, least);
  });
}

/** A route whose first point runs on, the way it points, to `words` when it faces them. */
function reachWords(points: Point[], words?: Rect): Point[] {
  const [a, b] = points;
  if (!words || !b) return [...points];
  const upright = Math.abs(a.x - b.x) < 0.5,
    [u, v, along, across] = upright
      ? (['x', 'y', 'w', 'h'] as const)
      : (['y', 'x', 'h', 'w'] as const),
    before = b[v] < a[v],
    edge = before ? words[v] : words[v] + words[across];
  if (a[u] < words[u] || a[u] > words[u] + words[along]) return [...points];
  // Only ever further in: the words lie past the end of the line.
  return (before ? edge > a[v] : edge < a[v])
    ? [{ ...a, [v]: edge }, ...points.slice(1)]
    : [...points];
}

/** The words of each node with no box, by id: a line runs on to them. `anyColor` as in `isBare`. */
export function openWords(
  doc: Diagram,
  vg: VisibleGraph,
  rects: Map<string, Rect>,
  anyColor = false,
): Map<string, Rect> {
  const look = resolveAppearance(doc.appearance);
  return new Map(
    vg.nodes
      .filter(n => isBare(doc, look, n.id, anyColor) || styleOf(doc, n.id).shape === 'dot')
      .map(n => [n.id, wordsRect(doc, n.id, n.title, rects.get(n.id)!)]),
  );
}

/** Add label positions and SVG paths to raw routes. Layout measures with `anyColor` (`isBare`). */
export function drawRoutes(
  doc: Diagram,
  vg: VisibleGraph,
  rects: Map<string, Rect>,
  result: Pick<RoutingResult, 'routes'> & { report?: Pick<RoutingReport, 'unfinished'> },
  halos = true,
  anyColor = false,
): DrawnRoute[] {
  // A route for an edge this graph doesn't draw (a timeline's on-chart line) is dropped.
  const visible = new Set(vg.edges.map(e => e.id));
  if (result.routes.some(r => !visible.has(r.id)))
    result = { ...result, routes: result.routes.filter(r => visible.has(r.id)) };
  const obstacles: Rect[] = vg.nodes.map(n => rects.get(n.id)!),
    borders: Rect[] = [],
    open = new Map<string, Rect>();
  const look = resolveAppearance(doc.appearance);
  for (const g of vg.groups) {
    const r = rects.get(g.id)!;
    // A soft group's title is text on its tint: a label's opaque box must not cover it.
    if (g.frame === 'soft' && g.title && !isCollapsed(doc, g.id)) {
      const h = g.hull?.[0] ?? { x: 0, y: 0, w: r.w, h: r.h },
        type = look.annotation,
        text = truncateText(g.title, Math.max(40, h.w - 2 * SOFT_PAD), type);
      obstacles.push({
        x: r.x + h.x + SOFT_TITLE.x,
        y: r.y + h.y + SOFT_TITLE.y - type.lineHeight / 2,
        w: measureText(text, type),
        h: type.lineHeight,
      });
    }
    if (g.frame) continue;
    if (isCollapsed(doc, g.id)) {
      obstacles.push(r);
      continue;
    }
    open.set(g.id, r);
    obstacles.push({ x: r.x, y: r.y, w: r.w, h: 32 });
    borders.push(
      { x: r.x - 1, y: r.y, w: 2, h: r.h },
      { x: r.x + r.w - 1, y: r.y, w: 2, h: r.h },
      { x: r.x, y: r.y + r.h - 1, w: r.w, h: 2 },
    );
  }
  const byEdge = new Map(vg.edges.map(e => [e.id, e])),
    radius = doc.settings.routing?.cornerRadius ?? 6,
    { crosses } = cellEnds(doc, vg, rects);
  const message = (route: Route) => doc.layout.edges[route.id]?.row !== undefined;
  // A line to a cell with no free side runs on from its stub across the cells to that cell.
  result = {
    ...result,
    routes: [
      ...result.routes
        .filter(r => doc.layout.edges[r.id]?.row === undefined)
        .map(route => {
          const c = crosses.get(route.id);
          if (!c) return route;
          return {
            ...route,
            points: [
              ...(c.from ? [c.from.cross[1], c.from.cross[0]] : []),
              ...route.points,
              ...(c.to ? [c.to.cross[0], c.to.cross[1]] : []),
            ],
          };
        }),
      ...vg.edges.flatMap(e => {
        const row = doc.layout.edges[e.id]?.row;
        return row === undefined
          ? []
          : [
              messageRoute(e, row, rects.get(e.a)!, rects.get(e.b)!, look, (id, y, right) =>
                barEdge(doc.layout.sequence?.activations, id, y, right),
              ),
            ];
      }),
    ],
  };
  // A node with no box has nothing for a line to meet, so the line runs on to its words.
  const words = openWords(doc, vg, rects, anyColor);
  if (words.size) {
    result = {
      ...result,
      routes: result.routes.map(route => {
        const e = byEdge.get(route.id)!,
          points = reachWords(reachWords(route.points, words.get(e.a)).reverse(), words.get(e.b));
        return { ...route, points: points.reverse() };
      }),
    };
  }
  // A label too long for every run of its line gets a run of its own: the bend slides along,
  // unless the label's best spot on the moved line crosses or crowds more than it did.
  result = {
    ...result,
    routes: result.routes.map((route, i) => {
      const label = byEdge.get(route.id);
      if (
        !label?.label ||
        route.blocked ||
        route.retainedLane ||
        message(route) ||
        doc.layout.edges[route.id]?.waypoints?.length
      )
        return route;
      const { w, h } = edgeLabelSize(label, look),
        others = result.routes.filter((_, j) => j !== i).map(r => r.points),
        points = roomForLabel(route.points, w, h, [...obstacles, ...borders], others),
        best = (ps: Point[]) =>
          Math.min(
            ...labelSpots(label, ps, obstacles, look, { routes: others, borders }).spots.map(
              s => s.cost,
            ),
          );
      return points === route.points || best(points) > best(route.points)
        ? route
        : { ...route, points };
    }),
  };
  // A plain arrow claims no room, so a diagram without markers places its labels as it did.
  const marks = result.routes.flatMap(route => {
    const edge = findEdge(doc, route.id);
    return edge && hasMarkers(edge) ? markerRects(route.points, edge) : [];
  });
  // A label's home is the nearest open group that holds both ends of its edge.
  const home = (e: VisibleEdge) => {
    const up = new Set(ancestors(doc, e.b));
    return open.get(ancestors(doc, e.a).find(g => up.has(g) && open.has(g)) ?? '');
  };
  // The dash pattern a line is drawn with, if any.
  const dashOf = (id: string) => {
    const edge = findEdge(doc, id);
    return (
      edge && (statusPaint(look, edge.status, edge.spot).dash ?? (edge.dashed ? '5 5' : undefined))
    );
  };
  // Labels are placed together once every route exists, so none sits on a line drawn after it.
  // The scope's label share, with this drawing's own cut mark: a drawing reports `rough` only
  // for what it skipped.
  const labelWork = allowance?.labels,
    cutBefore = !!labelWork?.cut;
  if (labelWork) labelWork.cut = false;
  const labelled = result.routes.filter(route => byEdge.get(route.id)!.label && !message(route)),
    boxes = placeEdgeLabels(
      labelled.map(route => {
        const cfg = doc.layout.edges[route.id] || {};
        return {
          label: byEdge.get(route.id)!,
          points: route.points,
          avoid: {
            // Lines that stopped at the work limit run through everything: labels then keep
            // clear of boxes and each other only, which costs far less.
            routes: result.report?.unfinished
              ? []
              : result.routes.filter(r => r !== route).map(r => r.points),
            borders,
            marks,
            home: home(byEdge.get(route.id)!),
            dashed: !!dashOf(route.id),
          },
          dx: cfg.labelDx || 0,
          dy: cfg.labelDy || 0,
        };
      }),
      obstacles,
      look,
      [],
      labelWork,
    ),
    labels = new Map(labelled.map((route, i) => [route, boxes[i]]));
  // A label can fit between two boxes while its padding still hides the arrowhead.
  // Trim the padding only when the full text and a small margin fit beside the wings.
  for (const [route, label] of labels) {
    const edge = byEdge.get(route.id)!;
    if (hasMarkers(edge)) continue;
    const end = route.points.at(-1)!,
      prev = route.points.at(-2);
    if (!prev) continue;
    const flat = prev.y === end.y;
    if (!flat && prev.x !== end.x) continue;
    const axis = flat ? 'x' : 'y',
      across = flat ? 'y' : 'x',
      size = flat ? 'w' : 'h';
    if (Math.abs(end[across] - label[across]) > (flat ? label.h : label.w) / 2 + ARROW_HALF_HEIGHT)
      continue;
    const gap = Math.sign(end[axis] - prev[axis]) * (end[axis] - label[axis]);
    const room = 2 * (gap - ARROW_REACH);
    if (gap <= 0 || room >= label[size]) continue;
    const lines = edgeLabelLines(edge.label!, look, false, label.wrap);
    // Preserve the full line box for accented, combining or fallback glyphs.
    if (!flat && lines.some(line => /[^ -~]/u.test(line))) continue;
    const ink = flat
      ? Math.max(...lines.map(line => measureText(line, look.annotation))) +
        edgeIconRoom(edge, look)
      : look.annotation.size + (lines.length - 1) * look.annotation.lineHeight;
    label[size] = Math.min(label[size], Math.max(ink + 4, room));
  }
  // Keep leader clearance separate from label placement: include plain arrows and painted bends.
  const leaderMarks = result.routes.flatMap(route => {
    const edge = findEdge(doc, route.id);
    return edge ? markerRects(route.points, edge) : [];
  });
  const curved = look.style.lines === 'curved' ? new Map<Route, number[]>() : undefined;
  if (curved) {
    const solid = [
        ...obstacles.map(r => grown(r, CURVE.box)),
        ...leaderMarks.map(r => grown(r, 2)),
        ...[...labels.values()].map(l => ({ x: l.x - l.w / 2, y: l.y - l.h / 2, w: l.w, h: l.h })),
        ...borders.map(r => grown(r, CURVE.line)),
      ],
      runs = result.routes.map(r =>
        segsOf(r.points).map(([a, b]) => {
          const x = Math.min(a.x, b.x),
            y = Math.min(a.y, b.y);
          return grown({ x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }, CURVE.line);
        }),
      );
    result.routes.forEach((route, i) => {
      if (message(route)) return;
      // Out of budget, the lines left keep the corners every other look draws.
      if (labelWork?.over) return labelWork.skip();
      labelWork?.charge((solid.length + result.routes.length) >> 4);
      const edge = findEdge(doc, route.id);
      curved.set(
        route,
        curveRadii(edge ? stoppedPoints(route.points, edge) : route.points, radius, [
          ...solid,
          ...runs.flatMap((s, j) => (j === i ? [] : s)),
        ]),
      );
    });
  }
  const corners = (route: Route): Corners => curved?.get(route) ?? radius;
  const bends = result.routes.flatMap(route => {
    const edge = findEdge(doc, route.id);
    return routeBends(edge ? stoppedPoints(route.points, edge) : route.points, corners(route));
  });
  const leaders: Point[][] = [];
  for (const [route, label] of labels) {
    if (route.blocked) continue;
    const dash = dashOf(route.id);
    const otherLabels = [...labels]
      .filter(([r]) => r !== route)
      .map(([, l]) => ({
        x: l.x - l.w / 2,
        y: l.y - l.h / 2,
        w: l.w,
        h: l.h,
      }));
    label.leader = labelLeader(
      label,
      route.points,
      [...obstacles, ...borders, ...leaderMarks, ...bends, ...otherLabels],
      [...result.routes.filter(r => r !== route).map(r => r.points), ...leaders],
      dash,
      corners(route),
      stoppedPoints(route.points, findEdge(doc, route.id)!),
      labelWork,
    );
    if (label.leader) leaders.push(label.leader.points);
  }
  // A sequence message's label sits just above its line, centred between two lifelines, or
  // beside a self-message's loop, so it never hides the arrow and every row reads the same way.
  for (const route of result.routes) {
    const label = byEdge.get(route.id)!.label;
    if (!label || !message(route)) continue;
    const { w, h } = edgeLabelSize(label, look, true),
      [a, b] = [route.points[0], route.points[route.points.length - 1]];
    labels.set(
      route,
      byEdge.get(route.id)!.message === 'action'
        ? // A local action's label fills its box, less the border.
          {
            x: route.points[0].x,
            y: route.points[0].y + (h + 2 * ACTION_PAD) / 2,
            w: w + 2 * ACTION_PAD - 2,
            h: h + 2 * ACTION_PAD - 2,
          }
        : route.from === route.to
          ? {
              x: route.points[1].x + SELF_LOOP.label + w / 2,
              y: (route.points[1].y + route.points[2].y) / 2,
              w,
              h,
            }
          : {
              x: doc.layout.edges[route.id]?.labelX ?? (a.x + b.x) / 2,
              y: a.y - h / 2 - 1,
              w,
              h,
            },
    );
  }
  const frames = vg.groups.flatMap(g =>
    g.frame || isCollapsed(doc, g.id) ? [] : [rects.get(g.id)!],
  );
  const whole = wholeLines(
    result.routes.map(r => {
      const edge = findEdge(doc, r.id);
      return { points: r.points, marks: edge ? markerRects(r.points, edge) : [] };
    }),
  );
  const drawn = result.routes.map((route, i) => {
    const c = crosses.get(route.id),
      edge = findEdge(doc, route.id);
    return {
      ...route,
      label: labels.get(route) ?? null,
      path: drawnPath(route.points, edge, corners(route)),
      // Past the label share, the lines left get no halo where they cross.
      halo:
        halos && !(labelWork && labelWork.over && (labelWork.skip(), true))
          ? haloPath(
              route.points,
              result.routes
                .filter((_, j) => j !== i && !(whole.has(i) && whole.has(j)))
                .map(r => r.points),
              frames,
              labelWork,
            )
          : '',
      ...(c?.to ? { cross: c.to.cross } : c?.from ? { cross: c.from.cross } : {}),
    };
  });
  if (labelWork) {
    // Labels or halos made with less search than without a limit: not the full drawing.
    if (labelWork.cut) note('rough');
    labelWork.cut ||= cutBefore;
  }
  // Later lines draw over earlier ones, so a whole line goes last and the other line gives way.
  return [...drawn.filter((_, i) => !whole.has(i)), ...drawn.filter((_, i) => whole.has(i))];
}

/** Width of the halo under a connection, in drawing units. */
export const HALO_WIDTH = 8;
/** How far a halo piece runs each way from a crossing, along the line. */
export const HALO_REACH = 7;

type Seg = [Point, Point];
const segsOf = (points: Point[]): Seg[] => points.slice(1).map((p, i) => [points[i], p]);

const level = (s: Seg) => Math.abs(s[0].y - s[1].y) < 0.5,
  upright = (s: Seg) => Math.abs(s[0].x - s[1].x) < 0.5,
  between = (t: number, p: number, q: number) =>
    t > Math.min(p, q) + 0.5 && t < Math.max(p, q) - 0.5;

/** Where upright and level segments `a` and `b` cross, strictly inside both. */
function crossing(a: Seg, b: Seg): Point | null {
  const [h, v] = level(a) && upright(b) ? [a, b] : upright(a) && level(b) ? [b, a] : [null, null];
  if (!h || !v) return null;
  const x = v[0].x,
    y = h[0].y;
  return between(x, h[0].x, h[1].x) && between(y, v[0].y, v[1].y) ? { x, y } : null;
}

type Box = { x0: number; y0: number; x1: number; y1: number };
function boxOf(points: Point[]): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    b.x0 = Math.min(b.x0, p.x);
    b.y0 = Math.min(b.y0, p.y);
    b.x1 = Math.max(b.x1, p.x);
    b.y1 = Math.max(b.y1, p.y);
  }
  return b;
}
/** Two lines cross only where their boxes meet: a crossing lies on both. */
const meet = (a: Box, b: Box) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

/**
 * The lines, by index, that another line's halo would cut at a mark. A halo there leaves half a
 * mark, or on a short line almost nothing, so these lines stay whole.
 */
export function wholeLines(lines: { points: Point[]; marks: Rect[] }[]): Set<number> {
  const out = new Set<number>(),
    segs = lines.map(l => segsOf(l.points)),
    boxes = lines.map(l => boxOf(l.points));
  lines.forEach(({ marks }, i) => {
    if (!marks.length) return;
    const hit = lines.some(
      (_, j) =>
        j !== i &&
        meet(boxes[i], boxes[j]) &&
        segs[i].some(s =>
          segs[j].some(c => {
            const p = crossing(s, c);
            return p && marks.some(m => inside(p, m, HALO_WIDTH / 2));
          }),
        ),
    );
    if (hit) out.add(i);
  });
  return out;
}

/** The pieces of `points` around each place it crosses `others` or a frame's border, as a path. */
/**
 * The halo pieces where a line crosses others and group frames. With `work`, it costs a step
 * per 16 segments it tests, and 64 and 8 a group frame per piece: about what the renderer
 * spends sampling the surface under it.
 */
export function haloPath(
  points: Point[],
  others: Point[][],
  frames: Rect[],
  work?: Budget,
): string {
  const box = boxOf(points);
  // Lines whose boxes miss this one's cannot cross it; the rest keep their order.
  const cuts = [
    ...others.filter(o => meet(box, boxOf(o))).flatMap(segsOf),
    ...frames.flatMap(r =>
      segsOf([
        { x: r.x, y: r.y },
        { x: r.x + r.w, y: r.y },
        { x: r.x + r.w, y: r.y + r.h },
        { x: r.x, y: r.y + r.h },
        { x: r.x, y: r.y },
      ]),
    ),
  ];
  const out: string[] = [];
  work?.charge(1 + ((cuts.length * points.length) >> 4));
  for (const s of segsOf(points)) {
    const len = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
    if (!len) continue;
    const dx = (s[1].x - s[0].x) / len,
      dy = (s[1].y - s[0].y) / len;
    for (const c of cuts) {
      const p = crossing(s, c);
      if (!p) continue;
      const at = Math.hypot(p.x - s[0].x, p.y - s[0].y),
        from = Math.max(0, at - HALO_REACH),
        to = Math.min(len, at + HALO_REACH);
      const r = (n: number) => Math.round(n * 10) / 10;
      spend(work, 64 + 8 * frames.length);
      out.push(
        `M${r(s[0].x + dx * from)} ${r(s[0].y + dy * from)}L${r(s[0].x + dx * to)} ${r(s[0].y + dy * to)}`,
      );
    }
  }
  return out.join('');
}

/**
 * The side of the activation bars a participant has at height `y`: the right side of the
 * outermost bar, or the left side of the first. Undefined where no bar is open.
 */
function barEdge(bars: Activation[] | undefined, id: string, y: number, right: boolean) {
  const open = (bars ?? []).filter(b => b.node === id && y >= b.y && y <= b.y + b.h);
  if (!open.length) return undefined;
  return right ? Math.max(...open.map(b => b.x + b.w)) : Math.min(...open.map(b => b.x));
}

/**
 * A sequence message: a straight line at its row from the source's lifeline (the middle of the
 * box) to the target's, or, sent to itself, a short loop out to the right and back.
 */
function messageRoute(
  e: VisibleEdge,
  row: number,
  a: Rect,
  b: Rect,
  look: ResolvedAppearance,
  edge: (id: string, y: number, right: boolean) => number | undefined,
): Route {
  const mid = a.x + a.w / 2,
    right = b.x + b.w / 2 >= mid,
    box = e.message === 'action' ? actionSize(e.label, look) : undefined,
    self = e.a === e.b;
  // A message ends on the side of an activation bar, where its participant has one at this row.
  const from = box ? mid : (edge(e.a, row, self || right) ?? mid),
    to = edge(e.b, row, !right) ?? b.x + b.w / 2,
    back = self ? (edge(e.a, row + SELF_LOOP.down, true) ?? mid) : mid,
    out = Math.max(from, back) + SELF_LOOP.out;
  const points = box
    ? // A local action: a box round its label, centred on the lifeline at its row.
      [
        { x: from, y: row - box.h / 2 },
        { x: from + box.w / 2, y: row - box.h / 2 },
        { x: from + box.w / 2, y: row + box.h / 2 },
        { x: from - box.w / 2, y: row + box.h / 2 },
        { x: from - box.w / 2, y: row - box.h / 2 },
        { x: from, y: row - box.h / 2 },
      ]
    : self
      ? [
          { x: from, y: row },
          { x: out, y: row },
          { x: out, y: row + SELF_LOOP.down },
          { x: back, y: row + SELF_LOOP.down },
        ]
      : [
          { x: from, y: row },
          { x: to, y: row },
        ];
  return {
    id: e.id,
    from: e.a,
    to: e.b,
    fromSide: right ? 'right' : 'left',
    toSide: right ? 'left' : 'right',
    fromOffset: 0,
    toOffset: 0,
    points,
    blocked: false,
  };
}

/**
 * Recent routings by their exact input. Routing a large drawing takes seconds, and the same
 * geometry is often routed again: the Grid view's panels, an export, undo back to a shape, or
 * routes the engine worker already drew.
 */
const recent = new Map<string, RoutingResult>();

/**
 * How a routing under a work limit ended, worst last: `full`, as without a limit; `rough`, every
 * line routed but not every one improved (the passes that reroute stopped, or quick mode drew
 * them after the full routing ran out); `stopped`, some lines run through what is in the way.
 */
export type RouteEnd = 'full' | 'rough' | 'stopped';
export const ROUTE_ENDS: RouteEnd[] = ['full', 'rough', 'stopped'];

/**
 * What a `routeWork` scope may still spend, in steps: routing's share (three quarters of the
 * limit) and the share for labels and crossing halos (an eighth: their steps cost about twice a
 * routing step). Every routing and label placement in the scope spends from it, so a drawing that
 * routes several times (a Compare's panels) shares one limit.
 */
export interface Allowance {
  routes: Budget;
  labels: Budget;
}
// The scope's allowance, whether a full routing that runs out tries quick mode, and the worst
// end so far.
let allowance: Allowance | null = null;
let quickAfter = false;
let worst: RouteEnd = 'full';
const note = (end: RouteEnd) => {
  if (ROUTE_ENDS.indexOf(end) > ROUTE_ENDS.indexOf(worst)) worst = end;
};

/**
 * Run `draw` with all its routing and label placement held to `work` grid steps in all (see
 * `Allowance` and `RoutingOptions.work`), and say how the worst routing ended. A full routing may
 * spend half of what routing has left. With `quick`, one that runs out is done again in quick
 * mode with the rest. `draw` must not await: the limit holds only while it runs.
 */
export function routeWork<T>(work: number | undefined, draw: () => T, quick = false) {
  return within(allowanceOf(work), draw, quick);
}

const allowanceOf = (work: number | undefined): Allowance | null =>
  work === undefined
    ? null
    : { routes: new Budget(Math.floor((work * 3) / 4)), labels: new Budget(Math.floor(work / 8)) };

function within<T>(spend: Allowance | null, draw: () => T, quick: boolean) {
  const outer = [allowance, quickAfter, worst] as const;
  allowance = spend;
  [quickAfter, worst] = [quick, 'full'];
  try {
    const value = draw();
    return { value, end: worst };
  } finally {
    const end = worst;
    [allowance, quickAfter, worst] = outer;
    note(end);
  }
}

/**
 * One `work` limit for drawings made between awaits, such as a deck's slides: each `run` spends
 * from the same allowance, with quick mode when it runs out, and `end` is the worst so far. Like
 * `routeWork`, what `run` calls must not await.
 */
export function routeScope(work: number | undefined) {
  const spend = allowanceOf(work);
  let end: RouteEnd = 'full';
  return {
    run<T>(draw: () => T): T {
      const ran = within(spend, draw, true);
      if (ROUTE_ENDS.indexOf(ran.end) > ROUTE_ENDS.indexOf(end)) end = ran.end;
      return ran.value;
    },
    get end() {
      return end;
    },
  };
}
export type RouteScope = ReturnType<typeof routeScope>;

/**
 * Run `call`, a host's callback, outside any `routeWork` scope (#757). Routing it does spends none
 * of the render's allowance, is not held to it, and does not change how the render's routing ended.
 */
export function outsideWork<T>(call: () => T): T {
  const outer = [allowance, quickAfter, worst] as const;
  [allowance, quickAfter, worst] = [null, false, 'full'];
  try {
    return call();
  } finally {
    [allowance, quickAfter, worst] = outer;
  }
}

function routingKey(
  doc: Diagram,
  vg: VisibleGraph,
  rects: Map<string, Rect>,
  options: { previous?: PriorRoute[]; quick?: boolean },
) {
  const input = routeInput(doc, vg, rects),
    settings = {
      ...doc.settings.routing,
      previous: options.previous ?? [],
      quick: !!options.quick,
      // A full routing that runs out is not drawn: it stops at once.
      ...(allowance
        ? {
            work: Math.max(
              0,
              options.quick ? allowance.routes.left : Math.floor(allowance.routes.left / 2),
            ),
            stopWhenOut: !options.quick,
          }
        : {}),
    };
  return { input, settings, key: JSON.stringify([input, settings]) };
}

function keep(key: string, result: RoutingResult) {
  recent.delete(key);
  recent.set(key, structuredClone(result));
  while (recent.size > 8) recent.delete(recent.keys().next().value!);
}

/** Full routes already computed for this drawing, or null. */
export function knownRoutes(doc: Diagram, vg: VisibleGraph, rects: Map<string, Rect>) {
  const hit = recent.get(routingKey(doc, vg, rects, {}).key);
  return hit ? structuredClone(hit) : null;
}

/** Record full routes computed elsewhere (the engine worker) for this drawing. */
export function rememberRoutes(
  doc: Diagram,
  vg: VisibleGraph,
  rects: Map<string, Rect>,
  result: RoutingResult,
) {
  keep(routingKey(doc, vg, rects, {}).key, result);
}

/** How many times a drawn line runs through another line's label. */
function throughLabels(routes: DrawnRoute[]) {
  let n = 0;
  for (const o of routes) {
    const l = o.label;
    if (!l) continue;
    const box = { x: l.x - l.w / 2, y: l.y - l.h / 2, w: l.w, h: l.h };
    for (const r of routes)
      if (r !== o && r.points.some((p, i) => i > 0 && segmentHits(r.points[i - 1], p, box))) n++;
  }
  return n;
}

/**
 * The detour pass's shortcuts as drawn, or the routes without them (`plain`) when those put fewer
 * lines through labels. The router cannot see labels, which are placed after it, so a shortcut
 * can take a line through another line's text (#1053). The labels are placed here for the
 * comparison only when the pass shortened a line, and they spend the label work as a drawing's
 * labels do.
 */
function clearOfLabels(
  doc: Diagram,
  vg: VisibleGraph,
  rects: Map<string, Rect>,
  result: RoutingResult,
  plain: () => RoutingResult,
) {
  const drawn = (r: RoutingResult) => throughLabels(drawRoutes(doc, vg, rects, r, false, true)),
    was = drawn(result);
  if (!was) return result;
  const other = plain();
  allowance?.routes.charge(other.report.spent ?? 0);
  return !other.report.unfinished && drawn(other) < was ? other : result;
}

export function routeResult(
  doc: Diagram,
  vg: VisibleGraph,
  rects: Map<string, Rect>,
  options: { previous?: PriorRoute[]; quick?: boolean } = {},
): RoutingResult {
  const { input, settings, key } = routingKey(doc, vg, rects, options),
    hit = recent.get(key),
    fork: { plain?: () => RoutingResult } = {};
  let result = hit ? structuredClone(hit) : RouteLab.compute(input, settings, fork);
  allowance?.routes.charge(result.report.spent ?? 0);
  if (!hit && fork.plain && !result.report.unfinished)
    result = clearOfLabels(doc, vg, rects, result, fork.plain);
  keep(key, result);
  const cut = result.report.unfinished;
  if (cut !== 'lines') {
    if (cut || (settings.quick && allowance)) note('rough');
    return result;
  }
  // A full routing cut in its first pass stopped there. Quick mode searches once a line and
  // skips the passes that reroute, so it often fits where the full one ran out.
  if (quickAfter && !settings.quick)
    return routeResult(doc, vg, rects, { ...options, quick: true });
  note('stopped');
  return result;
}

export function computeRoutes(
  doc: Diagram,
  vg: VisibleGraph,
  rects: Map<string, Rect>,
  options: { previous?: PriorRoute[]; quick?: boolean; anyColor?: boolean } = {},
): SceneRoutes {
  const result = routeResult(doc, vg, rects, options);
  return { result, routes: drawRoutes(doc, vg, rects, result, true, options.anyColor) };
}
