/**
 * A diagram report: what `POST /api/v1/reports` takes, its limits and its marks. The render
 * service, the CLI and the /report page share this file, so it runs in a Worker, in Node and in a
 * browser: import nothing from any one of them here.
 */

/**
 * A mark a sender draws on the diagram, in the drawing's own units (the SVG's `viewBox`). A rect
 * is its top-left corner and size, an arrow points from 1 to 2, and a text starts at `x` with its
 * first line's baseline at `y`.
 */
export type Mark =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'arrow'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'text'; x: number; y: number; text: string };

/** Where a report stands in triage, as the service keeps it. */
export const REPORT_STATES = ['new', 'grouped', 'fixed', 'wontfix'] as const;

/** Whether the garbled source lays out like the original, or the sender sent the original. */
export const LAYOUTS = ['same', 'changed', 'original'] as const;

/** The layout paths a sender's drawing can come from: the CLI's (`renderSvg`) or an editor's. */
export const DRAWN_BY = ['cli', 'editor'] as const;

/**
 * What the sender's side drew, under the report's ids: each node's and group's box `[x, y, w, h]`,
 * each line's points `[x1, y1, x2, y2, …]` and each line label's box, in the drawing's units. Triage compares it with a
 * fresh draw of `source`: a bug in the sender's layout path, or one keyed on ids the hidden copy
 * renamed, shows as a difference. Numbers and ids only: no text.
 */
export type Drawn = {
  by: (typeof DRAWN_BY)[number];
  boxes: Record<string, number[]>;
  lines: Record<string, number[]>;
  labels: Record<string, number[]>;
};

const KEYS = ['boxes', 'lines', 'labels'] as const;

export type ReportBody = {
  source: string;
  marks: Mark[];
  note: string;
  /** The draftably version the report was sent from. */
  version: string;
  /**
   * The app that made the report, with its release: `cli 0.25.0`, `editor 0.25.0` or
   * `site 0.25.0` (a build past a release adds `+<commit>`). Absent from older senders.
   */
  app?: string;
  layout: (typeof LAYOUTS)[number];
  /** The sender's drawing, when their side could draw it (a deck has none). */
  drawn?: Drawn;
  /** A deck's page the report is about, as `inspect file#slide` names it: `why`, `why~2`, `why@2`. */
  slide?: string;
};

/** Lengths are in UTF-16 units, as `String.length` and an input's `maxlength` count them. */
export const REPORT_LIMITS = {
  note: 2000,
  marks: 100,
  markText: 200,
  version: 64,
  /** The farthest a mark's number may be from 0: a rasterizer need not draw anything larger. */
  coordinate: 1_000_000,
  /** The sender's drawing: boxes, lines and labels in all, numbers in all, and an id's length. */
  drawnItems: 4000,
  drawnNumbers: 24_000,
  drawnId: 200,
};

const num = (v: number) => Math.round(v * 100) / 100;

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const NUMBERS = {
  rect: ['x', 'y', 'w', 'h'],
  arrow: ['x1', 'y1', 'x2', 'y2'],
  text: ['x', 'y'],
} as const;

function checkMark(mark: unknown): Mark | string {
  if (!record(mark) || !(mark.kind === 'rect' || mark.kind === 'arrow' || mark.kind === 'text'))
    return 'Each mark is a rect, an arrow or a text.';
  const kind = mark.kind;
  const out: Record<string, unknown> = { kind };
  for (const key of NUMBERS[kind]) {
    const v = mark[key];
    // NaN fails the comparison too.
    if (typeof v !== 'number' || !(Math.abs(v) <= REPORT_LIMITS.coordinate))
      return `A ${kind} mark needs numbers for ${NUMBERS[kind].join(', ')}.`;
    out[key] = v;
  }
  if (kind === 'text') {
    if (typeof mark.text !== 'string' || !mark.text.trim()) return 'A text mark needs its text.';
    if (mark.text.length > REPORT_LIMITS.markText)
      return `A text mark holds at most ${REPORT_LIMITS.markText} characters.`;
    out.text = mark.text;
  }
  return out as Mark;
}

