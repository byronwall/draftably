import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LayoutLab } from '../src/engines/layout-engine';
import { SculptLab } from '../src/engines/sculpt-engine';
import { visibleProxy } from '../src/model/graph';
import type { Diagram } from '../src/model/types';
import { compile, type Scene } from '../src/dsl/compile';
import { GROUP_INSET, GROUP_TITLE_CHROME } from '../src/dsl/frame';
import { writeArrangement } from '../src/dsl/layout-edits';
import { projectScene } from '../src/dsl/project';
import { printSource, readSource } from '../src/dsl/syntax';
import { measureText } from '../src/model/fonts';
import { GROUP_TITLE_LINES, groupHeaderFor, groupTitleLines } from '../src/model/labels';

const examples = path.join(__dirname, '../examples');
const read = (name: string) => readFileSync(path.join(examples, name), 'utf8');

/** Space between each group's frame and the bounding box of its children. */
function paddings(scene: Scene) {
  // A `cells` group has no inset: its cells fill it edge to edge.
  const cells = new Set(scene.model.layouts.filter(l => l.algorithm === 'cells').map(l => l.scope));
  return scene.objects
    .filter(o => o.type === 'group' && !cells.has(o.id))
    .flatMap(g => {
      const kids = scene.objects.filter(o => o.parent === g.id);
      if (!kids.length) return [];
      const x0 = Math.min(...kids.map(k => k.x)),
        y0 = Math.min(...kids.map(k => k.y)),
        x1 = Math.max(...kids.map(k => k.x + k.w)),
        y1 = Math.max(...kids.map(k => k.y + k.h));
      const titleRoom = Math.ceil(measureText(g.label, scene.look.groupTitle)) + GROUP_TITLE_CHROME;
      return [
        {
          id: g.id,
          w: g.w,
          titleRoom,
          left: x0 - g.x,
          right: g.x + g.w - x1,
          top: y0 - g.y,
          bottom: g.y + g.h - y1,
        },
      ];
    });
}

/** Every object's box, for comparing two compiles exactly. */
const geometry = (scene: Scene) => scene.objects.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));

