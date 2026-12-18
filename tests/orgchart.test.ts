import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { compareSources } from '../src/dsl/compare';
import { projectScene, visibleRects } from '../src/dsl/project';
import { parseModel, printSource, readSource } from '../src/dsl/syntax';
import { removeReferences } from '../src/dsl/source-edits';
import { computeRoutes } from '../src/model/routes';
import { translateEdit } from '../src/dsl/translate';
import { normalize } from '../src/model/document';
import type { Diagram } from '../src/model/types';

const sample = fs.readFileSync(path.join(__dirname, '../examples/org-chart.draft'), 'utf8');

const routed = async (source: string) => {
  const scene = await compile(source),
    doc = projectScene(scene),
    { vg, rects } = visibleRects(doc),
    routes = computeRoutes(doc, vg, rects, { previous: [] }).routes;
  return { scene, doc, routes, at: (id: string) => scene.byId.get(id)! };
};

describe('layout … orgchart', () => {
  it('needs a root that is a node in its scope', () => {
    const base = 'node a "A"\nnode b "B"\nedge e a -> b\n';
    expect(() => parseModel(base + 'layout root orgchart')).toThrow(/needs its top person/);
    expect(() =>
      parseModel(base + 'group g "G"\nnode c "C" in=g\nlayout g orgchart root=a'),
    ).toThrow(/must be a member of g/);
    expect(() => parseModel(base + 'node c "C" role=boss')).toThrow(/role=assistant\|vacant/);
  });

  it('keeps people in rows on their level and the chart under 2:1', async () => {
    const { scene, at } = await routed(sample);
    for (const level of [
      ['cto', 'cpo', 'cfo'],
      ['plat', 'apps', 'sec'],
      ['infra', 'data', 'web', 'mobile'],
    ])
      expect(new Set(level.map(id => at(id).y)).size).toBe(1);
    const top = scene.objects.filter(o => o.parent === 'root'),
      w = Math.max(...top.map(o => o.x + o.w)) - Math.min(...top.map(o => o.x)),
      h = Math.max(...top.map(o => o.y + o.h)) - Math.min(...top.map(o => o.y));
    expect(w / h).toBeLessThan(2);
  });

  it('draws each reporting line on one bus per manager, with no head', async () => {
    const { doc, routes, at } = await routed(sample),
      route = (id: string) => routes.find(r => r.id === id)!;
    expect(routes.filter(r => r.blocked).map(r => r.id)).toEqual([]);
    const reporting = doc.graph.edges.filter(e => e.branch);
    expect(reporting).toHaveLength(22);
    expect(reporting.every(e => e.head === 'none')).toBe(true);
    // Every line from one manager leaves the middle of its bottom.
    for (const e of reporting) {
      const b = at(e.from);
      expect(route(e.id).points[0]).toEqual({ x: b.x + b.w / 2, y: b.y + b.h });
    }
    // The CEO's reports share one bar height.
    const bars = ['r2', 'r3', 'r4'].map(id => route(id).points[1].y);
    expect(new Set(bars).size).toBe(1);
    // The dotted line draws as written and places nothing.
    expect(doc.graph.edges.find(e => e.id === 'dot')!.dashed).toBe(true);
  });

  it('builds the same chart with or without labels on its reporting lines', async () => {
    const lines = [
      'node ceo "CEO"',
      'node cto "CTO"',
      'node cfo "CFO"',
      'node web "Web"',
      'edge r1 ceo -> cto',
      'edge r2 ceo -> cfo',
      'edge r3 cto -> web',
      'edge d1 ceo -> web "dotted line" kind=async',
      'layout root orgchart root=ceo',
    ];
    const plain = await compile(lines.join('\n')),
      labeled = await compile(
        lines.map(l => (/^edge r\d/.test(l) ? `${l} "interim"` : l)).join('\n'),
      ),
      top = (scene: typeof plain, id: string) => scene.byId.get(id)!.y,
      branches = (scene: typeof plain) => scene.edges.filter(e => e.branch).map(e => e.id);
    expect(branches(labeled)).toEqual(['r1', 'r2', 'r3']);
    expect(branches(labeled)).toEqual(branches(plain));
    expect(top(labeled, 'cto')).toBe(top(labeled, 'cfo'));
    expect(top(labeled, 'web')).toBeGreaterThan(top(labeled, 'cto'));
  });

  it('keeps the same leaf rows when a manager line gets a label', async () => {
    const lines = [
      'node ceo "CEO"',
      'node m "Manager"',
      ...[1, 2, 3, 4].map(i => `node l${i} "Leaf ${i}"`),
      'edge r0 ceo -> m',
      ...[1, 2, 3, 4].map(i => `edge r${i} m -> l${i}`),
      'layout root orgchart root=ceo',
    ];
    const plain = await compile(lines.join('\n')),
      labeled = await compile(lines.join('\n').replace('ceo -> m', 'ceo -> m "Reports directly"')),
      rows = (scene: typeof plain) =>
        [1, 2, 3, 4].map(i => scene.byId.get(`l${i}`)!.y - scene.byId.get('m')!.y);
    expect(rows(labeled)).toEqual(rows(plain));
  });

  it('draws each reporting line label on its own leg', async () => {
    const source = [
      'node ceo "CEO"',
      'node ea "EA" role=assistant',
      'node cto "CTO"',
      'node cfo "CFO"',
      'node w1 "W1"',
      'node w2 "W2"',
      'edge r0 ceo -> ea "reports directly"',
      'edge r1 ceo -> cto "interim"',
      'edge r2 ceo -> cfo',
      'edge r3 cto -> w1 "contract"',
      'edge r4 cto -> w2',
      'layout root orgchart root=ceo leaves=stack',
    ].join('\n');
    const { scene } = await routed(source);
    expect(scene.edges.filter(e => e.branch).map(e => e.id)).toEqual([
      'r0',
      'r1',
      'r2',
      'r3',
      'r4',
    ]);
    // Tall labels too: on four stacked leaves, on a single drop, and on two drops off a bar.
    const five = '"Line one\\nLine two\\nLine three\\nLine four\\nLine five"',
      stacked = ['node m "M"', 'node a "A"', 'node b "B"', 'node c "C"', 'node d "D"']
        .concat(['a', 'b', 'c', 'd'].map(k => `edge to${k} m -> ${k} ${five}`))
        .concat('layout root orgchart root=m leaves=stack'),
      single = [
        'node m "M"',
        'node s "S"',
        'edge tos m -> s "Interim\\nChief of Staff\\nUntil May"',
        'layout root orgchart root=m',
      ],
      row = ['node m "M"', 'node a "A"', 'node b "B"', 'node c "C"', 'node d "D"']
        .concat(
          ['a', 'b', 'c', 'd'].map(
            k => `edge to${k} m -> ${k}${'bc'.includes(k) ? ` ${five}` : ''}`,
          ),
        )
        .concat('layout root orgchart root=m leaves=row');
    // One labeled leaf of five keeps the plain gap, as main kept it on its leg.
    const lone = ['node m "CEO"']
      .concat([1, 2, 3, 4, 5].map(i => `node d${i} "Director"`))
      .concat(
        [1, 2, 3, 4, 5].map(
          i =>
            `edge r${i} m -> d${i}` +
            (i === 4
              ? ' "Temporary appointment\\nOperations transition\\nUntil end of June\\nShared with Legal\\nRemote assignment"'
              : ''),
        ),
      )
      .concat('layout root orgchart root=m leaves=stack');
    // #952: one tall label of two row drops; one in a compact stack; assistants with tall labels
    // over a labeled row; a row of three all labeled, whose middle drop runs straight.
    const tall = '"Interim\\nUntil May\\nWorks remotely\\nReports weekly\\nContract role"',
      three = '"Interim\\nChief of Staff\\nUntil May"',
      drops = [
        'node m "CEO"',
        'node a "Finance"',
        'node b "Operations"',
        `edge fin m -> a ${tall}`,
        'edge ops m -> b',
        'layout root orgchart root=m leaves=row',
      ],
      compact = [
        'theme fieldnotes padding-y=4',
        'node m "CEO"',
        'node a "Finance"',
        'node b "Operations"',
        'node c "Marketing"',
        'edge ra m -> a',
        `edge rb m -> b ${tall}`,
        'edge rc m -> c',
        'layout root orgchart root=m leaves=stack',
      ],
      aides = [
        'node m "Manager"',
        'node x "Exec assistant" role=assistant',
        'node y "Chief of staff" role=assistant',
        'node z "Scheduler" role=assistant',
        'node a "Ana"',
        'node b "Ben"',
        `edge r0 m -> x ${five}`,
        `edge r1 m -> y ${three}`,
        `edge r2 m -> z ${three}`,
        'edge r3 m -> a',
        `edge r4 m -> b ${three}`,
        'layout root orgchart root=m',
      ],
      labeledRow = ['node m "Manager"', 'node a "Ana"', 'node b "Ben"', 'node c "Cy"']
        .concat(['a', 'b', 'c'].map(k => `edge to${k} m -> ${k} ${three}`))
        .concat('layout root orgchart root=m leaves=row');
    type Pt = { x: number; y: number };
    const segments = (ps: Pt[]) => ps.slice(1).map((q, k) => [ps[k], q] as const),
      touches = ([p, q]: readonly [Pt, Pt], box: { x: number; y: number; w: number; h: number }) =>
        Math.max(p.x, q.x) >= box.x - box.w / 2 &&
        Math.min(p.x, q.x) <= box.x + box.w / 2 &&
        Math.max(p.y, q.y) >= box.y - box.h / 2 &&
        Math.min(p.y, q.y) <= box.y + box.h / 2;
    for (const lines of [source, stacked, single, row, lone, drops, compact, aides, labeledRow].map(
      l => (Array.isArray(l) ? l.join('\n') : l),
    )) {
      const { routes } = await routed(lines);
      for (const r of routes.filter(r => r.label)) {
        const box = r.label!,
          own = segments(r.points);
        expect(
          own.some(s => touches(s, box)),
          r.id,
        ).toBe(true);
        // No other line runs through the label, except along a run its own line shares (a bus).
        const shared = ([p, q]: readonly [Pt, Pt]) =>
          own.some(([a, b]) =>
            p.x === q.x ? a.x === b.x && a.x === p.x : a.y === b.y && a.y === p.y,
          );
        const through = routes
          .filter(o => o.id !== r.id)
          .flatMap(o => segments(o.points).filter(s => touches(s, box) && !shared(s)));
        expect(through, r.id).toEqual([]);
      }
    }
  });

  it('draws each line in a comparison as the version that holds it does', async () => {
    const chart = (...lines: string[]) =>
      ['node r "R"', 'node a "A"', 'node b "B"', 'node c "C"', ...lines].join('\n') +
      '\nlayout root orgchart root=r';
    const drawn = async (before: string, after: string) => {
      const doc = projectScene(await compile(compareSources(before, after)));
      return (id: string) => {
        const e = doc.graph.edges.find(x => x.id === id)!;
        return `${e.branch ? 'reports' : 'link'} ${e.head ?? 'arrow'}`;
      };
    };
    const base = ['edge e1 r -> a', 'edge e2 a -> b', 'edge e3 r -> c'];
    // A changed or added link stays a link with its arrowhead, as in both files.
    let edge = await drawn(
      chart(...base, 'edge back b -> r "escalates"'),
      chart(...base, 'edge back b -> r "escalates to"', 'edge dup r -> a "mentors"'),
    );
    expect(['e1', 'back', 'dup'].map(edge)).toEqual(['reports none', 'link arrow', 'link arrow']);
    // A reporting line under a new id, or moved to another manager, still reports in each version.
    edge = await drawn(
      chart('edge e1 r -> a', 'edge e2 a -> b', 'edge e4 a -> c'),
      chart('edge e9 r -> a', 'edge e2 a -> b', 'edge e4 b -> c'),
    );
    expect(['e1', 'e9'].map(edge)).toEqual(['reports none', 'reports none']);
    expect(['e4', 'e4-was'].map(edge).map(d => d.split(' ')[1])).toEqual(['none', 'none']);
    // A kept line that a new, nearer manager line replaced draws as the newer file draws it.
    edge = await drawn(chart(...base), chart(...base, 'edge e5 r -> b'));
    expect(['e2', 'e5'].map(edge)).toEqual(['link arrow', 'reports none']);
    // A removed line draws as the older file does, though a new, nearer line now places the report.
    edge = await drawn(
      chart(...base, 'edge x a -> b2', 'node b2 "B2"'),
      chart(...base, 'edge y r -> b2', 'node b2 "B2"'),
    );
    expect(['x', 'y'].map(edge).map(d => d.split(' ')[1])).toEqual(['none', 'none']);
  });

  it('keeps the bus through a JSON round trip', async () => {
    const { doc, routes } = await routed(sample),
      again = normalize(JSON.parse(JSON.stringify(doc))),
      { vg, rects } = visibleRects(again),
      back = computeRoutes(again, vg, rects, { previous: [] }).routes,
      start = (rs: typeof routes, id: string) => rs.find(r => r.id === id)!.points[0];
    for (const e of doc.graph.edges.filter(e => e.branch))
      expect(start(back, e.id)).toEqual(start(routes, e.id));
  });

  it('hangs an assistant off the stem, above the other reports', async () => {
    const { routes, at } = await routed(sample),
      ceo = at('ceo'),
      ea = at('ea'),
      stem = ceo.x + ceo.w / 2;
    expect(ea.x).toBeGreaterThan(stem);
    expect(ea.y + ea.h).toBeLessThan(at('cto').y);
    const r1 = routes.find(r => r.id === 'r1')!;
    expect(r1.points.at(-1)).toEqual({ x: ea.x, y: ea.y + ea.h / 2 });
  });

  it('stacks rows of leaves as leaves= says', async () => {
    const chart = (leaves: string) =>
      routed(sample.replace('orgchart root=ceo', `orgchart root=ceo leaves=${leaves}`));
    const row = await chart('row'),
      stack = await chart('stack'),
      xs = (c: typeof row, ids: string[]) => new Set(ids.map(id => c.at(id).x)).size,
      engineers = ['web1', 'web2', 'web3'];
    expect(new Set(engineers.map(id => row.at(id).y)).size).toBe(1);
    expect(xs(stack, engineers)).toBe(1);
    // A stacked leaf is fed from the stem's side.
    const web = stack.at('web'),
      r19 = stack.routes.find(r => r.id === 'r19')!;
    expect(r19.points[0].x).toBe(web.x + web.w / 2);
    expect(r19.toSide).toBe('left');
    // fit=tall stacks more rows than the default, so the chart is narrower.
    const tall = await routed(sample.replace('orgchart root=ceo', 'orgchart root=ceo fit=tall')),
      plain = await routed(sample),
      width = (c: typeof row) => Math.max(...c.scene.objects.map(o => o.x + o.w));
    expect(width(tall)).toBeLessThan(width(plain));
  });

  it('stacks leaves on a level that holds no row', async () => {
    const { at, routes } = await routed(
      'node a "A"\nnode b "B"\nnode c "C"\nedge e1 a -> b\nedge e2 a -> c\n' +
        'layout root orgchart root=a leaves=stack',
    );
    expect(at('c').y).toBeGreaterThan(at('b').y + at('b').h);
    expect(at('b').y).toBeGreaterThan(at('a').y + at('a').h);
    expect(routes.every(r => r.points.every(p => Number.isFinite(p.x + p.y)))).toBe(true);
  });

  it('draws a vacant role dashed, with an Open role line', async () => {
    const { doc } = await routed(sample),
      sec = doc.graph.nodes.find(n => n.id === 'sec')!;
    expect(sec.title).toBe('Head of Security\nOpen role');
    expect(doc.styles.sec.role).toBe('vacant');
  });

  const small = (extra: string, line = 'layout root orgchart root=m leaves=row') =>
    [
      'node m "Manager"',
      'node a "A"',
      'node b "B"',
      'edge ea m -> a',
      'edge eb m -> b',
      extra,
      line,
    ].join('\n');
  const tops = (c: Awaited<ReturnType<typeof routed>>, ids: string[]) =>
    ids.map(id => c.routes.find(r => r.id === id)!.toSide);

  it('keeps stacked leaves apart when a theme draws them larger', async () => {
    const { scene } = await routed(
      [
        'theme fieldnotes',
        'node r "Root"',
        ...['a', 'b', 'a1', 'a2', 'a3', 'b1', 'b2'].map(id => `node ${id} "Person ${id}"`),
        'edge e1 r -> a\nedge e2 r -> b\nedge e3 a -> a1\nedge e4 a -> a2\nedge e5 a -> a3',
        'edge e6 b -> b1\nedge e7 b1 -> b2',
        'layout root orgchart root=r leaves=stack',
      ].join('\n'),
    );
    expect(scene.diagnostics.filter(d => d.code === 'node-overlap')).toEqual([]);
  });

  it('keeps a row a row when one report is nudged', async () => {
    const c = await routed(small('nudge a dx=0 dy=8'));
    expect(tops(c, ['ea', 'eb'])).toEqual(['top', 'top']);
  });

  it('keeps the bus under a wide routing clearance', async () => {
    for (const leaves of ['row', 'stack']) {
      const c = await routed(
        small('routing clearance=30', `layout root orgchart root=m leaves=${leaves}`),
      );
      const m = c.at('m');
      for (const id of ['ea', 'eb'])
        expect(c.routes.find(r => r.id === id)!.points[0]).toEqual({
          x: m.x + m.w / 2,
          y: m.y + m.h,
        });
    }
  });

  it('orders reports as order says, and lets a dotted line move no one', async () => {
    const ordered = await routed(small('order root m b a'));
    expect(ordered.at('b').x).toBeLessThan(ordered.at('a').x);
    const inGroup = (extra: string) =>
      routed(
        [
          'group g "Team"',
          ...['m', 'a', 'b', 'c'].map(id => `node ${id} "Person ${id}" in=g`),
          'edge ea m -> a\nedge eb m -> b\nedge ec m -> c',
          extra,
          'layout g orgchart root=m leaves=row',
        ].join('\n'),
      );
    const plain = await inGroup(''),
      dotted = await inGroup('edge dot c -> a kind=async');
    for (const id of ['m', 'a', 'b', 'c']) expect(dotted.at(id).y).toBe(plain.at(id).y);
  });

  it('copies a vacant role as one, with its label as written', async () => {
    const source = 'node m "Manager"\nnode b "Open seat" role=vacant\nedge e m -> b';
    const scene = await compile(source),
      before = normalize(structuredClone(projectScene(scene))),
      after: Diagram = structuredClone(before);
    after.graph.nodes.push({ ...structuredClone(after.graph.nodes[1]), id: 'copy' });
    after.styles.copy = structuredClone(after.styles.b);
    after.layout.nodes.copy = { ...after.layout.nodes.b, x: after.layout.nodes.b.x + 300 };
    const out = printSource(
      translateEdit({
        source: readSource(source),
        scene,
        before,
        after,
        label: 'Paste',
        selection: [],
      }).source,
    );
    expect(out).toMatch(/node open-seat(-\d)? "Open seat" role=vacant/);
  });

  it('pastes a report as a reporting line, and keeps an assistant and written text', async () => {
    const source = [
      'node m "Manager"',
      'node p "Director\\nEngineering\\nOpen role" role=vacant',
      'node x "Pat" role=assistant',
      'edge e m -> p',
      'edge f m -> x',
      'layout root orgchart root=m',
    ].join('\n');
    const scene = await compile(source),
      before = normalize(structuredClone(projectScene(scene))),
      after: Diagram = structuredClone(before);
    for (const id of ['p', 'x']) {
      const n = after.graph.nodes.find(n => n.id === id)!;
      after.graph.nodes.push({ ...structuredClone(n), id: `${id}2` });
      after.styles[`${id}2`] = structuredClone(after.styles[id]);
      after.layout.nodes[`${id}2`] = {
        ...after.layout.nodes[id],
        x: after.layout.nodes[id].x + 400,
      };
    }
    const e = after.graph.edges.find(e => e.id === 'f')!;
    after.graph.edges.push({ ...structuredClone(e), id: 'f2', to: 'x2' });
    const out = printSource(
      translateEdit({
        source: readSource(source),
        scene,
        before,
        after,
        label: 'Paste',
        selection: [],
      }).source,
    );
    expect(out).toContain('"Director\\nEngineering\\nOpen role" role=vacant');
    expect(out).toMatch(/node pat(-\d)? "Pat" role=assistant/);
    expect(out).not.toMatch(/head=none/);
  });

  it('keeps the bus into short stacked cards under a wide clearance', async () => {
    const c = await routed(
      [
        'theme drafting padding-y=4',
        'node m "Manager"',
        ...['a', 'b', 'c'].map(id => `node ${id} "${id}"`),
        'edge ea m -> a\nedge eb m -> b\nedge ec m -> c',
        'routing clearance=30',
        'layout root orgchart root=m leaves=stack',
      ].join('\n'),
    );
    expect(c.routes.filter(r => r.blocked)).toEqual([]);
    expect(tops(c, ['ea', 'eb', 'ec'])).toEqual(['left', 'left', 'left']);
  });

  it('lines a row up by its tops when one card is taller', async () => {
    const c = await routed(small('theme ink').replace('node a "A"', 'node a "A" role=vacant'));
    expect(c.at('a').y).toBe(c.at('b').y);
  });

  it('refuses an org chart directly on a lane', () => {
    expect(() =>
      parseModel(
        'group g "Lane"\nnode m "M" in=g\nnode a "A" in=g\nedge e m -> a\n' +
          'layout root lanes\nlayout g orgchart root=m',
      ),
    ).toThrow(/is a lane/);
  });

  it('drops the layout line when its root is deleted', () => {
    const src = readSource(sample);
    removeReferences(src, 'ceo');
    expect(printSource(src)).not.toMatch(/orgchart/);
  });
});
