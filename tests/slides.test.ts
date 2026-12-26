import { pageReport } from '../src/cli/page-report';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  coverage,
  hasSlides,
  labelStep,
  layoutDeck,
  layoutSlide,
  MAX_COMPILES,
  MAX_ROUTED,
  pageScale,
  parseDeck,
  type PlacedDiagram,
  readLabelFloor,
  slideSvg,
  STEPS,
  type SlideLayout,
} from '../src/dsl/slides';
import { PDFDocument } from 'pdf-lib';
import { formatSource, parseModel, readSource } from '../src/dsl/syntax';
import { removeIds, renameId, setFields } from '../src/cli/edit';
import { layoutProse, readProse, readSpans } from '../src/model/prose';
import { measureText } from '../src/model/fonts';
import { compile } from '../src/dsl/compile';
import { projectScene } from '../src/dsl/project';
import { renderSvg } from '../src/runtime/svg-renderer';
import { schemeNotes } from '../src/cli/links';
import { buildPdf } from '../src/cli/pdf';
import { buildPptx } from '../src/cli/pptx';
import { budgetNotes } from '../src/cli/slide-images';
import { readImageFiles } from '../src/server/code-files';
import { readImage, type ImageFiles } from '../src/model/image-file';
import { contrast, CONTRAST } from '../src/model/appearance';
import { scrimBackdrop } from '../src/dsl/slides';
import { renderSlideSvg } from '../src/cli/svg';
import { writePng } from '../src/cli/png';
import os from 'node:os';
import path from 'node:path';

const dir = 'examples/slides';
const read = (name: string) => fs.readFileSync(`${dir}/${name}.draft`, 'utf8');
/** The files a fixture's `image` lines name, read as the CLI reads them. */
const imagesOf = (name: string) =>
  readImageFiles(read(name), path.resolve(`${dir}/${name}.draft`), process.cwd());
const files = {
  'queries/orders_report.sql': {
    text: fs.readFileSync(`${dir}/queries/orders_report.sql`, 'utf8'),
  },
};

const inside = (a: { x: number; y: number; w: number; h: number }, f: typeof a) =>
  a.x >= f.x - 0.5 &&
  a.y >= f.y - 0.5 &&
  a.x + a.w <= f.x + f.w + 0.5 &&
  a.y + a.h <= f.y + f.h + 0.5;
const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Design tasks 1, 2 (without build), 4 and 7: the proof of milestone 1.
describe.each(['title', 'why', 'opts', 'slow'])('task fixture %s', name => {
  it('fits with no layout line, readable type and blocks that keep apart', async () => {
    const source = read(name);
    expect(source).not.toMatch(/^layout /m);
    const deck = parseDeck(source, files),
      layout = await layoutSlide(deck, deck.slides[0]);
    expect(layout.diagnostics.filter(d => d.code === 'overflow' || d.level === 'error')).toEqual(
      [],
    );
    const floor = 20 * pageScale(deck.page),
      sizes = [...slideSvg(layout).matchAll(/font-size="([\d.]+)"/g)].map(m => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(floor - 0.01);
    for (const b of layout.blocks) expect(inside(b, layout.frame), b.id).toBe(true);
    for (const a of layout.blocks)
      for (const b of layout.blocks)
        if (a !== b) expect(overlap(a, b), `${a.id} ${b.id}`).toBe(false);
    for (const b of layout.blocks)
      if (b.kind === 'diagram') {
        // The diagram is laid out at the slide's label step, never scaled after layout.
        expect(b.scene.look.title.size).toBeCloseTo(layout.type.label, 6);
        expect(layout.type.label).toBeGreaterThanOrEqual(labelStep(deck.page));
        expect(STEPS.map(x => x * pageScale(deck.page))).toContainEqual(layout.type.label);
      }
  });
});

// A sparse slide takes larger type and a roomier diagram until its content fills the space under
// the title. Before the fit search went up, why, slow and opts covered 46%, 51% and 20%.
it.each(['why', 'slow'])('%s fills at least half the space under its title', async name => {
  const deck = parseDeck(read(name), files);
  expect(coverage(await layoutSlide(deck, deck.slides[0]))).toBeGreaterThanOrEqual(0.5);
});

it('draws a row of cards as tall as the tallest card text, the same on each card', async () => {
  const deck = parseDeck(read('opts'), files),
    l = await layoutSlide(deck, deck.slides[0]),
    cards = l.blocks.filter(b => b.kind === 'text');
  expect(cards).toHaveLength(2);
  expect(cards[0].h).toBe(cards[1].h);
  // Two short points and a heading: well under half the space, not stretched to fill it.
  expect(cards[0].h).toBeLessThan(l.region.h * 0.4);
});

// The fit rules, swept: when check reports no overflow, the slide keeps them (break-it claim 2).
describe('fit sweep', () => {
  const diagram = [
    'node api "API gateway"',
    'node orders "Orders"',
    'node payments "Payments" shape=pill',
    'edge e1 api -> orders "create"',
    'edge e2 orders -> payments "authorize"',
  ];
  const shapes: Record<string, string[]> = {
    bullets: [
      'text <<MD',
      ...[
        'Orders write first',
        'One queue replaces two cron jobs',
        'Retries read the stored order',
        'A double click makes one order',
        'Alerts page on trends',
      ].map(t => `  - ${t}`),
      'MD',
    ],
    beside: [
      'text <<MD',
      '  - Orders write first, so a failed charge loses nothing',
      '  - `retry` reads the stored order',
      'MD',
      ...diagram,
    ],
    cards: [
      'text "Before" <<MD',
      '  - Two cron jobs',
      'MD',
      'text "After" color=green <<MD',
      '  - One queue',
      'MD',
      'text "Next" <<MD',
      '  - Refunds move too',
      'MD',
    ],
    keyed: [
      'text <<MD',
      '  - Orders write first',
      'MD',
      ...diagram,
      'legend line solid "a call that waits"',
      'footnote "Numbers from the March rollout."',
    ],
    dense: [
      'text <<MD',
      ...Array.from(
        { length: 11 },
        (_, i) =>
          `  - step ${i} runs \`release --check\` on the stored order, then waits for the queue`,
      ),
      'MD',
      ...diagram,
    ],
    long: [
      'text <<MD',
      ...Array.from(
        { length: 9 },
        (_, i) => `  - point ${i} says a little more than it needs to, as points do`,
      ),
      'MD',
    ],
  };
  // Bodies of the slides that fit, at 1080 high: the sweep must reach the floor to test it.
  const bodies: number[] = [];
  afterAll(() => expect(Math.min(...bodies)).toBeLessThanOrEqual(22));
  const pages = ['16:9', '4:3', '1:1', '9:16', '1200x630'],
    themes = ['default', 'blueprint'];
  const cases = Object.keys(shapes).flatMap(shape =>
    pages.flatMap(page => themes.map(theme => [shape, page, theme] as const)),
  );
  it.each(cases)('%s on %s, %s theme', async (shape, page, theme) => {
    const source = [
        `page ${page}`,
        theme === 'blueprint' ? 'theme blueprint' : '',
        'slide s "Orders persist before payment, so a failed charge loses nothing"',
        ...shapes[shape],
      ].join('\n'),
      deck = parseDeck(source),
      l = await layoutSlide(deck, deck.slides[0]);
    if (l.diagnostics.some(d => d.code === 'overflow')) return;
    bodies.push(l.type.body / pageScale(l.page));
    const pageBox = { x: 0, y: 0, ...l.page },
      title = l.title!;
    expect(inside({ x: title.x, y: title.y, w: title.layout.w, h: title.layout.h }, l.frame)).toBe(
      true,
    );
    const boxes = l.blocks.map(b =>
      b.kind === 'text' ? { ...b, w: Math.min(b.w, b.body.w + 2 * b.pad) } : b,
    );
    for (const b of boxes) expect(inside(b, pageBox), b.id).toBe(true);
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) expect(overlap(a, b), `${a.id} ${b.id}`).toBe(false);
    // Slide text and node titles draw at the floor or above (W11: 20 px at 1080p). A theme's
    // annotations run under its titles, so they are the only text under the floor.
    const sizes = [...slideSvg(l).matchAll(/font-size="([\d.]+)"/g)].map(m => Number(m[1])),
      looks = l.blocks.flatMap(b => (b.kind === 'diagram' ? [b.scene.look] : []));
    for (const look of looks) {
      expect(look.title.size).toBeGreaterThanOrEqual(l.type.floor - 0.01);
      expect(look.annotation.size).toBeLessThan(look.title.size);
    }
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(
      Math.min(l.type.floor, ...looks.map(x => x.annotation.size)) - 0.01,
    );
  });
});