/** `drawn` as a sender's drawing with only its own fields, or the reason it is not one. */
function checkDrawn(drawn: unknown): Drawn | string {
  const bad = 'drawn must hold by, boxes, lines and labels.';
  if (!record(drawn) || !DRAWN_BY.includes(drawn.by as Drawn['by'])) return bad;
  const out: Drawn = { by: drawn.by as Drawn['by'], boxes: {}, lines: {}, labels: {} };
  let items = 0,
    numbers = 0;
  for (const key of KEYS) {
    const all = drawn[key];
    if (!record(all)) return bad;
    for (const [id, nums] of Object.entries(all)) {
      if (!id || id.length > REPORT_LIMITS.drawnId)
        return `A drawn id holds 1 to ${REPORT_LIMITS.drawnId} characters.`;
      if (
        !Array.isArray(nums) ||
        (key === 'lines' ? nums.length % 2 || !nums.length : nums.length !== 4) ||
        !nums.every(v => typeof v === 'number' && Math.abs(v) <= REPORT_LIMITS.coordinate)
      )
        return key === 'lines'
          ? 'A drawn line is pairs of numbers.'
          : 'A drawn box or label is four numbers: x, y, w, h.';
      items++;
      numbers += nums.length;
      out[key][id] = nums as number[];
    }
  }
  if (items > REPORT_LIMITS.drawnItems || numbers > REPORT_LIMITS.drawnNumbers)
    return `A drawing holds at most ${REPORT_LIMITS.drawnItems} boxes, lines and labels, and ${REPORT_LIMITS.drawnNumbers} numbers.`;
  return out;
}

/**
 * `body` as a report with only the fields above, or the reason it is not one. Whether `source`
 * compiles, and its size, are for the service to check.
 */
