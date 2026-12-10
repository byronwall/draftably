import { describe, expect, it } from 'vitest';
import {
  checkReport,
  drawnDiff,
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
  });
});