describe('slides', () => {
  it('reports overflow with the block id when twelve long bullets sit beside a diagram', async () => {
    const deck = parseDeck(read('crowded')),
      layout = await layoutSlide(deck, deck.slides[0]);
    const over = layout.diagnostics.filter(d => d.code === 'overflow');
    expect(over.map(d => d.ids)).toEqual([['crowded', 'points']]);
    expect(over[0].message).toMatch(/points is \d+ px too tall at the floor size/);
  });

  it('paints the page once: a diagram under text draws no canvas of its own over it', async () => {
    // Break-it C3: on a 1200x630 page the stack gap is under the drawing's 40 px pad, and its
    // canvas rect covered the last line of text above it.
    const deck = parseDeck(
        read('why').replace('page 16:9', 'page 1200x630') + '\nlayout why column',
      ),
      layout = await layoutSlide(deck, deck.slides[0]),
      diagram = layout.blocks.find(b => b.kind === 'diagram')!,
      // Edge labels sit on small canvas-colored rects; a canvas is as wide as the drawing.
      canvases = [
        ...slideSvg(layout).matchAll(/<rect [^>]*width="([\d.]+)"[^>]*fill="([^"]+)"/g),
      ].filter(m => m[2] === layout.look.canvas && Number(m[1]) >= diagram.w);
    expect(layout.arrangement).toBe('column');
    expect(canvases.length).toBe(1);
  });

  it('gives each slide the lines after it, and names text blocks with no id', () => {
    const deck = parseDeck(
      [
        'page 4:3',
        'slide a "First"',
        'subtitle "Under the first"',
        'text <<MD',
        '  # not a comment in a body',
        'MD',
        'node x "X"',
        'slide b "Second"',
        'text named "Heading" <<MD',
        '  one',
        'MD',
        'text <<MD',
        '  two',
        'MD',
        'node x "Another X"',
        'layout b column',
      ].join('\n'),
    );
    expect(deck.page).toMatchObject({ w: 1440, h: 1080 });
    const [a, b] = deck.slides;
    expect(a.subtitle).toBe('Under the first');
    expect(b.subtitle).toBeUndefined();
    expect(a.blocks.map(x => x.id)).toEqual(['a.text1', 'a.diagram']);
    expect(b.blocks.map(x => x.id)).toEqual(['named', 'b.text2', 'b.diagram']);
    expect(b.arrange?.mode).toBe('column');
    // Nodes written inside a slide are local to it.
    const labels = deck.slides.map(s =>
      s.blocks.flatMap(x => (x.kind === 'diagram' ? x.model.objects.map(o => o.label) : [])),
    );
    expect(labels).toEqual([['X'], ['Another X']]);
  });

  it('leaves a file with no slide line to the diagram parser, which refuses slide words', () => {
    for (const f of fs.readdirSync('examples').filter(n => n.endsWith('.draft')))
      expect(hasSlides(readSource(fs.readFileSync(`examples/${f}`, 'utf8'))), f).toBe(false);
    expect(() => parseModel('page 16:9\nnode a "A"')).toThrow(/Line 1: page sets the frame/);
    expect(() => parseModel('text <<MD\n  - a\nMD')).toThrow(/belongs to a slide/);
    expect(() => parseDeck('page a9\nslide x "X"')).toThrow(/Unknown page size a9/);
  });

  it('formats a deck without changing it, and keeps it through set, rm and mv', () => {
    for (const name of ['why', 'opts', 'slow']) {
      const source = read(name),
        once = formatSource(source);
      expect(formatSource(once)).toBe(once);
      expect(parseDeck(once, files)).toEqual(parseDeck(source, files));
    }
    let next = setFields(read('why'), 'why', ['label=Orders come first']);
    expect(parseDeck(next).slides[0].title).toBe('Orders come first');
    next = renameId(next + 'order why why.diagram why.text1\n', 'why', 'persist');
    expect(next).toMatch(/^slide persist "Orders come first"$/m);
    expect(next).toMatch(/^order persist persist.diagram persist.text1$/m);
    expect(parseDeck(next).slides[0].blocks.map(b => b.id)).toEqual([
      'persist.diagram',
      'persist.text1',
    ]);
    next = removeIds(read('opts').replace('text "One queue"', 'text queue "One queue"'), ['queue']);
    expect(parseDeck(next).slides[0].blocks.map(b => b.id)).toEqual(['opts.text1']);
    expect(() => removeIds(read('why'), ['why'])).toThrow(/is a slide/);
  });

  it('edits only the slide that holds the target, and names a shared id by its slide', () => {
    // Break-it C6, C7, C8: two slides reuse api and e1; slide orders holds a node orders.
    const source = [
      'slide orders "Orders persist"',
      'text pts "Why" <<MD',
      '  - Orders write first',
      'MD',
      'node api "API gateway"',
      'node orders "Orders"',
      'edge e1 api -> orders "create"',
      'layout orders column',
      '',
      'slide retry "Retries read the stored order"',
      'text <<MD',
      '  - One queue',
      'MD',
      'node api "API gateway"',
      'node q "Retry queue"',
      'edge e1 api -> q "enqueue"',
      '',
    ].join('\n');
    const diagram = (src: string, slide: string) =>
      parseDeck(src)
        .slides.find(x => x.id === slide)!
        .blocks.flatMap(b => (b.kind === 'diagram' ? b.model.objects.map(o => o.id) : []));
    const edges = (src: string, slide: string) =>
      parseDeck(src)
        .slides.find(x => x.id === slide)!
        .blocks.flatMap(b => (b.kind === 'diagram' ? b.model.edges.map(e => e.id) : []));
    // rm a node on one slide takes its own edge, not the other slide's e1.
    const removed = removeIds(source, ['orders']);
    expect(edges(removed, 'orders')).toEqual([]);
    expect(edges(removed, 'retry')).toEqual(['e1']);
    // A bare id two slides share is refused; the slide's name picks one.
    expect(() => removeIds(source, ['e1'])).toThrow(
      /e1 is on slides orders, retry\. Name one: orders\.e1 or retry\.e1/,
    );
    expect(() => renameId(source, 'api', 'gateway')).toThrow(/Name one/);
    const moved = renameId(source, 'retry.api', 'gateway');
    expect(diagram(moved, 'retry')).toContain('gateway');
    expect(diagram(moved, 'orders')).toContain('api');
    // A node that shares its slide's id renames alone; slide.orders names the slide.
    const node = renameId(source, 'orders', 'ord');
    expect(node).toMatch(/^slide orders "/m);
    expect(node).toMatch(/^layout orders column$/m);
    expect(diagram(node, 'orders')).toEqual(['api', 'ord']);
    expect(renameId(source, 'slide.orders', 'persist')).toMatch(
      /^slide persist "[^]*^layout persist column$/m,
    );
    // The id a slide gives a text block works in set, mv and rm.
    const set = setFields(source, 'retry.text1', ['label=One queue']);
    expect(parseDeck(set).slides[1].blocks[0]).toMatchObject({
      id: 'retry.text1',
      heading: 'One queue',
    });
    expect(parseDeck(renameId(source, 'retry.text1', 'queue')).slides[1].blocks[0].id).toBe(
      'queue',
    );
    expect(parseDeck(removeIds(source, ['retry.text1'])).slides[1].blocks.map(b => b.kind)).toEqual(
      ['diagram'],
    );
  });

  it('bounds the fit search by count: a dense diagram routes a few drawings, not sixty', async () => {
    // Break-it C11: 12 boxes and 30 lines took 12 s, as every rung routed ten drawings.
    const nodes = Array.from({ length: 12 }, (_, i) => `node n${i} "Service ${i}"`),
      edges = Array.from(
        { length: 30 },
        (_, i) => `edge e${i} n${i % 12} -> n${(i * 5 + 1) % 12} "call"`,
      ),
      deck = parseDeck(
        ['page 1:1', 'slide s "Dense"', 'text <<MD', '  - a point', 'MD', ...nodes, ...edges].join(
          '\n',
        ),
      ),
      layout = await layoutSlide(deck, deck.slides[0]);
    expect(layout.work.compiles).toBeLessThanOrEqual(MAX_COMPILES);
    expect(layout.work.routed).toBeLessThanOrEqual(MAX_ROUTED);
    expect(layout.work.routed).toBeGreaterThan(0);
  });

  it('reports overflow for a title slide whose title is taller than the page', async () => {
    // Break-it C15: the title arrangement never reported overflow, and a long title started
    // above the page.
    const words = 'orders persist before payment so a failed charge never loses the cart '.repeat(
        3,
      ),
      deck = parseDeck(`page 320x320\ntheme blueprint\nslide c "${words}"`),
      layout = await layoutSlide(deck, deck.slides[0]);
    expect(layout.diagnostics.filter(d => d.code === 'overflow').map(d => d.ids)).toEqual([['c']]);
    expect(layout.title!.y).toBeGreaterThanOrEqual(layout.frame.y);
  });

  // A note on any diagram and a slide's text read links through one filter (`safeHref`).
  it('draws a javascript: link as plain text in a note and in slide text, and check warns', async () => {
    const bad = '[run](javascript:alert(1)) and [docs](https://example.com)';
    const scene = await compile(`node a "A"\nnote "${bad}" near=a`),
      noteSvg = renderSvg(projectScene(scene));
    const deck = parseDeck(`slide x "X"\ntext <<MD\n  - ${bad}\nMD`),
      slide = slideSvg(await layoutSlide(deck, deck.slides[0]));
    for (const svg of [noteSvg, slide]) {
      expect(svg).not.toMatch(/javascript:/);
      expect(svg).toMatch(/href="https:\/\/example.com"/);
      expect(svg).toMatch(/>run[ )<]/);
    }
    expect(schemeNotes(scene.model).map(d => [d.code, d.line])).toEqual([['link-scheme', 2]]);
    expect(deck.slides[0].blocks[0]).toMatchObject({ unsafe: ['javascript:alert(1'] });
  });

  it('refuses a table row wider than its header, and draws a javascript: link in a cell as text', async () => {
    expect(() => parseDeck('slide x "X"\ntable <<T\n  a | b\n  1 | 2 | 3\nT')).toThrow(
      /header has fewer/,
    );
    const deck = parseDeck('slide x "X"\ntable <<T\n  a | b\n  [run](javascript:alert(1)) | 2\nT'),
      svg = slideSvg(await layoutSlide(deck, deck.slides[0]));
    expect(svg).not.toMatch(/javascript:/);
    expect(svg).toMatch(/>run[ )<]/);
  });

  it('does not read {#k} inside a fenced code sample as an anchor', () => {
    const deck = parseDeck(
      'slide x "X"\ntext <<MD\n  Intro {#a}\n  ```\n  one {#k}\n  two {#k}\n  ```\nMD',
    );
    const b = deck.slides[0].blocks[0];
    expect(b.kind === 'text' && b.items.map(i => i.anchor).filter(Boolean)).toEqual(['a']);
  });

  it('refuses a text body past its limit instead of laying it out', () => {
    const body = Array.from({ length: 200 }, (_, i) => `  - point ${i}`).join('\n');
    expect(() => parseDeck(`slide x "X"\ntext <<MD\n${body}\nMD`)).toThrow(/Limit: 120 lines/);
  });
});