describe('fixed frames', () => {
  it('keeps each member inside a group that may not grow when a rebuild reorders it (#908)', async () => {
    // b is tall and links up, a is short and links down: the rebuild swaps their places.
    const template = JSON.parse(
      readFileSync(path.join(__dirname, '../src/samples/guided-process.json'), 'utf8'),
    );
    const node = (id: string, parentId?: string) => ({
      ...template.graph.nodes[0],
      id,
      title: id,
      parentId: parentId ?? null,
    });
    const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, pinned: false });
    const doc = {
      ...template,
      settings: { ...template.settings, growContainers: false },
      graph: {
        nodes: [node('a', 'g'), node('b', 'g'), node('c'), node('d')],
        groups: [{ id: 'g', title: 'Group', parentId: null }],
        edges: [
          { id: 'b-c', from: 'b', to: 'c' },
          { id: 'a-d', from: 'a', to: 'd' },
        ],
      },
      collapsed: [],
      layout: {
        ...template.layout,
        intent: {},
        edges: {},
        containers: { g: { padding: 24, direction: 'inherit' } },
        nodes: {
          g: rect(200, 200, 330, 395),
          a: rect(230, 442, 100, 40),
          b: rect(230, 256, 100, 160),
          c: rect(610, 217, 100, 40),
          d: rect(610, 465, 100, 40),
        },
      },
    };
    for (const algorithm of ['boundary-align', 'compound-spring'] as const) {
      const out = await LayoutLab.compute(doc, {
        algorithm,
        direction: 'RIGHT',
        scope: 'container',
        containerId: 'g',
        mode: 'rebuild',
        growContainers: false,
      });
      const at = out.document.layout.nodes,
        g = at.g;
      for (const id of ['a', 'b']) {
        expect(at[id].y, `${algorithm} ${id}`).toBeGreaterThanOrEqual(g.y + 24 + 28 - 0.5);
        expect(at[id].y + at[id].h, `${algorithm} ${id}`).toBeLessThanOrEqual(g.y + g.h - 24 + 0.5);
      }
      expect(at.b.y, algorithm).toBeLessThan(at.a.y);
    }
  });
  it('keeps a collapsed subgroup inside a group that may not grow when a rebuild reorders it (#1066)', async () => {
    // b is a collapsed subgroup and g is fitted to the visible cards: b's 58 px card fits g, but
    // its expanded frame does not. The reorder measured the expanded frame, so the card landed
    // above g.
    const template = JSON.parse(
      readFileSync(path.join(__dirname, '../src/samples/guided-process.json'), 'utf8'),
    );
    const node = (id: string, parentId?: string) => ({
      ...template.graph.nodes[0],
      id,
      title: id,
      parentId: parentId ?? null,
    });
    const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, pinned: false });
    const doc = {
      ...template,
      settings: { ...template.settings, growContainers: false },
      graph: {
        nodes: [node('a', 'g'), node('b1', 'b'), node('c'), node('d')],
        groups: [
          { id: 'g', title: 'Group', parentId: null },
          { id: 'b', title: 'Sub', parentId: 'g' },
        ],
        edges: [
          { id: 'b-c', from: 'b1', to: 'c' },
          { id: 'a-d', from: 'a', to: 'd' },
        ],
      },
      collapsed: ['b'],
      layout: {
        ...template.layout,
        intent: {},
        edges: {},
        containers: {
          g: { padding: 24, direction: 'inherit' },
          b: { padding: 24, direction: 'inherit' },
        },
        nodes: {
          g: rect(200, 200, 258, 198),
          a: rect(224, 252, 100, 40),
          b: rect(224, 316, 210, 600),
          b1: rect(254, 382, 100, 40),
          c: rect(610, 217, 100, 40),
          d: rect(610, 900, 100, 40),
        },
      },
    };
    for (const algorithm of ['boundary-align', 'compound-spring'] as const) {
      const out = await LayoutLab.compute(doc, {
        algorithm,
        direction: 'RIGHT',
        scope: 'container',
        containerId: 'g',
        mode: 'rebuild',
        growContainers: false,
      });
      const at = out.document.layout.nodes,
        g = at.g,
        card = { y: at.b.y, h: 58 };
      for (const [id, r] of [
        ['a', at.a],
        ['b', card],
      ] as const) {
        expect(r.y, `${algorithm} ${id}`).toBeGreaterThanOrEqual(g.y + 24 + 28 - 0.5);
        expect(r.y + r.h, `${algorithm} ${id}`).toBeLessThanOrEqual(g.y + g.h - 24 + 0.5);
      }
    }
  });
});