export function checkReport(body: unknown): ReportBody | string {
  if (!record(body)) return 'The report must be a JSON object.';
  const { source, marks, note, version, app, layout, drawn, slide } = body;
  if (typeof source !== 'string' || !source.trim()) return 'source must be the diagram source.';
  if (typeof note !== 'string') return 'note must be text.';
  if (note.length > REPORT_LIMITS.note)
    return `The note holds at most ${REPORT_LIMITS.note} characters.`;
  if (typeof version !== 'string' || version.length > REPORT_LIMITS.version)
    return `version must be text of at most ${REPORT_LIMITS.version} characters.`;
  if (app != null && (typeof app !== 'string' || app.length > REPORT_LIMITS.version))
    return `app must be text of at most ${REPORT_LIMITS.version} characters.`;
  if (slide != null && (typeof slide !== 'string' || !/^[^\s@#]{1,200}(@\d{1,4})?$/.test(slide)))
    return 'slide must name one page of the deck: why, why~2 or why@2.';
  if (!LAYOUTS.includes(layout as ReportBody['layout']))
    return `layout must be ${LAYOUTS.join(', ')}.`;
  if (!Array.isArray(marks)) return 'marks must be a list.';
  if (marks.length > REPORT_LIMITS.marks) return `At most ${REPORT_LIMITS.marks} marks.`;
  const checked: Mark[] = [];
  for (const mark of marks) {
    const m = checkMark(mark);
    if (typeof m === 'string') return m;
    checked.push(m);
  }
  const report: ReportBody = {
    source,
    marks: checked,
    note,
    version,
    layout: layout as ReportBody['layout'],
  };
  if (app) report.app = app;
  if (slide) report.slide = slide as string;
  if (drawn !== undefined && drawn !== null) {
    const d = checkDrawn(drawn);
    if (typeof d === 'string') return d;
    report.drawn = d;
  }
  return report;
}

type Box = { x: number; y: number; width: number; height: number };

/** The boxes, lines and labels a drawing holds, as `Geometry` (runtime/geometry.ts) gives them. */
export interface DrawnGeometry {
  nodes: Record<string, Box>;
  groups: Record<string, Box>;
  edges: Record<string, { points: ReadonlyArray<{ x: number; y: number }>; label?: Box | null }>;
}

const tenth = (v: number) => Math.round(v * 10) / 10;

/**
 * `geo` as a sender's drawing. `rename` gives each id its name in the report, or null to leave
 * the item out. Null when the drawing is over the limits.
 */
export function drawnOf(
  geo: DrawnGeometry,
  by: Drawn['by'],
  rename: (id: string) => string | null,
): Drawn | null {
  const out: Drawn = { by, boxes: {}, lines: {}, labels: {} };
  for (const [id, b] of [...Object.entries(geo.groups), ...Object.entries(geo.nodes)]) {
    const name = rename(id);
    if (name) out.boxes[name] = [b.x, b.y, b.width, b.height].map(tenth);
  }
  for (const [id, e] of Object.entries(geo.edges)) {
    const name = rename(id);
    if (!name) continue;
    if (e.points.length) out.lines[name] = e.points.flatMap(p => [tenth(p.x), tenth(p.y)]);
    if (e.label)
      out.labels[name] = [e.label.x, e.label.y, e.label.width, e.label.height].map(tenth);
  }
  return typeof checkDrawn(out) === 'string' ? null : out;
}

/**
 * The ids the sender drew (`sent`) somewhere other than `here` draws them, or that `here` does
 * not draw, sorted. What only `here` draws is not counted: the sender's side may hide it (a
 * collapsed group). A difference under one unit is the same place.
 */
export function drawnDiff(sent: Drawn, here: Drawn): string[] {
  const out = new Set<string>();
  for (const key of KEYS)
    for (const [id, x] of Object.entries(sent[key])) if (partMoved(x, here[key][id])) out.add(id);
  return [...out].sort();
}

/** Whether a box, label or line the sender drew (`x`) is not where `y` draws it, or is missing. */
const partMoved = (x: number[], y: number[] | undefined) =>
  !y || x.length !== y.length || x.some((v, i) => Math.abs(v - y[i]) >= 1);

/** A rect mark around `box`, `margin` units clear of it on every side. */
export const markAround = (
  box: { x: number; y: number; width: number; height: number },
  margin = 8,
): Mark => ({
  kind: 'rect',
  x: num(box.x - margin),
  y: num(box.y - margin),
  w: num(box.width + 2 * margin),
  h: num(box.height + 2 * margin),
});

const SENT = '#2563eb';

/**
 * Where the sender's side drew the `ids` that a fresh draw puts elsewhere: dashed blue outlines
 * and lines, to put after the drawing and before the marks. With `here`, the fresh draw, only
 * the parts that moved are drawn: a moved label alone paints no line (#986).
 */
export function drawnSvg(drawn: Drawn, ids: string[], here?: Drawn) {
  const parts: string[] = [];
  const moved = (key: (typeof KEYS)[number], id: string) =>
    !here || partMoved(drawn[key][id], here[key][id]);
  for (const id of ids) {
    for (const key of ['boxes', 'labels'] as const) {
      const b = drawn[key][id];
      if (b && moved(key, id))
        parts.push(
          `<rect x="${num(b[0])}" y="${num(b[1])}" width="${num(b[2])}" height="${num(b[3])}" fill="none" stroke="${SENT}" stroke-width="2" stroke-dasharray="6 4"/>`,
        );
    }
    const l = drawn.lines[id];
    if (l && moved('lines', id))
      parts.push(
        `<polyline points="${l.map(num).join(' ')}" fill="none" stroke="${SENT}" stroke-width="2" stroke-dasharray="6 4"/>`,
      );
  }
  return `<g class="report-sent">${parts.join('')}</g>`;
}

const INK = '#e5484d';

/** Text as XML: characters XML cannot hold are dropped, the rest of the markup is escaped. */
const xml = (s: string) =>
  s
    .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function markSvg(m: Mark) {
  if (m.kind === 'rect')
    // A drag up or left gives a negative size, which SVG would not draw.
    return `<rect x="${num(Math.min(m.x, m.x + m.w))}" y="${num(Math.min(m.y, m.y + m.h))}" width="${num(Math.abs(m.w))}" height="${num(Math.abs(m.h))}" rx="4" fill="${INK}" fill-opacity="0.08" stroke="${INK}" stroke-width="2.5"/>`;
  if (m.kind === 'arrow') {
    const angle = Math.atan2(m.y2 - m.y1, m.x2 - m.x1);
    const barb = (turn: number) =>
      `${num(m.x2 - 13 * Math.cos(angle + turn))},${num(m.y2 - 13 * Math.sin(angle + turn))}`;
    return (
      `<line x1="${num(m.x1)}" y1="${num(m.y1)}" x2="${num(m.x2 - 8 * Math.cos(angle))}" y2="${num(m.y2 - 8 * Math.sin(angle))}" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>` +
      `<polygon points="${num(m.x2)},${num(m.y2)} ${barb(0.45)} ${barb(-0.45)}" fill="${INK}"/>`
    );
  }
  const lines = m.text
    .split(/\r?\n/)
    .map((line, i) => `<tspan x="${num(m.x)}" y="${num(m.y + i * 19)}">${xml(line)}</tspan>`)
    .join('');
  // A white outline keeps the words readable on a box, a line or a dark canvas.
  return `<text font-family="Inter, system-ui, sans-serif" font-size="15" font-weight="600" fill="#c1272d" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${lines}</text>`;
}

/** The marks as an SVG group, to put last in the diagram's `<svg>`. */
export const marksSvg = (marks: Mark[]) =>
  `<g class="report-marks">${marks.map(markSvg).join('')}</g>`;

/** A box in the drawing's units, as an SVG `viewBox` gives it. */
export type Rect = { x: number; y: number; w: number; h: number };

/** The space a mark takes. A text's width is estimated from its longest line. */
export function markBox(m: Mark): Rect {
  if (m.kind === 'rect')
    return {
      x: Math.min(m.x, m.x + m.w),
      y: Math.min(m.y, m.y + m.h),
      w: Math.abs(m.w),
      h: Math.abs(m.h),
    };
  if (m.kind === 'arrow')
    return {
      x: Math.min(m.x1, m.x2),
      y: Math.min(m.y1, m.y2),
      w: Math.abs(m.x2 - m.x1),
      h: Math.abs(m.y2 - m.y1),
    };
  const lines = m.text.split(/\r?\n/);
  return {
    x: m.x,
    y: m.y - 15,
    w: Math.max(...lines.map(l => l.length)) * 8.4,
    h: 20 + (lines.length - 1) * 19,
  };
}

/** The farthest the canvas grows past the drawing, so one stray number cannot shrink the image
 * to nothing. */
const REACH = 2000;

/**
 * `drawing` grown to hold `marks`: `margin` more on every side, and on a side where a mark comes
 * near the edge or passes it, `room` past that mark.
 */
export function canvasBox(drawing: Rect, marks: Mark[], margin = 0, room = 12): Rect {
  const boxes = marks.map(markBox);
  const grow = (past: (b: Rect) => number) =>
    Math.min(REACH, Math.max(margin, ...boxes.map(b => past(b) + room)));
  const right = drawing.x + drawing.w,
    bottom = drawing.y + drawing.h;
  const x = Math.floor(drawing.x - grow(b => drawing.x - b.x)),
    y = Math.floor(drawing.y - grow(b => drawing.y - b.y));
  return {
    x,
    y,
    w: Math.ceil(right + grow(b => b.x + b.w - right)) - x,
    h: Math.ceil(bottom + grow(b => b.y + b.h - bottom)) - y,
  };
}

/** `svg` with its canvas, paper and size grown to hold `marks` drawn past its edges. */
export function growSvg(svg: string, marks: Mark[]) {
  const root = /viewBox="(\S+) (\S+) (\S+) (\S+)" width="[\d.]+" height="[\d.]+"/.exec(svg);
  if (!root) return svg;
  const [x, y, w, h] = root.slice(1).map(Number),
    to = canvasBox({ x, y, w, h }, marks);
  if (to.x === x && to.y === y && to.w === w && to.h === h) return svg;
  const at = `x="${to.x}" y="${to.y}" width="${to.w}" height="${to.h}"`;
  return (
    svg
      .replace(
        root[0],
        `viewBox="${to.x} ${to.y} ${to.w} ${to.h}" width="${to.w}" height="${to.h}"`,
      )
      // The renderer's paper rect is the first thing after its definitions.
      .replace(
        /<\/defs><rect x="[^"]*" y="[^"]*" width="[^"]*" height="[^"]*"/,
        `</defs><rect ${at}`,
      )
  );
}