describe('prose wrapping', () => {
  // Widths from the metric table at 20 px: `aaaa` is 4 × 562 / 1000 × 20 = 44.96 in Inter 400
  // and 46.48 in Inter 700; a space is 5.62 (4.74 in bold). Two words and a space take 95.54.
  const lines = (body: string[], width: number) =>
    layoutProse(readProse(body), width, { size: 20, heading: 22, tight: false }).lines.length;

  it('breaks a paragraph by the measured words at three widths', () => {
    const para = ['aaaa aaaa aaaa aaaa aaaa aaaa'];
    expect(lines(para, 1000)).toBe(1);
    expect(lines(para, 150)).toBe(2);
    expect(lines(para, 100)).toBe(3);
  });

  it('measures bold in its own face and hangs a bullet', () => {
    // 46.48 + 4.74 (the space after a bold word, in bold) + 44.96 = 96.18.
    expect(lines(['**aaaa** aaaa'], 96)).toBe(2);
    expect(lines(['**aaaa** aaaa'], 97)).toBe(1);
    // A bullet hangs by max(21, 11.26 + 9) = 21: 116 leaves 95 (one word a line), 121 leaves 100.
    expect(lines(['- aaaa aaaa aaaa'], 116)).toBe(3);
    expect(lines(['- aaaa aaaa aaaa'], 121)).toBe(2);
  });

  it('measures a line as the text draws: each run in its own face, its spaces included', () => {
    // A mono space is 0.6 em, an Inter space 0.28: a heading measured with Inter spaces drew
    // up to 121 px past its line (break-it C2).
    const heading = layoutProse(
      [
        {
          kind: 'heading',
          level: 0,
          spans: [{ text: 'stored order instead of the request that started them' }],
          line: 0,
        },
      ],
      700,
      { size: 20, heading: 56, tight: true, headingFace: 'mono-500' },
    );
    expect(heading.lines.length).toBeGreaterThan(1);
    for (const line of heading.lines)
      for (const r of line.runs) {
        expect(r.w).toBeCloseTo(measureText(r.text, r), 3);
        expect(r.x + r.w).toBeLessThanOrEqual(700);
      }
  });

  it('draws code a little smaller than body, never under the floor', () => {
    // Break-it C5: at body 22, code drew at 19.36 px, under the 20 px floor.
    const sizes = (size: number) =>
      layoutProse(readProse(['  - ship `release` now']), 1000, {
        size,
        heading: size,
        tight: false,
        floor: 20,
      })
        .lines.flatMap(l => l.runs)
        .filter(r => r.mark === 'code')
        .map(r => r.size);
    expect(sizes(22)).toEqual([20]);
    expect(sizes(20)).toEqual([20]);
    expect(sizes(40)).toEqual([40 * 0.88]);
  });

  it('stops indenting past three levels, so a deep list keeps to its column', () => {
    // Break-it C14: ten levels ran past a 320 px column into the diagram.
    const body = Array.from({ length: 10 }, (_, i) => `${'  '.repeat(i + 1)}- level ${i}`),
      layout = layoutProse(readProse(body), 320, { size: 20, heading: 22, tight: false });
    const lefts = layout.lines.map(l => l.runs[0].x);
    expect(lefts.slice(3)).toEqual(lefts.slice(3).map(() => lefts[3]));
    expect(layout.w).toBeLessThanOrEqual(320);
  });

  it('draws an unclosed mark literally and a code span as one chip', () => {
    expect(readSpans('a **b and c')).toEqual([{ text: 'a **b and c' }]);
    expect(readSpans('2 * 3 and *x')).toEqual([{ text: '2 * 3 and *x' }]);
    expect(readSpans('**b** *i*').map(s => [s.text, !!s.bold, !!s.italic])).toEqual([
      ['b', true, false],
      [' ', false, false],
      ['i', false, true],
    ]);
    const code = (width: number) =>
      layoutProse(readProse(['run `git push --force-with-lease` now']), width, {
        size: 20,
        heading: 22,
        tight: false,
      }).lines.map(l => l.runs.filter(r => r.mark === 'code').map(r => r.text));
    expect(code(1000)).toEqual([['git push --force-with-lease']]);
    // Narrower than the chip: it splits at its spaces, never inside a word.
    expect(code(200).flat().join(' ')).toBe('git push --force-with-lease');
    expect(code(200).flat().length).toBeGreaterThan(1);
  });

  it('reads anchors, references and nesting', () => {
    const items = readProse([
      '  ## Why now',
      '  - [Orders](@orders) write first {#first}',
      '    - at most **3** tries',
      '  1. numbered',
      '',
      '  A paragraph with *italic*, `code` and a [link](https://example.com).',
    ]);
    expect(items.map(i => [i.kind, i.level])).toEqual([
      ['heading', 0],
      ['bullet', 0],
      ['bullet', 1],
      ['number', 0],
      ['para', 0],
    ]);
    expect(items[1]).toMatchObject({
      anchor: 'first',
      spans: [{ text: 'Orders', ref: 'orders' }, { text: ' write first' }],
    });
    expect(items[4].spans.filter(s => s.italic || s.code || s.href).map(s => s.text)).toEqual([
      'italic',
      'code',
      'link',
    ]);
  });
});

