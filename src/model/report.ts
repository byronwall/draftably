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

/** Whether the garbled source lays out like the original, or the sender sent the original. */
export const LAYOUTS = ['same', 'changed', 'original'] as const;

export type ReportBody = {
  source: string;
  marks: Mark[];
  note: string;
  /** The draftably version the report was sent from. */
  version: string;
  layout: (typeof LAYOUTS)[number];
};

/** Lengths are in UTF-16 units, as `String.length` and an input's `maxlength` count them. */
export const REPORT_LIMITS = {
  note: 2000,
  marks: 100,
  markText: 200,
  version: 64,
  /** The farthest a mark's number may be from 0: a rasterizer need not draw anything larger. */
  coordinate: 1_000_000,
};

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

/**
 * `body` as a report with only the fields above, or the reason it is not one. Whether `source`
 * compiles, and its size, are for the service to check.
 */
export function checkReport(body: unknown): ReportBody | string {
  if (!record(body)) return 'The report must be a JSON object.';
  const { source, marks, note, version, layout } = body;
  if (typeof source !== 'string' || !source.trim()) return 'source must be the diagram source.';
  if (typeof note !== 'string') return 'note must be text.';
  if (note.length > REPORT_LIMITS.note)
    return `The note holds at most ${REPORT_LIMITS.note} characters.`;
  if (typeof version !== 'string' || version.length > REPORT_LIMITS.version)
    return `version must be text of at most ${REPORT_LIMITS.version} characters.`;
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
  return { source, marks: checked, note, version, layout: layout as ReportBody['layout'] };
}

const INK = '#e5484d';

/** Text as XML: characters XML cannot hold are dropped, the rest of the markup is escaped. */
const xml = (s: string) =>
  s
    .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const num = (v: number) => Math.round(v * 100) / 100;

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
