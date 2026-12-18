import { describe, expect, it } from 'vitest';
import {
  canvasBox,
  checkReport,
  drawnDiff,
  drawnSvg,
  growSvg,
  marksSvg,
  type Drawn,
  type Mark,
  type ReportBody,
} from '../src/model/report';

const text = (t: string): Mark => ({ kind: 'text', x: 1, y: 2, text: t });
const report: ReportBody = {
  source: 'node a "Otter"',
  marks: [],
  note: '',
  version: '0.16.0',
  layout: 'same',
};
const check = (over: object) => checkReport({ ...report, ...over });

describe('checkReport', () => {
  it('takes a report at every limit', () => {
    const full = {
      note: 'n'.repeat(2000),
      version: 'v'.repeat(64),
      marks: Array.from({ length: 100 }, () => text('t'.repeat(200))),
    };
    expect(check(full)).toEqual({ ...report, ...full });
  });

  it('takes a slide that names one page, and refuses any other (#966)', () => {
    for (const slide of ['why', 'why~2', 'why@2', 'runbook~3@12'])
      expect(check({ slide }), slide).toEqual({ ...report, slide });
    for (const slide of ['why now', 'why@', 'a#b', 's'.repeat(201), 'why@12345', 2])
      expect(check({ slide }), String(slide)).toBe(
        'slide must name one page of the deck: why, why~2 or why@2.',
      );
  });

  it('refuses a report one past a limit, or with a bad shape', () => {
    const bad: object[] = [
      { note: 'n'.repeat(2001) },
      { version: 'v'.repeat(65) },
      { marks: Array.from({ length: 101 }, () => text('t')) },
      { marks: [text('t'.repeat(201))] },
      { marks: [text('  ')] },
      { marks: [{ kind: 'circle', x: 0, y: 0 }] },
      { marks: [{ kind: 'rect', x: 0, y: 0, w: '1', h: 1 }] },
      { marks: [{ kind: 'arrow', x1: 0, y1: 0, x2: NaN, y2: 1 }] },
      { marks: [{ kind: 'text', x: 1e7, y: 0, text: 't' }] },
      { marks: 'none' },
      { source: ' ' },
      { note: undefined },
      { layout: 'moved' },
      { drawn: { by: 'figma', boxes: {}, lines: {}, labels: {} } },
      { drawn: { by: 'cli', boxes: {}, lines: {} } },
      { drawn: { by: 'cli', boxes: { a: [0, 0, 1] }, lines: {}, labels: {} } },
      { drawn: { by: 'cli', boxes: {}, lines: { e: [0, 0, 1] }, labels: {} } },
      { drawn: { by: 'cli', boxes: {}, lines: {}, labels: { e: [0, 0, 1, 1, 1] } } },
      { drawn: { by: 'cli', boxes: { ['x'.repeat(201)]: [0, 0, 1, 1] }, lines: {}, labels: {} } },
      { drawn: { by: 'cli', boxes: {}, lines: { e: [0, 'a'] }, labels: {} } },
      // Past the numbers a drawing may hold, though each line is fine.
      {
        drawn: {
          by: 'cli',
          boxes: {},
          lines: Object.fromEntries(
            Array.from({ length: 13 }, (_, i) => [`e${i}`, Array(2000).fill(1)]),
          ),
          labels: {},
        },
      },
    ];
    for (const over of bad) expect(check(over), JSON.stringify(over)).toBeTypeOf('string');
    for (const body of [null, 'x', [report]]) expect(checkReport(body)).toBeTypeOf('string');
  });

  it('keeps a drawing with only its own fields', () => {
    const drawn = {
      by: 'editor',
      boxes: { a: [0, 0, 10, 10] },
      lines: { e: [0, 0, 5, 5] },
      labels: { e: [1, 1, 3, 2] },
    };
    expect(check({ drawn: { ...drawn, label: 'Otter' } })).toEqual({ ...report, drawn });
    expect(check({ drawn: null })).toEqual(report);
  });

  it('drops fields it does not know', () => {
    const mark = { kind: 'rect', x: 0, y: 0, w: 1, h: 1 };
    expect(check({ extra: 'e', marks: [{ ...mark, color: 'red' }] })).toEqual({
      ...report,
      marks: [mark],
    });
  });
});