describe('a deck', () => {
  const source = read('deck'),
    images = imagesOf('deck');

  it('sets body text at one size on every slide, and continues the long slide in parts that fit', async () => {
    const laid = await layoutDeck(parseDeck(source, files, images)),
      bodies = new Set(laid.slides.filter(l => l.arrangement !== 'title').map(l => l.type.body));
    // Design, "Fit": body text is one size on every slide, the median slide's, 30 to 40 px.
    expect([...bodies]).toEqual([STEPS[laid.body]]);
    expect(STEPS[laid.body]).toBeGreaterThanOrEqual(30);
    expect(STEPS[laid.body]).toBeLessThanOrEqual(40);
    // The dense slide fits alone only under the deck's body: it continues, and the deck keeps
    // its size.
    const deck = parseDeck(source, files, images),
      alone = await layoutSlide(
        deck,
        deck.slides.find(x => x.id === 'runbook')!,
      );
    expect(alone.type.body).toBeLessThan(STEPS[laid.body]);
    const runbook = laid.slides.filter(l => l.slide.id === 'runbook');
    expect(runbook.length).toBeGreaterThan(1);
    expect(runbook.map(l => l.name)).toEqual(
      runbook.map((_, i) => (i ? `runbook~${i + 1}` : 'runbook')),
    );
    expect(runbook.slice(1).map(l => l.slide.title)).toEqual(
      runbook.slice(1).map(() => 'The on-call runbook for a stuck retry (continued)'),
    );
    // Every part fits: no overflow, and each block lies inside the frame.
    expect(laid.diagnostics.filter(d => d.level !== 'info')).toEqual([]);
    for (const l of runbook)
      for (const b of l.blocks) expect(inside(b, l.frame), l.name).toBe(true);
    // The parts hold the six points between them, each once and in order.
    const markers = runbook.flatMap(l =>
      l.blocks.flatMap(b =>
        b.kind === 'text' ? b.body.lines.flatMap(x => x.marker?.text ?? []) : [],
      ),
    );
    expect(markers.filter(m => /^\d/.test(m))).toEqual(['1.', '2.', '3.', '4.', '5.', '6.']);
  });

  it('moves nothing between build steps: each step draws a subset of the slide in place', async () => {
    const laid = await layoutDeck(parseDeck(source, files, images)),
      texts = (svg: string) =>
        // A line of text by place and words; a step may fade its paint, never move it.
        new Set(
          [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*>([^<]*)</g)].map(
            m => `${m[1]},${m[2]}:${m[3]}`,
          ),
        ),
      nested = (svg: string) =>
        [...svg.matchAll(/<svg x="[^"]+" y="[^"]+" width="[^"]+" height="[^"]+"/g)].map(m => m[0]);
    const built = laid.slides.filter(l => l.steps.length);
    // Design tasks 2 and 7 in full: a step per bullet; states and by=block make steps too.
    expect(Object.fromEntries(built.map(l => [l.name, l.steps.length]))).toEqual({
      why: 3,
      slow: 2,
      dupes: 2,
      refunds: 2,
    });
    const fades = (svg: string) => svg.match(/ opacity="0\.\d+"/g)?.length ?? 0;
    const faded: string[] = [];
    for (const l of built) {
      const whole = slideSvg(l),
        all = texts(whole);
      for (const [k] of l.steps.entries()) {
        const step = slideSvg(l, '', k);
        // A step that focuses some of the diagram fades the rest of it.
        if (fades(step) > fades(whole)) faded.push(`${l.name}@${k + 1}`);
        // The diagram sits in the same box, and every line of text drawn is where it is on the
        // whole slide: a step only leaves things out.
        expect(nested(step), `${l.name}@${k + 1}`).toEqual(
          nested(whole).slice(0, nested(step).length),
        );
        for (const t of texts(step)) expect(all.has(t), `${l.name}@${k + 1}: ${t}`).toBe(true);
      }
    }
    // refunds@1 focuses the whole diagram (`build by=block`), so it fades nothing.
    expect(faded).toEqual(['why@1', 'why@2', 'why@3', 'slow@1', 'slow@2', 'dupes@1', 'dupes@2']);
  });

  it('reports ref-missing, many-points, long-point and title-wraps on a bad slide, none on deck.draft', async () => {
    const bad = [
      'slide bad "A title that goes on and on about every single thing the team changed in the checkout this year, one by one, from the order form to the receipt email and the nightly report"',
      'text points <<MD',
      '  - [Orders](@orderz) write first',
      ...['two', 'three', 'four', 'five', 'six'].map(w => `  - point ${w}`),
      '  - a seventh point that keeps going with many more words than any slide should ever hold on one line, and then still more words after that so that it wraps to a third line',
      'MD',
      'node orders "Orders"',
    ].join('\n');
    const codes = async (src: string) =>
      new Set((await layoutDeck(parseDeck(src, files))).diagnostics.map(d => d.code));
    const found = await codes(bad);
    for (const code of ['ref-missing', 'many-points', 'long-point', 'title-wraps'])
      expect(found, code).toContain(code);
    const clean = await codes(source);
    for (const code of ['ref-missing', 'many-points', 'long-point', 'title-wraps', 'overflow'])
      expect(clean, code).not.toContain(code);
  });

  it('draws an edge or a state from a {#id} line only on the part that holds that line (break-it C10)', async () => {
    const steps = Array.from({ length: 7 }, (_, i) =>
      [
        `  ${i + 1}. Step R0${i + 1} does a long thing that takes room on the slide, and more words here${i ? '' : ' {#first}'}`,
        ...[0, 1, 2, 3].map(k => `     - Sub detail line ${k} under step ${i + 1} with words`),
      ].join('\n'),
    );
    const src = [
      'slide rb "Runbook"',
      'text steps <<MD',
      ...steps,
      'MD',
      'node support "Support tool"',
      'edge a1 steps.first -> support',
      'state s1 "First" steps.first',
    ].join('\n');
    const parts = (await layoutDeck(parseDeck(src))).slides;
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map(l => l.links.map(x => x.id))).toEqual(parts.map((_, i) => (i ? [] : ['a1'])));
    // A later part has no line in focus: the state names a line it does not hold.
    for (const l of parts.slice(1))
      expect(
        [...(l.steps[0].textFocus?.values() ?? [])].every(s => s.size === 0),
        l.name,
      ).toBe(true);
  });

  it('warns footer-long and ends a footer wider than the content in an ellipsis (break-it C11)', async () => {
    const title =
      'Checkout rewrite: orders persist before payment, and the retry queue replaces both nightly cron jobs';
    const src = (page: string) =>
      `deck "${title}"\npage ${page} footer="{title} · Platform team review · December 2026 · slide {n} of {total}"\n${/^a\d/.test(page) ? 'panel' : 'slide'} a "One"\ntext <<MD\n  - Hello world\nMD`;
    // Screen slides, a document page and a poster: each footer is measured as drawn.
    for (const page of ['9:16', '1:1', '4:3', 'a5 document', 'a5 landscape']) {
      const laid = await layoutDeck(parseDeck(src(page))),
        l = laid.slides[0];
      expect(
        laid.diagnostics.map(d => d.code),
        page,
      ).toContain('footer-long');
      expect(l.footer!.text.endsWith('…'), page).toBe(true);
      expect(
        measureText(l.footer!.text, { face: 'sans-400', size: l.footer!.size }),
        page,
      ).toBeLessThanOrEqual(l.frame.w);
    }
    const wide = await layoutDeck(parseDeck(src('16:9')));
    expect(wide.diagnostics.map(d => d.code)).not.toContain('footer-long');
    expect(wide.slides[0].footer!.text).toContain('slide 1 of 1');
  });

  it('refuses two lines with the same {#anchor} in one text, naming both lines (break-it C13)', () => {
    expect(() =>
      parseDeck('slide a "Refs"\ntext t <<MD\n  - First {#k}\n  - Second {#k}\nMD\nnode api "API"'),
    ).toThrow(/Duplicate anchor \{#k\} in text t: lines 3 and 4/);
  });

  it('makes a continued slide an error under config fit=strict', async () => {
    const laid = await layoutDeck(parseDeck(`config fit=strict\n${source}`, files));
    expect(laid.slides.some(l => l.name.includes('~'))).toBe(false);
    expect(
      laid.diagnostics.filter(d => d.level === 'error').map(d => [d.code, d.ids]),
    ).toContainEqual(['overflow', ['runbook']]);
  });

  it('prints a PDF page per slide, per build step or as notes pages, and refuses more than 1000 pages', async () => {
    const laid = await layoutDeck(parseDeck(source, files, images)),
      input = { name: 'deck.draft', source, files };
    // By default the PDF opens on the first slide: no contents page, and each slide once, whole.
    const plain = await PDFDocument.load((await buildPdf([input])).bytes);
    expect(plain.getPageCount()).toBe(laid.slides.length);
    expect(plain.getPage(0).getSize()).toEqual({ width: 1440, height: 810 });
    expect((await buildPdf([input], { builds: true })).pages).toBe(
      laid.slides.reduce((n, l) => n + Math.max(1, l.steps.length), 0),
    );
    expect((await buildPdf([input], { contents: true })).pages).toBe(laid.slides.length + 1);
    // Notes pages: portrait Letter, one per slide, the say lines below the slide.
    const noted = await PDFDocument.load((await buildPdf([input], { notes: true })).bytes);
    expect(noted.getPageCount()).toBe(laid.slides.length);
    expect(noted.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    const big = Array.from(
      { length: 200 },
      (_, i) => `slide s${i} "Slide ${i}"\ntext <<MD\n${'  - a point\n'.repeat(6)}MD\nbuild`,
    ).join('\n');
    expect((await buildPdf([{ name: 'big.draft', source: big }])).pages).toBe(200);
    await expect(buildPdf([{ name: 'big.draft', source: big }], { builds: true })).rejects.toThrow(
      /Limit: 1000 pages/,
    );
  }, 20_000);

  it('writes a PowerPoint file: text boxes, a picture per diagram, and say lines as notes', async () => {
    const laid = await layoutDeck(parseDeck(source, files, images)),
      { bytes, slides } = await buildPptx({ name: 'deck.draft', source, files, images });
    // The zip's parts by name, read back from their local headers.
    const parts = new Map<string, string>(),
      buf = Buffer.from(bytes);
    for (let at = 0; buf.readUInt32LE(at) === 0x04034b50;) {
      const size = buf.readUInt32LE(at + 18),
        len = buf.readUInt16LE(at + 26),
        name = buf.toString('utf8', at + 30, at + 30 + len),
        data = buf.subarray(at + 30 + len, at + 30 + len + size);
      parts.set(name, zlib.inflateRawSync(data).toString('utf8'));
      at += 30 + len + size;
    }
    expect([...parts.keys()][0]).toBe('[Content_Types].xml');
    expect(slides).toBe(laid.slides.length);
    const why = laid.slides.findIndex(l => l.name === 'why') + 1,
      slide = parts.get(`ppt/slides/slide${why}.xml`)!;
    // The title and each point are text the reader can edit; the diagram is one picture.
    expect(slide).toContain('<a:t>A failed charge no longer loses the cart</a:t>');
    expect(slide).toContain('<a:t>Orders</a:t>');
    expect(slide.match(/name="Diagram"/g)).toHaveLength(1);
    // The page's own marks are only a footer here, so their picture is not as large as the slide.
    const marks = /name="Slide marks".*?<a:ext cx="(\d+)" cy="(\d+)"/.exec(slide)!;
    expect(Number(marks[2])).toBeLessThan(6858000 / 4);
    expect(parts.get(`ppt/notesSlides/notesSlide${why}.xml`)).toContain(
      'Walk the three boxes left to right.',
    );
    await expect(
      buildPptx({ name: 'handout.draft', source: read('handout'), files }),
    ).rejects.toThrow(/poster or document/);
  }, 20_000);
});

// Milestone 3: views of a model. Expected values come from design.md task 6 and "Views of a model".
describe('views of a model', () => {
  const tour = read('tour'),
    diagramOf = (l: { blocks: Array<{ kind: string }> }) =>
      l.blocks.find(b => b.kind === 'diagram') as Extract<
        Awaited<ReturnType<typeof layoutSlide>>['blocks'][number],
        { kind: 'diagram' }
      >,
    /** Each object's rectangle on the page. */
    rects = (l: Awaited<ReturnType<typeof layoutSlide>>) => {
      const p = diagramOf(l);
      return new Map(
        p.scene.objects.map(o => [
          o.id,
          { x: p.x + o.x - p.drawn.x, y: p.y + o.y - p.drawn.y, w: o.w, h: o.h, o },
        ]),
      );
    },
    nodes = (l: Awaited<ReturnType<typeof layoutSlide>>) =>
      diagramOf(l)
        .scene.objects.filter(o => o.type === 'node')
        .map(o => o.id)
        .sort();

  it('keeps every box slides plat and write share at the same page coordinates (like=)', async () => {
    const laid = await layoutDeck(parseDeck(tour)),
      [plat, write] = ['plat', 'write'].map(id => laid.slides.find(l => l.name === id)!),
      a = rects(plat),
      b = rects(write),
      shared = [...a.keys()].filter(id => b.has(id) && a.get(id)!.o.parent === b.get(id)!.o.parent);
    expect(shared.sort()).toEqual(['api', 'orders', 'payments', 'platform']);
    for (const id of shared) {
      expect(b.get(id)!.x, id).toBeCloseTo(a.get(id)!.x, 0);
      expect(b.get(id)!.y, id).toBeCloseTo(a.get(id)!.y, 0);
    }
    // Neither diagram leaves its frame to get there.
    for (const l of [plat, write]) expect(inside(diagramOf(l), l.frame), l.name).toBe(true);
  });

  // Milestone 1's bar: content covers at least half the space under the title. Before diagram
  // labels grew past 32 px on a slide of its own, tour's all, plat and write covered 51%, 46%
  // and 31%, and cluster's ops 49%.
  it.each(['tour', 'cluster'])('fills at least half of every %s slide', async name => {
    const laid = await layoutDeck(parseDeck(read(name)));
    for (const l of laid.slides) expect(coverage(l), l.name).toBeGreaterThanOrEqual(0.5);
  });

  it('moves nothing with focus=: the rectangles are the same with and without it', async () => {
    const plain = tour.replace(' focus=api,orders,db', '');
    expect(plain).not.toBe(tour);
    const [a, b] = await Promise.all(
      [tour, plain].map(async s =>
        rects((await layoutDeck(parseDeck(s))).slides.find(l => l.name === 'write')!),
      ),
    );
    for (const [id, r] of a) expect({ ...b.get(id)!, o: 0 }, id).toEqual({ ...r, o: 0 });
    // The faded boxes draw faded; nothing else changes.
    const svg = slideSvg((await layoutDeck(parseDeck(tour))).slides.find(l => l.name === 'write')!);
    expect(svg).toMatch(/opacity="0\.45"/);
  });

  it('draws a collapsed group as one box with its member count, and its members not at all', async () => {
    const all = (await layoutDeck(parseDeck(tour))).slides.find(l => l.name === 'all')!,
      scene = diagramOf(all).scene;
    expect(nodes(all)).toEqual(['data', 'mobile', 'platform', 'web']);
    expect(scene.byId.get('platform')!.count).toBe(3);
    expect(scene.byId.get('data')!.count).toBe(2);
    // web -> api and mobile -> api end on the platform box; orders -> db is one platform -> data.
    expect(scene.edges.map(e => `${e.source}->${e.target}`).sort()).toEqual([
      'mobile->platform',
      'platform->data',
      'web->platform',
    ]);
  });

  it('keeps a stub line faded on a build step whose state focuses it (#979)', async () => {
    const deck = parseDeck(
        [
          'deck "X6"',
          'page 16:9',
          'node a "Alpha"',
          'node b "Beta"',
          'node c "Gamma"',
          'edge e1 a -> b',
          'edge failure b -> c "fails" color=rose',
          '',
          'slide normal "A context stub"',
          'show a b context=1',
          'state path "Trace the failure" failure',
        ].join('\n'),
      ),
      l = (await layoutDeck(deck)).slides[0],
      line = (svg: string) => svg.match(/<g data-id="failure"[^>]*>\s*(?:<path[^>]*>\s*)+/)![0];
    const ink = (svg: string) => line(svg).match(/class="edge-stroke"[^>]* stroke="([^"]+)"/)![1];
    for (const svg of [slideSvg(l), slideSvg(l, '', 0)])
      expect(line(svg)).toContain('<g data-id="failure" opacity="0.45">');
    // The step keeps the fade's quiet ink too: the line does not turn rose.
    expect(ink(slideSvg(l, '', 0))).toBe(ink(slideSvg(l)));
  });

  it('adds exactly the objects one edge away as stubs with context=1', async () => {
    const deck = parseDeck(tour),
      plat = deck.slides.find(x => x.id === 'plat')!;
    expect([...plat.view!.stubs].sort()).toEqual(['db', 'mobile', 'web']);
    const l = (await layoutDeck(deck)).slides.find(x => x.name === 'plat')!;
    expect(nodes(l)).toEqual(['api', 'db', 'mobile', 'orders', 'payments', 'web']);
    // A stub never counts as shown: drop the slides that show clients and data, and both warn.
    const only = parseDeck(
        tour.replace(/\nslide all[^]*?(?=\nslide plat)/, '').replace(/\nslide write[^]*$/, ''),
      ),
      unshown = (await layoutDeck(only)).diagnostics.filter(d => d.code === 'unshown');
    expect(unshown.map(d => d.ids[0]).sort()).toEqual([
      'clients',
      'data',
      'db',
      'lake',
      'mobile',
      'web',
    ]);
  });

  it('keeps every edge when the printed split is pasted, and warns edge-unshown for a cut edge (break-it C27)', async () => {
    // Not a chain: each step also skips one ahead, so runs that share an end box cut edges.
    const model = Array.from({ length: 24 }, (_, i) => `node n${i} "Check the step number ${i}"`)
      .concat(Array.from({ length: 23 }, (_, i) => `edge e${i} n${i} -> n${i + 1}`))
      .concat(Array.from({ length: 22 }, (_, i) => `edge s${i} n${i} -> n${i + 2}`))
      .join('\n');
    const whole = await layoutDeck(parseDeck(`${model}\nslide all "All"\nshow all\n`)),
      cut = whole.diagnostics.find(d => d.code === 'crowded-view')!.message,
      lines = [...cut.matchAll(/`(show [^`]+)`/g)].map(m => m[1]);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const l of lines) expect(l).toMatch(/ context=1$/);
    const deckOf = (ls: string[]) =>
      `${model}\n${ls.map((l, i) => `slide p${i} "Part ${i}"\n${l}`).join('\n')}\n`;
    // Pasted as printed: every edge is drawn on some slide, as a line or a stub.
    const pasted = await layoutDeck(parseDeck(deckOf(lines)));
    const drawn = new Set(pasted.slides.flatMap(l => [...(l.slide.view?.edges ?? [])]));
    expect(drawn.size).toBe(45);
    expect(pasted.diagnostics.map(d => d.code)).not.toContain('edge-unshown');
    // Without context=1 the skip edges between runs are drawn nowhere, and check says so once.
    const bare = await layoutDeck(parseDeck(deckOf(lines.map(l => l.replace(' context=1', ''))))),
      notes = bare.diagnostics.filter(d => d.code === 'edge-unshown');
    expect(notes).toHaveLength(1);
    expect(notes[0].message).toMatch(/^\d+ edges of the model join boxes the deck shows/);
    expect(notes[0].ids.length).toBe(
      45 - new Set(bare.slides.flatMap(l => [...l.slide.view!.edges])).size,
    );
  });

  it('prints only a crowded-view fix whose slides fit when pasted (#1025)', async () => {
    // Three groups the chain runs through in turn: each group alone is still too big for a slide.
    const model = ['group g0 "Group 0"', 'group g1 "Group 1"', 'group g2 "Group 2"']
      .concat(Array.from({ length: 20 }, (_, i) => `node n${i} "Service ${i}" in=g${i % 3}`))
      .concat(Array.from({ length: 19 }, (_, i) => `edge e${i} n${i} -> n${i + 1}`))
      .join('\n');
    const whole = await layoutDeck(parseDeck(`${model}\nslide s1 "Three groups"\nshow g0 g1 g2\n`)),
      cut = whole.diagnostics.find(d => d.code === 'crowded-view')!.message,
      lines = [...cut.matchAll(/`(show [^`]+)`/g)].map(m => m[1]);
    const paste = async (ls: string[]) =>
      (
        await layoutDeck(
          parseDeck(`${model}\n${ls.map((l, i) => `slide p${i} "Part ${i}"\n${l}`).join('\n')}\n`),
        )
      ).diagnostics.filter(d => d.code === 'crowded-view');
    // The group fixes do not fit (`show g0 g2` is still crowded), so check does not print them.
    expect((await paste(['show g0 g2', 'show g1'])).length).toBeGreaterThan(0);
    expect(cut).not.toMatch(/collapse=|show g0 g2 and g1/);
    // It prints a split, and each part of it, pasted as its own slide, fits.
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(await paste(lines)).toEqual([]);
    // A fix checked on a part that does not show a collapsed group is not an error in the deck.
    const folded = await layoutDeck(
      parseDeck(`${model}\nslide s1 "Folded"\nshow g0 g1 g2 collapse=g0\n`),
    );
    expect(folded.diagnostics.map(d => d.code)).toContain('crowded-view');
  }, 20_000);

  it('takes DRAFTABLY_LABEL_FLOOR only as an integer from 16 to 24 (break-it C29)', () => {
    expect(['16', '18', '24'].map(readLabelFloor)).toEqual([16, 18, 24]);
    for (const v of ['8', '1', '-5', '0.1', '17.5', '25', 'abc', '', undefined])
      expect(readLabelFloor(v), String(v)).toBe(0);
  });

  it('takes no larger label that breaks a word the least label keeps whole (break-it C28)', async () => {
    const src = (word: string) =>
      `deck "Seq"\nslide s1 "Part"\nnode user "User"\nnode app "Web app"\nedge m1 user -> app "sign in"\nedge m3 app -> user "${word}" kind=async\nlayout s1.diagram sequence`;
    // The pieces a message label is drawn in: one <text>, or its <tspan> lines.
    const pieces = (svg: string, word: string) =>
      [...svg.matchAll(/<text[^>]*>([^]*?)<\/text>/g)]
        .map(m =>
          m[1].includes('<tspan') ? [...m[1].matchAll(/>([^<]+)</g)].map(x => x[1]) : [m[1]],
        )
        .find(p => p.join('') === word)!;
    // "welcome" is whole at the least label, so it is whole at the label the slide takes. The
    // least label breaks "acknowledgement" once; a larger one may not break it more.
    for (const [word, most] of [
      ['welcome', 1],
      ['acknowledgement', 2],
    ] as const) {
      const l = (await layoutDeck(parseDeck(src(word)))).slides[0];
      expect(pieces(slideSvg(l), word).length, word).toBeLessThanOrEqual(most);
    }
  });

  it('warns unshown, crowded-view and an unknown id on bad decks, and none of them on tour.draft', async () => {
    const tourNotes = (await layoutDeck(parseDeck(tour))).diagnostics;
    expect(tourNotes.filter(d => ['unshown', 'crowded-view'].includes(d.code))).toEqual([]);
    expect(tourNotes.filter(d => d.level !== 'info')).toEqual([]);
    // A model node no slide shows.
    const orphan = await layoutDeck(
      parseDeck(tour.replace('group data', 'node orphan "Orphan"\ngroup data')),
    );
    expect(orphan.diagnostics.filter(d => d.code === 'unshown').map(d => d.ids)).toEqual([
      ['orphan'],
    ]);
    // The whole cluster on one slide: the warning names the boxes, the size and a fix.
    const cluster = fs
      .readFileSync('examples/kubernetes-cluster.draft', 'utf8')
      .replace(/^diagram .*$/m, '');
    const crowded = await layoutDeck(parseDeck(`${cluster}\nslide all "Everything"\nshow all\n`));
    const note = crowded.diagnostics.find(d => d.code === 'crowded-view')!;
    expect(note.message).toMatch(
      /show draws 13 boxes; at slide type \(\d+ px labels\) they need \d+×\d+/,
    );
    expect(note.message).toMatch(/collapse=/);
    // A chain with no group to collapse is cut in rank order, each part starting on the box the
    // one before it ended on.
    const chain = Array.from({ length: 24 }, (_, i) => `node n${i} "Check the step number ${i}"`)
      .concat(Array.from({ length: 23 }, (_, i) => `edge e${i} n${i} -> n${i + 1}`))
      .join('\n');
    const long = await layoutDeck(parseDeck(`${chain}\nslide all "All"\nshow all\n`)),
      cut = long.diagnostics.find(d => d.code === 'crowded-view')!.message,
      parts = [...cut.matchAll(/`show ([^`]+)`/g)].map(m => m[1].split(' '));
    expect(cut).toMatch(new RegExp(`show it on ${parts.length} slides: \`show n0 `));
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < parts.length; i++) expect(parts[i][0]).toBe(parts[i - 1].at(-1));
    expect(new Set(parts.flat())).toEqual(new Set(Array.from({ length: 24 }, (_, i) => `n${i}`)));
    // Each part, shown as its own slide, fits.
    const split = await layoutDeck(
      parseDeck(
        `${chain}\n${parts.map((p, i) => `slide s${i} "Part ${i}"\nshow ${p.join(' ')}`).join('\n')}\n`,
      ),
    );
    expect(split.diagnostics.filter(d => d.code === 'crowded-view')).toEqual([]);
    // A timeline draws whole.
    expect(() =>
      parseDeck(
        `layout root timeline\nnode a "A" at=2025-01-01\nnode b "B" at=2025-02-01\nslide one "One"\nshow a\n`,
      ),
    ).toThrow(/A timeline draws whole: use show all, or zoom/);
    // An unknown id names the nearest one.
    expect(() =>
      parseDeck(tour.replace('show platform context=1', 'show platfrom context=1')),
    ).toThrow(/Unknown id platfrom in show\. The nearest model id is platform\./);
    expect(() => parseDeck(tour.replace('like=plat', 'like=plt'))).toThrow(
      /plt.*nearest slide above this one is plat/,
    );
    expect(() => parseDeck(tour.replace('focus=api,orders,db', 'focus=api,order'))).toThrow(
      /order.*nearest model id is orders/,
    );
    expect(() =>
      parseDeck(tour.replace('collapse=platform,data', 'collapse=platform,dta')),
    ).toThrow(/dta.*nearest model id is data/);
  });

  it('ends a large model in a diagnostic within seconds', async () => {
    const lines = ['group big "Big"'];
    for (let i = 0; i < 499; i++) lines.push(`node n${i} "Node ${i}" in=big`);
    for (let i = 1; i < 499; i++) lines.push(`edge e${i} n${i - 1} -> n${i}`);
    const start = Date.now(),
      laid = await layoutDeck(parseDeck(`${lines.join('\n')}\nslide all "All"\nshow all\n`));
    expect(laid.diagnostics.map(d => d.code)).toContain('crowded-view');
    expect(Date.now() - start).toBeLessThan(5000);
    // Thousands of nodes stop at the parser's limit, as a diagram file does.
    const more = Array.from({ length: 3000 }, (_, i) => `node m${i} "M"`).join('\n');
    expect(() => parseDeck(`${more}\nslide all "All"\nshow all\n`)).toThrow(/Limit: 500 nodes/);
  });

  it('removes a model node from every show list, and renames it in every list', () => {
    const source = `node api "API"\nnode orders "Orders"\nnode db "DB"\nedge e1 api -> orders\nedge e2 orders -> db\n\nslide a "A"\nshow api orders focus=api\n\nslide b "B"\nshow api db orders\n`;
    const removed = removeIds(source, ['api']);
    expect(removed).not.toMatch(/\bapi\b/);
    expect(removed).toMatch(/^show orders$/m);
    expect(removed).toMatch(/^show db orders$/m);
    const renamed = renameId(source, 'orders', 'order_svc');
    expect(renamed).toMatch(/^show api order_svc focus=api$/m);
    expect(renamed).toMatch(/^edge e1 api -> order_svc$/m);
    expect(setFields(source, 'db', ['label=Postgres'])).toMatch(/^node db "Postgres"$/m);
    // An edit keeps the author's unquoted id lists.
    expect(removeIds(tour, ['lake'])).toMatch(
      /^show clients platform data collapse=platform,data$/m,
    );
  });
});