describe('collapsed groups', () => {
  const template = JSON.parse(
    readFileSync(path.join(__dirname, '../src/samples/guided-process.json'), 'utf8'),
  );
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, pinned: false });
  const kids = [1, 2, 3, 4, 5, 6].map(i => 'n' + i);
  const at = (x: number, y: number) =>
    Object.fromEntries(kids.map((k, i) => [k, rect(x, y + i * 70, 120, 44)]));
  /** `parents` gives each object's group; groups are the names in `groups`. */
  const make = (
    parents: Record<string, string | null>,
    groups: string[],
    links: [string, string][],
    collapsed: string[],
    nodes: Record<string, ReturnType<typeof rect>>,
  ): Diagram => ({
    ...template,
    graph: {
      nodes: Object.keys(parents)
        .filter(id => !groups.includes(id))
        .map(id => ({ ...template.graph.nodes[0], id, title: id, parentId: parents[id] })),
      groups: groups.map(id => ({ id, title: id, parentId: parents[id] })),
      edges: links.map(([from, to]) => ({ id: from + to, from, to })),
    },
    collapsed,
    layout: {
      ...template.layout,
      intent: {},
      edges: {},
      containers: Object.fromEntries(groups.map(id => [id, { padding: 24, direction: 'inherit' }])),
      nodes,
    },
  });
  const inside = (group: string) => Object.fromEntries(kids.map(k => [k, group]));
  const ends = { p: rect(100, 300, 120, 44), q: rect(800, 300, 120, 44) };
  const flat = (end: string) =>
    make(
      { x: null, ...inside('x'), p: null, q: null },
      ['x'],
      [
        ['p', end],
        [end, 'q'],
      ],
      ['x'],
      {
        x: rect(400, 100, 210, 496),
        ...at(440, 152),
        ...ends,
      },
    );
  const nested = (collapsed: string[]) =>
    make(
      { x: null, y: 'x', ...inside('y'), p: null, q: null },
      ['x', 'y'],
      [
        ['p', 'n6'],
        ['n6', 'q'],
      ],
      collapsed,
      { x: rect(400, 100, 320, 600), y: rect(424, 152, 260, 500), ...at(460, 204), ...ends },
    );
  const inG = make({ g: null, a: 'g', b: 'g', ...inside('b') }, ['g', 'b'], [], ['b'], {
    g: rect(100, 100, 260, 202),
    a: rect(124, 152, 120, 44),
    b: rect(124, 220, 210, 496),
    ...at(160, 272),
  });
  const middle = (r: { y: number; h: number }) => r.y + r.h / 2;

  it.each([
    ['a link to a hidden member', flat('n6'), 'x'],
    ['a link to the group', flat('x'), 'x'],
    ['a link into the inner group of a collapsed group', nested(['x']), 'x'],
    ['a link into two collapsed levels', nested(['x', 'y']), 'x'],
  ])('levels both neighbours with the card: %s', async (_, doc, id) => {
    for (const algorithm of ['boundary-align', 'compound-spring', 'compound-flow'] as const) {
      const out = await LayoutLab.compute(doc, {
        algorithm,
        direction: 'RIGHT',
        mode: 'rebuild',
        scope: 'all',
        growContainers: true,
      });
      const nodes = out.document.layout.nodes,
        card = nodes[id].y + 29;
      expect(Math.abs(middle(nodes.p) - card), `${algorithm} p`).toBeLessThan(1);
      expect(Math.abs(middle(nodes.q) - card), `${algorithm} q`).toBeLessThan(1);
    }
  });

  it('grows a group around the card of a collapsed subgroup, not its open frame', async () => {
    for (const { id: algorithm } of LayoutLab.algorithms)
      for (const growContainers of [true, false]) {
        const out = await LayoutLab.compute(inG, {
          algorithm,
          direction: 'RIGHT',
          mode: 'rebuild',
          scope: 'container',
          containerId: 'g',
          growContainers,
        });
        const { g, a, b } = out.document.layout.nodes,
          content = Math.max(a.y + a.h, b.y + 58);
        // The frame only grows: it ends at its old edge or one padding below the lowest card.
        expect(g.y + g.h, algorithm).toBeCloseTo(
          growContainers ? Math.max(302, content + 24) : 302,
          1,
        );
        if (!growContainers)
          expect(out.report.warnings.join(), algorithm).not.toContain('extend beyond a frame');
      }
  });

  it('lays out the drawing the same whatever a collapsed group hides', async () => {
    // The same drawing, with the stored frame at card size and the members inside the card.
    const squeeze = (doc: Diagram) => {
      const c: Diagram = structuredClone(doc),
        nodes = c.layout.nodes;
      for (const id of Object.keys(nodes)) {
        const shown = visibleProxy(c, id),
          r = doc.layout.nodes[shown],
          w = Math.min(r.w, 210);
        if (shown !== id) Object.assign(nodes[id], { x: r.x + w / 2 - 1, y: r.y + 28, w: 2, h: 2 });
        else if (c.collapsed.includes(id)) Object.assign(nodes[id], { w, h: 58 });
      }
      return c;
    };
    const hinted = flat('n6');
    hinted.layout.intent = { end: { id: 'n6', placement: 'bottom-right' } };
    // A line inside the card is not drawn, so it has no direction to keep or break.
    const linked = flat('n6');
    linked.graph.edges.push({ ...linked.graph.edges[0], id: 'in', from: 'n6', to: 'n1' });
    const { report } = await LayoutLab.compute(linked, { algorithm: 'layered', mode: 'rebuild' });
    expect([report.directedEdges, report.backwardEdges]).toEqual([2, 0]);
    // A branch of a centered start takes its side by size, so its size must be the card's.
    const centered = make(
      { s: null, x: null, a: 'x', z: 'x', b: null, c: null },
      ['x'],
      [
        ['s', 'a'],
        ['s', 'b'],
        ['s', 'c'],
      ],
      ['x'],
      {
        s: rect(400, 300, 120, 44),
        x: rect(700, 0, 210, 400),
        a: rect(740, 60, 120, 200),
        z: rect(740, 300, 120, 44),
        b: rect(700, 450, 120, 100),
        c: rect(700, 600, 120, 44),
      },
    );
    centered.layout.intent = { start: { id: 's', placement: 'center' } };
    // The card is one branch 58 px high, so b goes to the other side and c to the card's, however
    // many members the lines inside the card reach.
    const forked = make(
      { s: null, x: null, a: 'x', e: 'x', f: 'x', b: null, c: null },
      ['x'],
      [
        ['s', 'a'],
        ['s', 'b'],
        ['s', 'c'],
        ['a', 'e'],
        ['a', 'f'],
      ],
      ['x'],
      {
        s: rect(400, 300, 120, 44),
        x: rect(700, 0, 210, 400),
        a: rect(740, 60, 120, 44),
        e: rect(740, 160, 120, 44),
        f: rect(740, 260, 120, 44),
        b: rect(700, 450, 120, 126),
        c: rect(700, 600, 120, 44),
      },
    );
    forked.layout.intent = { start: { id: 's', placement: 'center' } };
    const fork = await LayoutLab.compute(forked, {
      algorithm: 'tree',
      direction: 'RIGHT',
      mode: 'rebuild',
    });
    expect([fork.report.directedEdges, fork.report.backwardEdges]).toEqual([3, 0]);
    for (const doc of [flat('n6'), flat('x'), nested(['x']), nested(['y']), inG, hinted, centered])
      for (const { id: algorithm } of LayoutLab.algorithms)
        for (const [mode, direction] of [
          ['rebuild', 'RIGHT'],
          ['rebuild', 'DOWN'],
          ['pass', 'RIGHT'],
        ] as const) {
          const options = {
              algorithm,
              mode,
              direction,
              scope: 'all',
              growContainers: true,
              trace: true,
            } as const,
            [a, b] = await Promise.all([doc, squeeze(doc)].map(d => LayoutLab.compute(d, options)));
          for (const id of Object.keys(doc.layout.nodes)) {
            if (visibleProxy(doc, id) !== id) continue;
            const { x, y } = b.document.layout.nodes[id],
              p = a.document.layout.nodes[id];
            expect(Math.hypot(p.x - x, p.y - y), `${algorithm} ${mode} ${id}`).toBeLessThan(0.01);
          }
          expect(a.report.after, `${algorithm} ${mode}`).toEqual(b.report.after);
          expect(a.report.warnings, `${algorithm} ${mode}`).toEqual(b.report.warnings);
          expect(a.report.backwardEdges).toBe(b.report.backwardEdges);
          expect(a.trace!.map(f => f.iteration)).toEqual(b.trace!.map(f => f.iteration));
        }
  });

  it('brushes a shape toward the card it links to, not a hidden member', () => {
    const doc = flat('n6');
    // p is level with the card, and n6 is 395 px below it.
    doc.layout.nodes.p = rect(40, 107, 120, 44);
    const out = SculptLab.dab(doc, { mode: 'tidy', point: { x: 100, y: 129 }, strength: 100 });
    expect(out.moved).toContain('p');
    expect(out.document.layout.nodes.p.y).toBeCloseTo(107, 3);
    doc.layout.nodes.q = rect(860, 107, 120, 44);
    const other = SculptLab.dab(doc, { mode: 'tidy', point: { x: 920, y: 129 }, strength: 100 });
    expect(other.moved).toContain('q');
    expect(other.document.layout.nodes.q.y).toBeCloseTo(107, 3);
    // Beside the hidden part of the open frame there is nothing to bump into.
    doc.layout.nodes.p = rect(275, 400, 120, 44);
    const free = SculptLab.dab(doc, { mode: 'tidy', point: { x: 335, y: 422 }, strength: 100 });
    expect(free.document.layout.nodes.p.x).toBeGreaterThan(281);
    expect(free.attenuation).toBe(1);
  });
});