describe('marksSvg', () => {
  it('escapes mark text and drops characters XML cannot hold', () => {
    const svg = marksSvg([text(`</text><script>"a" & 'b'\u0000\u000b\ud800 😀`)]);
    expect(svg).not.toContain('<script');
    expect(svg).toContain(
      '&#60;/text&#62;&#60;script&#62;&#34;a&#34; &#38; &#39;b&#39; 😀</tspan>',
    );
  });

  it('draws a rect dragged up and left', () => {
    expect(marksSvg([{ kind: 'rect', x: 10, y: 10, w: -4, h: -6 }])).toContain(
      '<rect x="6" y="4" width="4" height="6"',
    );
  });
});

describe('a canvas grown for marks', () => {
  const drawing = { x: 0, y: 0, w: 200, h: 100 };
  const outside: Mark = { kind: 'arrow', x1: -50, y1: 20, x2: 10, y2: 20 };

  it('has the margin on every side, and room past a mark that passes it', () => {
    expect(canvasBox(drawing, [], 120, 40)).toEqual({ x: -120, y: -120, w: 440, h: 340 });
    const far: Mark = { kind: 'rect', x: 190, y: 40, w: 200, h: 10 };
    expect(canvasBox(drawing, [outside, far], 120, 40)).toEqual({
      x: -120,
      y: -120,
      w: 550,
      h: 340,
    });
    // One stray number does not make a picture of nothing.
    expect(canvasBox(drawing, [{ ...far, x: 900_000 }]).w).toBe(2200);
  });

  it('grows the picture and its paper only where a mark passes the drawing', () => {
    const svg =
      '<svg viewBox="0 0 200 100" width="200" height="100"><defs></defs><rect x="0" y="0" width="200" height="100" fill="#fff"/></svg>';
    expect(growSvg(svg, [{ kind: 'rect', x: 20, y: 20, w: 10, h: 10 }])).toBe(svg);
    expect(growSvg(svg, [outside])).toBe(
      '<svg viewBox="-62 0 262 100" width="262" height="100"><defs></defs><rect x="-62" y="0" width="262" height="100" fill="#fff"/></svg>',
    );
  });
});

describe('drawnDiff', () => {
  it('names what the sender drew a unit or more away, or that is not drawn here', () => {
    const a: Drawn = {
      by: 'editor',
      boxes: { a: [0, 0, 10, 10], b: [5, 5, 1, 1] },
      lines: { e: [0, 0, 9, 9] },
      labels: { e: [1, 1, 4, 2] },
    };
    const b: Drawn = {
      by: 'cli',
      boxes: { a: [0.6, 0, 10, 10], b: [6, 5, 1, 1], c: [0, 0, 1, 1] },
      lines: {},
      labels: {},
    };
    expect(drawnDiff(a, b)).toEqual(['b', 'e']);
    // A label that moved names its line, though the line stayed.
    const moved = { ...a, labels: { e: [1, 30, 4, 2] } };
    expect(drawnDiff(moved, { ...a, by: 'cli' })).toEqual(['e']);
    // The overlay paints only the label that moved, not the line that stayed (#986).
    const svg = drawnSvg(moved, ['e'], { ...a, by: 'cli' });
    expect(svg.match(/<rect /g)).toHaveLength(1);
    expect(svg).toContain('y="30"');
    expect(svg).not.toContain('<polyline');
    // With no fresh drawing to compare, every part is painted, as before.
    expect(drawnSvg(moved, ['e'])).toContain('<polyline');
  });
});