// Milestone 4: stats, quotes, tables and images. Expected values come from design.md tasks 3, 5
// and 9, and the brief's file rules.
describe('other blocks', () => {
  const laidOut = async (source: string, images = {}) => {
    const laid = await layoutDeck(parseDeck(source, files, images));
    return { laid, l: laid.slides[0] };
  };

  it('sets a run of stats side by side at equal widths inside the frame (task 3)', async () => {
    const { l } = await laidOut(read('proof')),
      stats = l.blocks.filter(b => b.kind === 'stat');
    expect(stats).toHaveLength(2);
    expect(stats[0].y).toBe(stats[1].y);
    expect(stats[0].w).toBeCloseTo(stats[1].w, 6);
    for (const b of l.blocks) expect(inside(b, l.frame), b.id).toBe(true);
    // The stats are the headline: their values are the largest type on the slide, and the
    // blocks fill the free area as on any other slide.
    for (const b of stats)
      if (b.kind === 'stat') expect(b.value.size).toBeGreaterThan(l.type.title);
    expect(coverage(l)).toBeGreaterThanOrEqual(0.5);
    const deck = await layoutDeck(parseDeck(read('deck'), files, imagesOf('deck')));
    expect(coverage(deck.slides.find(x => x.name === 'numbers')!)).toBeGreaterThanOrEqual(0.5);
  });

  it('warns image-format for a WebP, which PNG and PDF exports cannot draw', async () => {
    // A 1x1 lossless WebP: RIFF header, VP8L chunk.
    const webp = Uint8Array.from([
      0x52, 0x49, 0x46, 0x46, 0x1a, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, 0x0d,
      0, 0, 0, 0x2f, 0, 0, 0, 0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0,
    ]);
    const source = 'slide s "A slide"\nimage src="a.webp" alt="A dot"',
      deck = parseDeck(source, files, { 'a.webp': { bytes: webp } });
    const b = deck.slides[0].blocks[0];
    expect(b.kind === 'image' && b.img?.type).toBe('webp');
    expect((await layoutDeck(deck)).diagnostics.map(d => d.code)).toContain('image-format');
  });

  it('refuses a PNG cut short, in check as in every export (#1029)', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const problem = async (bytes: Uint8Array) =>
      (
        await layoutDeck(
          parseDeck('slide s "A slide"\nimage src="a.png" alt="A dot"', files, {
            'a.png': { bytes },
          }),
        )
      ).diagnostics
        .filter(d => d.level === 'error')
        .map(d => d.message);
    expect(await problem(png)).toEqual([]);
    // Cut in its image data, and cut before IEND: the header still reads 1×1.
    for (const cut of [png.subarray(0, 50), png.subarray(0, png.length - 12)])
      expect(await problem(cut)).toEqual([expect.stringMatching(/a\.png" is cut short/)]);
  });

  it('refuses a PDF whose images decode past the budget, from headers alone (break-it C6)', async () => {
    // 29 bytes that claim 7000×7000 (49 megapixels); byte 11, the background colour, tells
    // them apart.
    const gif = (k: number) => {
      const bytes = Uint8Array.from(
        Buffer.from(
          '474946383961581b581b0000002c00000000581b581b000202440100 3b'.replace(/ /g, ''),
          'hex',
        ),
      );
      bytes[11] = k;
      return bytes;
    };
    // A baseline JPEG header that claims 7000×7000; byte 19, a component's id, tells them apart.
    const jpeg = (k: number) => {
      const bytes = Uint8Array.from(
        Buffer.from(
          'ffd8ffc0001108 1b58 1b58 03 011100 021100 031100 ffd9'.replace(/ /g, ''),
          'hex',
        ),
      );
      bytes[13] = k + 1;
      return bytes;
    };
    const deckOf = (n: number, distinct: boolean, ext = 'gif', first = 0) => {
      const make = ext === 'gif' ? gif : jpeg,
        images = Object.fromEntries(
          Array.from({ length: n }, (_, i) => [
            `g${i}.${ext}`,
            { bytes: make(distinct ? first + i : 0) },
          ]),
        );
      const source = Array.from(
        { length: n },
        (_, i) => `slide s${i} "Image ${i}"\nimage src="g${i}.${ext}" alt="a"`,
      ).join('\n');
      return { name: 'gifs.draft', source, images };
    };
    const notes = async (d: { source: string; images: Record<string, { bytes: Uint8Array }> }) => {
      const deck = parseDeck(d.source, files, d.images);
      return budgetNotes(deck, (await layoutDeck(deck)).slides).map(n => `${n.level} ${n.message}`);
    };
    // Five distinct files: 245 megapixels, refused before any is decoded. `check` says so too.
    const started = performance.now();
    await expect(buildPdf([deckOf(5, true)])).rejects.toThrow(
      /past 200 megapixels, the budget of one export.*\[image-src\]/,
    );
    expect(performance.now() - started).toBeLessThan(5000);
    expect(await notes(deckOf(5, true))).toEqual([
      expect.stringMatching(/^error .*a PDF of this deck decodes past 200 megapixels/),
      expect.stringMatching(/^warning .*inspect --sheet decodes past/),
    ]);
    // Twelve slides of one file decode it once: 49 megapixels, inside the budget.
    expect((await buildPdf([deckOf(12, false)])).pages).toBe(12);
    // A PDF copies a JPEG's bytes and decodes none, and a slide's PNG decodes only its own
    // image: five distinct 49-megapixel JPEGs (break-it R1, a deck of phone photos) print, and
    // only the contact sheet, which decodes them all, is over.
    const photos = deckOf(5, true, 'jpg');
    expect((await buildPdf([photos])).pages).toBe(5);
    expect(await notes(photos)).toEqual([expect.stringMatching(/^warning .*inspect --sheet/)]);
    // One run of many decks is one export (#1027): two decks of three files each fit alone, and
    // together they pass the budget. The error names the deck that did.
    const [a, b] = [deckOf(3, true), { ...deckOf(3, true, 'gif', 3), name: 'more.draft' }];
    expect((await buildPdf([a])).pages).toBe(3);
    await expect(buildPdf([a, b])).rejects.toThrow(/^more\.draft: .*past 200 megapixels/);
    // A print page's PNG draws its panels' images: `check` counts them on the page, as the export
    // does (#1029). Three panels of two files each: 98 megapixels a panel, 294 on the page.
    const page = {
      source: [
        'page a1 columns=3',
        ...[0, 1, 2].flatMap(p => [
          `panel p${p} "Panel ${p}"`,
          `image src="g${2 * p}.gif" alt="a"`,
          `image src="g${2 * p + 1}.gif" alt="a"`,
        ]),
      ].join('\n'),
      images: deckOf(6, true).images,
    };
    expect(await notes(page)).toContainEqual(
      expect.stringMatching(/^error .*a PNG of slide \S+ decodes past 200 megapixels/),
    );
    // Six PDFs and a poster's layout: the default 5 s runs out on a loaded machine, and CI took
    // over 20 s.
  }, 60_000);

  it('never splits a quote: a continued slide draws it whole, once', async () => {
    const points = Array.from({ length: 16 }, (_, i) => `  - Point ${i + 1} with a few words`);
    const { laid } = await laidOut(
      [
        'slide long "A long slide"',
        'text <<MD',
        ...points,
        'MD',
        'quote q "I stopped getting paged at night, and so did the rest of the team." by="On-call engineer"',
      ].join('\n'),
    );
    expect(laid.slides.length).toBeGreaterThan(1);
    const quotes = laid.slides.flatMap(l => l.blocks.filter(b => b.kind === 'quote'));
    expect(quotes).toHaveLength(1);
    const part = laid.slides.find(l => l.blocks.includes(quotes[0]))!;
    expect(inside(quotes[0], part.frame)).toBe(true);
  });

  it('keeps the aspect with fit=contain and fills the slot with fit=cover', async () => {
    const images = imagesOf('deck'),
      img = readImage((images['img/failures.png'] as { bytes: Uint8Array }).bytes, 'x');
    if ('error' in img) throw Error(img.error);
    for (const fit of ['contain', 'cover']) {
      const { l } = await laidOut(
          `slide s "A chart"\nimage c src="img/failures.png" fit=${fit} alt="A chart"`,
          images,
        ),
        b = l.blocks.find(x => x.kind === 'image')!;
      if (b.kind !== 'image') throw Error('no image');
      expect(b.pic.w / b.pic.h, fit).toBeCloseTo(img.w / img.h, 2);
      if (fit === 'contain') expect(inside(b.pic, b.clip)).toBe(true);
      // Cover crops evenly: the picture covers its slot and overhangs both sides alike.
      else {
        expect(inside(b.clip, b.pic)).toBe(true);
        expect(b.clip.x - b.pic.x).toBeCloseTo(b.pic.x + b.pic.w - (b.clip.x + b.clip.w), 3);
        expect(b.clip.y - b.pic.y).toBeCloseTo(b.pic.y + b.pic.h - (b.clip.y + b.clip.h), 3);
      }
    }
  });

  it('holds a bleed title to the contrast target over the scrim (task 5)', async () => {
    const { laid, l } = await laidOut(read('floor'), imagesOf('floor'));
    expect(l.scrim).toBeDefined();
    // At its lightest, over white parts of the picture, the scrim still meets 4.5:1.
    expect(contrast(l.scrim!.ink, scrimBackdrop(l.scrim!))).toBeGreaterThanOrEqual(
      CONTRAST.darkInk,
    );
    expect(laid.diagnostics.map(d => d.code)).not.toContain('image-contrast');
    // The picture fills the page behind the title.
    const pic = l.blocks.find(b => b.kind === 'image')!;
    expect([pic.x, pic.y, pic.w, pic.h]).toEqual([0, 0, l.page.w, l.page.h]);
  });

  it('continues a long table with its header on every part, each row drawn once', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => `  | r${i} | Item ${i} | ${i * 10} |`);
    const { laid } = await laidOut(
      [
        'slide t "A long table"',
        'table <<T',
        '  | Id | Name | Count |',
        '  |--|--|--:|',
        ...rows,
        'T',
      ].join('\n'),
    );
    const parts = laid.slides.flatMap(l => l.blocks.filter(b => b.kind === 'table'));
    expect(parts.length).toBeGreaterThan(1);
    const text = (c: { lines: { runs: { text: string }[] }[] }) =>
      c.lines.flatMap(x => x.runs.map(r => r.text)).join('');
    const seen = parts.flatMap(p => {
      if (p.kind !== 'table') return [];
      expect(text(p.rows[0].cells[0])).toBe('Id');
      return p.rows.slice(1).map(r => text(r.cells[0]));
    });
    expect(seen).toEqual(rows.map((_, i) => `r${i}`));
    expect(laid.diagnostics.map(d => d.code)).not.toContain('overflow');
  });

  it('refuses ../, an absolute path, a URL, a link out of the folder and a scripted SVG', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draftably-img-')),
      outside = fs.mkdtempSync(path.join(os.tmpdir(), 'draftably-out-'));
    fs.writeFileSync(path.join(outside, 'a.png'), fs.readFileSync(`${dir}/img/failures.png`));
    fs.symlinkSync(path.join(outside, 'a.png'), path.join(root, 'link.png'));
    fs.writeFileSync(
      path.join(root, 'bad.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script></svg>',
    );
    fs.writeFileSync(
      path.join(root, 'click.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)"/>',
    );
    const srcs = [
        '../a.png',
        '/etc/hosts',
        'https://example.com/a.png',
        'link.png',
        'bad.svg',
        'click.svg',
      ],
      source = srcs.map((src, i) => `slide s${i} "S"\nimage src="${src}" alt="x"`).join('\n'),
      got = readImageFiles(source, path.join(root, 'deck.draft'), root),
      deck = parseDeck(source, files, got);
    for (const [i, src] of srcs.entries()) {
      const b = deck.slides[i].blocks[0];
      expect(b.kind === 'image' && b.problem?.level, src).toBe('error');
      expect(b.kind === 'image' && b.img, src).toBeFalsy();
    }
  });

  it('draws a placeholder for a missing image, names the path, and the slide still fits', async () => {
    const source =
        'slide s "A slide"\ntext <<MD\n  - One point\nMD\nimage src="img/none.png" alt="The floor plan"',
      images = readImageFiles(source, path.resolve(`${dir}/x.draft`), process.cwd()),
      { laid, l } = await laidOut(source, images),
      errors = laid.diagnostics.filter(d => d.level === 'error');
    expect(errors.map(d => d.code)).toEqual(['image-src']);
    expect(errors[0].message).toContain('img/none.png');
    expect(laid.diagnostics.map(d => d.code)).not.toContain('overflow');
    for (const b of l.blocks) expect(inside(b, l.frame), b.id).toBe(true);
    expect(slideSvg(l)).toContain('The floor plan');
  });

  it('renders the social card at exactly 1200x630 (task 9)', async () => {
    const { l } = await laidOut(read('card'), imagesOf('card')),
      out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'draftably-card-')), 'card.png');
    expect(await writePng(renderSlideSvg(l), out, 1, undefined, false)).toEqual({
      w: 1200,
      h: 630,
    });
  });
});