describe('group fit', () => {
  // Swim lanes and a sequence's bands span the whole drawing by design, and a timeline's rows and
  // bands span its whole axis, so they are not fitted to their content.
  const files = readdirSync(examples).filter(
    f =>
      f.endsWith('.draft') &&
      !/^layout root (lanes|sequence)/m.test(read(f)) &&
      !/^layout \S+ timeline/m.test(read(f)),
  );

  // A routing channel (src/dsl/channels.ts) is two standoffs plus an edge gap per extra line on
  // a side, or one standoff plus the gaps under the title.
  const channel = (pad: number) => pad >= 40 && (pad - 40) % 16 === 0;
  const under = (pad: number) => pad >= 20 && (pad - 20) % 16 === 0;

  it.each(files)('%s fits every group to its content with one inset', async file => {
    const scene = await compile(read(file));
    for (const p of paddings(scene)) {
      // A title wider than the content centers it, so both side insets grow by the same amount.
      const centered = p.left > GROUP_INSET && Math.abs(p.left - p.right) <= 1;
      expect(
        p.left === GROUP_INSET || channel(p.left) || centered,
        `${p.id} left ${p.left} right ${p.right}`,
      ).toBe(true);
      expect(p.bottom === GROUP_INSET || channel(p.bottom), `${p.id} bottom ${p.bottom}`).toBe(
        true,
      );
      const top = p.top - groupHeaderFor(scene.look, scene.byId.get(p.id)!.titleLines);
      expect(top === 0 || under(top), `${p.id} top ${p.top}`).toBe(true);
      // Only a title wider than the content or a channel may widen the frame.
      // A wrapped title sets a width of its own, up to the one-line width.
      if (p.right !== GROUP_INSET && !channel(p.right))
        if (scene.byId.get(p.id)!.titleLines) expect(p.w).toBeLessThan(p.titleRoom);
        else expect(p.w, `${p.id} right`).toBe(p.titleRoom);
    }
  });

  it('fits nested groups and groups arranged by engines', async () => {
    const source = [
      'group outer "Outer"',
      'group inner "Inner" in=outer',
      'node a "A" in=inner',
      'node b "B" in=inner',
      'group cells "Cells"',
      'node c "C" in=cells',
      'node d "D" in=cells',
      'node e "E" in=cells',
      'edge ab a -> b',
      'edge bc b -> c',
      'layout cells engine=grid',
      '',
    ].join('\n');
    for (const text of [source, source + 'layout root engine=compound-flow\n']) {
      const pads = paddings(await compile(text));
      expect(pads.map(p => p.id).sort()).toEqual(['cells', 'inner', 'outer']);
      for (const p of pads) expect([p.left, p.right, p.bottom]).toEqual([24, 24, 24]);
    }
  });

  it('widens a group for a short title wider than its content, and centers the content', async () => {
    const scene = await compile(`group g "Payments and refunds"\nnode a "A" in=g\n`);
    const [p] = paddings(scene);
    expect(p.w).toBe(p.titleRoom);
    expect(p.w).toBeGreaterThan(scene.byId.get('a')!.w + 2 * GROUP_INSET);
    expect(p.left).toBeGreaterThan(GROUP_INSET);
    expect(Math.abs(p.left - p.right)).toBeLessThanOrEqual(1);
    expect(p.bottom).toBe(GROUP_INSET);
  });

  it('centers a column under a wrapped title that needs a wider frame (#591)', async () => {
    const scene = await compile(
      [
        'group sample "Second batch · Use yellow-triangle-collection.txt"',
        'node a "Circle\\nTiny shapes" in=sample',
        'node b "Square" in=sample',
        'node c "Triangle" in=sample',
        'layout sample column gap=12',
        '',
      ].join('\n'),
    );
    const [p] = paddings(scene);
    expect(scene.byId.get('sample')!.titleLines).toBeGreaterThan(1);
    expect(p.left).toBeGreaterThan(GROUP_INSET);
    expect(Math.abs(p.left - p.right)).toBeLessThanOrEqual(1);
  });

  it('wraps a long title and grows the header instead of the width', async () => {
    const title =
      '1 · Open an order from the dashboard and load its latest shipping status (always on)';
    const scene = await compile(`group g "${title}"\nnode a "Cached status" in=g\n`);
    const g = scene.byId.get('g')!,
      [p] = paddings(scene);
    expect(g.titleLines).toBeGreaterThan(1);
    expect(g.titleLines).toBeLessThanOrEqual(GROUP_TITLE_LINES);
    expect(p.w).toBeLessThan(p.titleRoom / 2);
    expect(p.top).toBe(groupHeaderFor(scene.look, g.titleLines));
    const lines = groupTitleLines(title, g.w, scene.look, g.titleLines);
    expect(lines.join(' ')).toBe(title);
  });

  it('keeps an explicit minimum size', async () => {
    const text = read('checkout.draft').replace(
      'layout services row gap=56',
      'layout services row gap=56 min-width=900 min-height=400',
    );
    const services = (await compile(text)).byId.get('services')!;
    expect([services.w, services.h]).toEqual([900, 400]);
  });

  it('gives an empty group a usable size', async () => {
    const g = (await compile('group g "Empty"\n')).byId.get('g')!;
    expect([g.w, g.h]).toEqual([260, 110]);
  });
});

describe('group fit converges', () => {
  it.each(['ci-cd-pipeline.draft', 'order-pipeline.draft', 'kubernetes-cluster.draft'])(
    '%s compiles to the same geometry every time',
    async file => {
      const text = read(file);
      expect(geometry(await compile(text))).toEqual(geometry(await compile(text)));
    },
  );

  it('compiles a file the viewer saved to the drawing it saved, and saving again changes nothing', async () => {
    // On one row, as in the arrangement round trips (see layout-edits.test.ts).
    const text = read('order-pipeline.draft').replace(
      /^layout root engine=compound-flow$/m,
      '$& fold=never',
    );
    const scene = await compile(text);
    const { document: after } = await LayoutLab.compute(projectScene(scene), {
      algorithm: 'force',
      mode: 'pass',
      maxMove: 120,
    });
    const source = readSource(text);
    expect(writeArrangement(source, scene, after).length).toBeGreaterThan(0);
    const saved = printSource(source);
    expect(saved).toMatch(/^stay /m);

    const once = await compile(saved),
      twice = await compile(saved);
    expect(geometry(twice)).toEqual(geometry(once));
    // Saving the compiled drawing back finds every object already where the file puts it.
    const again = readSource(saved);
    expect(writeArrangement(again, once, projectScene(once))).toEqual([]);
    expect(printSource(again)).toBe(saved);
    for (const p of paddings(once)) expect([p.left, p.bottom]).toEqual([24, 24]);
  });
});