// Milestone 5: print pages. Expected values come from design.md "Print" and task 8.
describe('print pages', () => {
  const posterOf = async (source: string, images = {}) => {
    const laid = await layoutDeck(parseDeck(source, files, images)),
      page = laid.slides[0];
    return { laid, page, panels: page.panels! };
  };
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

  // A compare diagram in a panel draws as the editor shows it, one merged drawing, unless the panel
  // holds Before and After side by side at the merged drawing's label size (TASK-0164, option A).
  describe('a compare diagram in a panel', () => {
    const compared = (head: string, compare = 'compare "Before" "After"') => `deck "Refunds"
page a1 landscape columns=2

panel why "Why we split refunds out"
text <<MD
  - Refunds blocked checkout deploys
MD

${head}
${compare}
group platform "Commerce platform"
node api "API gateway" in=platform
~node orders "Orders service" in=platform was="Orders"
node payments "Payments" in=platform
+node refunds "Refunds" in=platform
node db "Postgres"
-node hook "Legacy webhook"
edge dispatch api -> orders "create order"
edge charge orders -> payments "authorize"
+edge refund orders -> refunds "refund"
+edge ledger refunds -> db "record"
-edge notify payments -> hook "notify"
`;
    const diagramOf = async (source: string) => {
      const { laid, panels } = await posterOf(source),
        panel = panels.find(p => p.layout.id === 'change')!.layout,
        d = panel.blocks.find(b => b.kind === 'diagram')!;
      return { svg: slideSvg(panel), d, notes: laid.diagnostics };
    };
    const sideBySide = (svg: string) =>
      /data-panel-label|>Before</.test(svg) && />After</.test(svg);

    it('draws merged in a one-column panel, and says why', async () => {
      const { svg, notes } = await diagramOf(compared('panel change "What changed"'));
      expect(sideBySide(svg)).toBe(false);
      expect(svg).toContain('Refunds');
      expect(svg).toContain('Legacy webhook');
      expect(notes.find(n => n.code === 'compare-merged')?.message).toMatch(/span=2/);
    });

    it('draws side by side when the panel holds both at the merged size', async () => {
      const { svg, notes } = await diagramOf(compared('panel change "What changed" span=all'));
      expect(sideBySide(svg)).toBe(true);
      expect(notes.some(n => n.code === 'compare-merged')).toBe(false);
    });

    it('keeps the arrangement a compare line names', async () => {
      const { svg } = await diagramOf(
        compared('panel change "What changed"', 'compare "Before" "After" direction=right'),
      );
      expect(sideBySide(svg)).toBe(true);
    });
  });

  it('prints the A1 poster on one page of 594 by 841 mm, in points', async () => {
    const { bytes } = await buildPdf([
        { name: 'poster.draft', source: read('poster'), images: imagesOf('poster') },
      ]),
      pdf = await PDFDocument.load(bytes),
      mm = (pt: number) => (pt / 72) * 25.4;
    expect(pdf.getPageCount()).toBe(1);
    const { width, height } = pdf.getPage(0).getSize();
    expect(mm(width)).toBeCloseTo(594, 1);
    expect(mm(height)).toBeCloseTo(841, 1);
  });

  it('flows each panel whole into its columns, inside the page, at or above the floor', async () => {
    const { laid, page, panels } = await posterOf(read('poster'), imagesOf('poster')),
      deck = laid.deck,
      n = deck.page.columns!;
    expect(laid.diagnostics.filter(d => d.level === 'error')).toEqual([]);
    expect(n).toBe(3);
    // No panel splits: each panel of the file is placed once.
    expect(panels.map(p => p.layout.id)).toEqual(deck.slides.map(x => x.id));
    const one = panels.find(p => p.span === 1)!.w,
      gutter = (page.frame.w - n * one) / (n - 1);
    for (const p of panels) {
      const column = {
        x: page.frame.x + p.column * (one + gutter),
        y: page.region.y,
        w: p.span * one + (p.span - 1) * gutter,
        h: page.region.h,
      };
      expect(inside(p, column), p.layout.id).toBe(true);
      expect(inside(p, { x: 0, y: 0, w: page.page.w, h: page.page.h })).toBe(true);
      for (const b of p.layout.blocks) expect(inside(b, column), b.id).toBe(true);
      // The poster floor is 18 pt (24 px): no text under it.
      expect(p.layout.type.body).toBeGreaterThanOrEqual(24 - 1e-9);
      expect(p.layout.type.label).toBeGreaterThanOrEqual(24 - 1e-9);
    }
    for (const [i, p] of panels.entries())
      for (const q of panels.slice(i + 1))
        expect(overlap(p, q), `${p.layout.id} ${q.layout.id}`).toBe(false);
    // span=2 crosses exactly two columns.
    const design = panels.find(p => p.layout.id === 'design')!;
    expect(design.span).toBe(2);
    expect(design.w).toBeCloseTo(2 * one + gutter, 1);
  });

  it('balances equal panels into columns of equal height', async () => {
    const source = [
        'deck "Six"',
        'page a2 portrait columns=3',
        ...Array.from(
          { length: 6 },
          (_, i) => `panel p${i} "Panel ${i}"\ntext <<MD\n  ${words(12)}\nMD`,
        ),
      ].join('\n'),
      { panels } = await posterOf(source),
      bottoms = [0, 1, 2].map(c =>
        Math.max(...panels.filter(p => p.column === c).map(p => p.y + p.h)),
      );
    expect(panels.map(p => p.column)).toEqual([0, 0, 1, 1, 2, 2]);
    // Within 1 px: the columns hold the same content.
    expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThan(1);
  });

  it('reports an overfull poster at its floor, naming the tallest panel, and never shrinks', async () => {
    const source = [
        'page a3 portrait columns=2',
        ...Array.from(
          { length: 8 },
          (_, i) =>
            `panel p${i} "Panel ${i}"\ntext <<MD\n${`  - ${words(10)}\n`.repeat(i === 5 ? 9 : 4)}MD`,
        ),
      ].join('\n'),
      { laid, panels } = await posterOf(source),
      over = laid.diagnostics.filter(d => d.code === 'overflow');
    expect(over.map(d => d.level)).toEqual(['error']);
    expect(over[0].ids[0]).toBe('p5');
    for (const p of panels) expect(p.layout.type.body).toBeCloseTo(24, 5);
  });

  it('draws a crowded show smaller so it stays inside its panel, and says so (#1033)', async () => {
    const chain = (n: number) => [
      ...Array.from({ length: n }, (_, i) => `node m${i} "Service number ${i}"`),
      ...Array.from({ length: n - 1 }, (_, i) => `edge x${i} m${i} -> m${i + 1} "calls"`),
      'panel big "Everything"',
      `show ${Array.from({ length: n }, (_, i) => `m${i}`).join(' ')}`,
      'layout big.diagram column',
    ];
    const poster = [
        'deck "Crowded"',
        'page a1 portrait columns=3',
        ...chain(40),
        ...Array.from(
          { length: 5 },
          (_, k) => `panel p${k} "Panel ${k}"\ntext <<MD\n- A point\nMD`,
        ),
      ].join('\n'),
      doc = ['deck "Crowded"', 'page a5 document', ...chain(24)].join('\n');
    for (const source of [poster, doc]) {
      const laid = await layoutDeck(parseDeck(source, files, {}));
      for (const l of laid.slides)
        for (const panel of l.panels!) {
          const d = panel.layout.blocks.find((b): b is PlacedDiagram => b.kind === 'diagram');
          if (!d) continue;
          // The drawing ends inside its page's frame, and its markup is drawn at that size.
          expect(inside(d, l.frame), panel.layout.name).toBe(true);
          expect(d.scale).toBeLessThan(1);
          expect(d.svg).toContain(`width="${Math.round(d.w * 100) / 100}"`);
        }
      const note = laid.diagnostics.find(x => x.code === 'crowded-view')!;
      expect(note.message).toMatch(
        /It draws at \d+% to stay inside its panel: labels [\d.]+ px, under the \d+ px floor\./,
      );
      expect(laid.diagnostics.filter(x => x.code === 'overflow')).toEqual([]);
    }
  });

  it('breaks a document between blocks, never inside one, with a stable page count', async () => {
    const source = read('handout'),
      images = imagesOf('handout'),
      deck = parseDeck(source, files, images),
      a = await layoutDeck(deck),
      b = await layoutDeck(parseDeck(source, files, images));
    expect(a.diagnostics.filter(d => d.level !== 'info')).toEqual([]);
    expect(a.slides).toHaveLength(3);
    const report = pageReport(a, 2),
      last = b.slides[2].panels![0].layout;
    expect(report.firstBeyond).toMatchObject({
      page: 3,
      panel: last.name,
      id: last.slide.blocks[0].id,
      y: last.blocks.find(b => b.id === last.slide.blocks[0].id)!.y,
    });
    expect(pageReport(a, 3).firstBeyond).toBeNull();
    for (const p of report.pages.flatMap(page => page.panels))
      for (const block of p.blocks) if ('rows' in block) expect(block.rows?.[0].header).toBe(true);
    expect(b.slides.map(l => l.panels!.map(p => p.layout.name))).toEqual(
      a.slides.map(l => l.panels!.map(p => p.layout.name)),
    );
    const parts = a.slides.flatMap(l => l.panels!.map(p => p.layout)),
      placed = (id: string) => parts.flatMap(l => l.slide.blocks.filter(x => x.id === id));
    for (const slide of deck.slides) {
      // A heading stays with its first block.
      const first = parts.find(l => l.id === slide.id)!;
      expect(first.slide.title).toBe(slide.title);
      expect(first.blocks.length, slide.id).toBeGreaterThan(0);
      for (const block of slide.blocks) {
        const got = placed(block.id);
        if (block.kind === 'table')
          expect(got.reduce((n, x) => n + (x.kind === 'table' ? x.rows.length : 0), 0)).toBe(
            block.rows.length,
          );
        else if (block.kind !== 'text') expect(got, block.id).toHaveLength(1);
      }
    }
    // The runbook is too long for one page and breaks between its numbered steps.
    expect(parts.filter(l => l.id === 'runbook').length).toBe(2);
    for (const l of a.slides)
      for (const p of l.panels!) expect(inside(p, l.frame), p.layout.name).toBe(true);
  });

  it('moves a diagram that does not fit the page to the next one with its heading (#1030)', async () => {
    const source = [
        'deck "Keep with next"',
        'page a4 document',
        'panel intro "Background"',
        'text <<MD',
        ...Array.from(
          { length: 22 },
          (_, k) =>
            `- Point ${k} explains a part of the old checkout flow in a full sentence that wraps once`,
        ),
        'MD',
        'panel design "Orders persist first"',
        'text <<MD',
        'The new flow writes the order before it asks for payment.',
        'MD',
        ...['Browser', 'Gateway', 'Orders', 'Postgres', 'Payments', 'Queue'].map(
          (n, i) => `node n${i} "${n}"`,
        ),
        ...Array.from({ length: 5 }, (_, i) => `edge e${i} n${i} -> n${i + 1} "step ${i}"`),
        'layout design.diagram column',
      ].join('\n'),
      laid = await layoutDeck(parseDeck(source)),
      pages = laid.slides.map(l => l.panels!.map(p => p.layout));
    // The section's heading and text do not stay on page 1 without the diagram below them.
    expect(pages.map(ps => ps.map(l => l.name))).toEqual([['intro'], ['design']]);
    const design = pages[1][0];
    expect(design.slide.title).toBe('Orders persist first');
    expect(design.blocks.map(b => b.kind)).toEqual(['text', 'diagram']);
  });

  it('says OK for a document only when every part ends inside its page (break-it C23)', async () => {
    const para =
      'Checkout used to charge the card before it saved the order, so a declined card dropped the cart and the discount with it, and support rebuilt the order by hand from the payment log every morning.';
    // Paragraphs that make the first section taller than the room under the title band, and
    // shorter than a page.
    const paras = { a5: 6, a4: 12, letter: 11 };
    const shapes = (size: keyof typeof paras) => ({
      // The first section is prose with no bullets: one unit that cannot break.
      prose: `text <<MD\n${Array.from({ length: paras[size] }, () => `  ${para}`).join('\n\n')}\nMD`,
      bullets: `text <<MD\n${Array.from({ length: 6 }, (_, i) =>
        [
          `  - Step ${i + 1} saves the order before the card is charged`,
          ...Array.from(
            { length: 6 },
            (_, k) => `    - Detail ${k + 1} of step ${i + 1}, in a few words`,
          ),
        ].join('\n'),
      ).join('\n')}\nMD`,
      // One paragraph taller than any page: it cannot break, so check must say overflow.
      huge: `text <<MD\n  ${Array.from({ length: 30 }, () => para).join(' ')}\nMD`,
    });
    let ok = 0;
    for (const size of ['a5', 'a4', 'letter'] as const)
      for (const [shape, body] of Object.entries(shapes(size))) {
        const src = `deck "Checkout rewrite: orders persist before payment"\npage ${size} document footer="{title} · {n}/{total}"\nsubtitle "Platform team review · December 2026"\npanel story "What happened"\n${body}\npanel next "What we changed"\ntext <<MD\n  - Orders save first\nMD`,
          laid = await layoutDeck(parseDeck(src)),
          name = `${size} ${shape}`;
        // The foot of each page: the footer's top, or the frame's bottom.
        const outside = laid.slides.flatMap(l =>
          l.panels!.filter(
            p => p.y + p.h > (l.footer ? l.footer.y - l.footer.size : l.frame.y + l.frame.h) + 0.5,
          ),
        );
        if (!laid.diagnostics.some(d => d.level !== 'info')) {
          ok++;
          expect(
            outside.map(p => p.layout.name),
            name,
          ).toEqual([]);
        }
        if (outside.length)
          expect(
            laid.diagnostics.map(d => d.code),
            name,
          ).toContain('overflow');
      }
    // Prose and bullets pass on every page size; the huge paragraph never does.
    expect(ok).toBe(6);
  });

  it('warns under 150 dpi for a small image across an A1 page, not for a large one', async () => {
    const small = imagesOf('poster'),
      img = small['img/failures.png'],
      dpiOf = async (src: string, images: ImageFiles) => {
        const source = `page a1 portrait columns=3\npanel p "P" span=all\nimage src="${src}" alt="Chart"`;
        return (await layoutDeck(parseDeck(source, files, images))).diagnostics.filter(
          d => d.code === 'image-dpi',
        );
      };
    const notes = await dpiOf('img/failures.png', small);
    expect(notes).toHaveLength(1);
    expect(notes[0].message).toMatch(/\d+ dpi, under the 150 dpi/);
    expect(notes[0].message).toMatch(/at least \d+×\d+ px/);
    // The same file with a header 6 times larger: only the header is read for its size.
    const big = new Uint8Array((img as { bytes: Uint8Array }).bytes),
      head = new DataView(big.buffer);
    head.setUint32(16, head.getUint32(16) * 6);
    head.setUint32(20, head.getUint32(20) * 6);
    expect(await dpiOf('img/big.png', { 'img/big.png': { bytes: big } })).toEqual([]);
  });

  it('fills the social card: its text and image cover at least half the free area', async () => {
    const deck = parseDeck(read('card'), files, imagesOf('card')),
      l: SlideLayout = (await layoutDeck(deck)).slides[0];
    expect(coverage(l)).toBeGreaterThanOrEqual(0.5);
  });
});
