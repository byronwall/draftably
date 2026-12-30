import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { draw } from '../src/cli/variants';
import { checkSource, compile, contentOrigin, rankLayers } from '../src/dsl/compile';
import { canonicalGeometry, projectScene } from '../src/dsl/project';
import { DslError, formatSource, parseModel } from '../src/dsl/syntax';
import { normalize } from '../src/model/document';
import { edgeLabelSize } from '../src/model/labels';

const checkout = readFileSync(path.join(__dirname, '../examples/checkout.draft'), 'utf8');

const errorLine = (source: string) => {
  try {
    parseModel(source);
  } catch (error) {
    expect(error).toBeInstanceOf(DslError);
    return (error as DslError).line;
  }
  throw Error('expected a DslError');
};

it('keeps the authored reference when layout anchors a near rule to a sibling container', async () => {
  const scene = await compile(checkout + 'near db api side=below gap=40\n');
  expect(scene.model.hints).toContainEqual(
    expect.objectContaining({ type: 'near', id: 'db', ref: 'platform' }),
  );
  expect(scene.authoredHints).toContainEqual(
    expect.objectContaining({ type: 'near', id: 'db', ref: 'api', offset: 0 }),
  );
});

describe('syntax', () => {
  it('reports the line of each kind of error', () => {
    expect(errorLine('node a "A"\nnode a "B"')).toBe(2);
    expect(errorLine('node a "A" in=nowhere')).toBe(1);
    expect(errorLine('node a "A"\n\nedge e a -> b')).toBe(3);
    expect(errorLine('node a "A" colour=blue')).toBe(1);
    expect(errorLine('node a "A\n')).toBe(1);
    expect(errorLine('group g "G"\nnode a "A" in=g\nnode b "B"\nnear a b')).toBe(4);
    expect(errorLine('layout root grid')).toBe(1);
  });

  it('refuses attributes that have no effect', () => {
    for (const attr of ['kind=database', 'detail="x"', 'priority=3'])
      expect(errorLine(`node a "A" ${attr}`)).toBe(1);
    for (const attr of ['kind=data', 'importance=2'])
      expect(errorLine(`node a "A"\nnode b "B"\nedge e a -> b ${attr}`)).toBe(3);
  });

  it('warns on a line break escaped twice and keeps the label as written', () => {
    const m = parseModel(
      'node a "First card\\nDetail line"\nnode b "Second card\\\\nDetail line"\nedge e a -> b "x\\\\ny"',
    );
    expect(m.objects.find(o => o.id === 'b')?.label).toBe('Second card\\nDetail line');
    expect(m.warnings.filter(w => w.code === 'literal-newline')).toEqual([
      expect.objectContaining({
        line: 2,
        message: expect.stringMatching(/^Node b .*\\\\n to \\n/),
      }),
      expect.objectContaining({ line: 3, message: expect.stringMatching(/^Edge e /) }),
    ]);
  });

  it('names the order that turns backward edges in a column, but leaves loops alone', async () => {
    const steps =
      'group p "Steps"\nnode result "Shared" in=p\nnode first "A" in=p\nnode second "B" in=p\nedge a first -> result\nedge b second -> result\nlayout p column';
    const note = async (src: string) =>
      (await compile(src)).diagnostics.find(d => d.code === 'order-backward')?.message;
    expect(await note(steps)).toContain(
      'Move result below first and second or write `order p first second result`',
    );
    expect(await note(`${steps}\nedge c result -> first`)).toBeUndefined();
    expect(await note(`${steps}\norder p first second result`)).toBeUndefined();
  });

  it('suggests cells for a long row of boxes with no edges of their own', async () => {
    const done =
      'node now "Now"\ngroup done "Done"\nnode k1 "PROJ-101" in=done\nnode k2 "PROJ-102" in=done\nnode k3 "PROJ-103" in=done\nnode k4 "PROJ-104" in=done\nedge e done -> now\nlayout done row';
    const note = async (src: string) =>
      (await compile(src)).diagnostics.find(d => d.code === 'pack-cells')?.message;
    expect(await note(done)).toContain('`layout done cells columns=2`');
    expect(await note(done.replace('done -> now', 'k1 -> now'))).toBeUndefined();
  });

  it('formats consistently and keeps comments and unrelated statements', () => {
    const messy =
      '\n\n# heading\n  node   a  "A"   color=blue   # inline note\n\n\n\nnode b "B" // other style\n\n';
    expect(formatSource(messy)).toBe(
      '# heading\nnode a "A" color=blue # inline note\n\nnode b "B" // other style\n',
    );
    expect(formatSource(formatSource(checkout))).toBe(formatSource(checkout));
    expect(formatSource(checkout)).toContain('# Customer-facing entry points.');
  });
});

describe('compile', () => {
  it('places nested children inside their group content area', () => {
    const scene = checkSource(checkout);
    for (const o of scene.objects) {
      if (o.parent === 'root') continue;
      const g = scene.byId.get(o.parent)!,
        origin = contentOrigin(g, scene.look.groupHeader, scene.look.groupInset);
      expect(o.x).toBe(origin.x + o.localX);
      expect(o.x + o.w).toBeLessThanOrEqual(g.x + g.w);
      expect(o.y + o.h).toBeLessThanOrEqual(g.y + g.h);
    }
    expect(scene.diagnostics.filter(d => d.level === 'error')).toEqual([]);
  });

  it('keeps pins at their parent-local coordinates when content is added', () => {
    const pinned = checkout + 'pin db x=900 y=40\n';
    const before = checkSource(pinned).byId.get('db')!;
    const after = checkSource(pinned + 'node cache "Cache"\nedge read api -> cache\n').byId.get(
      'db',
    )!;
    expect([before.localX, before.localY]).toEqual([900, 40]);
    expect([after.localX, after.localY]).toEqual([900, 40]);
  });

  it('places an object relative to a sibling', () => {
    const scene = checkSource(checkout + 'near payments orders side=below gap=40\n');
    const orders = scene.byId.get('orders')!,
      payments = scene.byId.get('payments')!;
    expect(payments.y).toBe(orders.y + orders.h + 40);
  });

  it('reports a relaxed preference instead of overlapping', () => {
    const scene = checkSource(checkout + 'nudge payments dx=-120\n');
    expect(scene.diagnostics.some(d => d.code === 'relaxed' && d.ids[0] === 'payments')).toBe(true);
  });

  it('honors a requested group size and reports a size the contents override', () => {
    const big = checkSource(
      checkout.replace('layout services row gap=56', 'layout services row gap=56 min-width=800'),
    );
    expect(big.byId.get('services')!.w).toBe(800);
    const small = checkSource(
      checkout.replace('layout services row gap=56', 'layout services row gap=56 min-width=100'),
    );
    expect(small.diagnostics.some(d => d.code === 'group-grew')).toBe(true);
  });

  it('points a bare inner quote at its column and suggests the escape', () => {
    expect(() => parseModel('node a "Says "hi" now"')).toThrow(/Line 1, column 14: .*\\"/);
    expect(parseModel('node a "Says \\"hi\\""').objects[0].label).toBe('Says "hi"');
  });

  it('says how to write a bare arrow, with fixes that compile when followed', () => {
    const errorOf = (source: string) => {
      try {
        checkSource(source);
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    };
    let lines = ['Browser -> API', 'edge API -> Database'];
    for (let step = 0; step < 5 && errorOf(lines.join('\n')); step++) {
      const [, line, fix] = /^Line (\d+): .*: ((?:edge|node) .+?)\.?$/.exec(
        errorOf(lines.join('\n')),
      )!;
      if (fix.startsWith('edge')) lines[Number(line) - 1] = fix;
      else lines = [fix, ...lines];
    }
    const model = parseModel(lines.join('\n'));
    expect(model.objects.map(o => o.id).sort()).toEqual(['API', 'Browser', 'Database']);
    expect(model.edges.map(e => [e.source, e.target])).toEqual([
      ['Browser', 'API'],
      ['API', 'Database'],
    ]);
  });

  it('takes a count as a number or a short symbol', () => {
    const counts = parseModel('node a "A" count=12\nnode b "B" count=N').objects.map(o => o.count);
    expect(counts).toEqual([12, 'N']);
    expect(() => parseModel('node a "A" count=1')).toThrow(/count/);
  });

  it('rejects relative placement cycles with a line', () => {
    expect(() => checkSource('node a "A"\nnode b "B"\nnear a b\nnear b a\n')).toThrow(/Line [34]/);
  });
});

/** A chain of `n` nodes, `n0 -> n1 -> …`, with optional extra lines. */
const chain = (n: number, extra = '') =>
  Array.from({ length: n }, (_, i) => `node n${i} "Step ${i}"`).join('\n') +
  '\n' +
  Array.from({ length: n - 1 }, (_, i) => `edge e${i} n${i} -> n${i + 1}`).join('\n') +
  '\n' +
  extra;
const aspect = (scene: ReturnType<typeof checkSource>) => {
  const xs = scene.objects.flatMap(o => [o.x, o.x + o.w]),
    ys = scene.objects.flatMap(o => [o.y, o.y + o.h]);
  return (Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys));
};
const centre = (scene: ReturnType<typeof checkSource>, id: string) => {
  const o = scene.byId.get(id)!;
  return { x: o.x + o.w / 2, y: o.y + o.h / 2 };
};

describe('flow ranks', () => {
  it('breaks a loop at its return edge instead of putting the loop in one layer', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const pairs: Array<[string, string]> = [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['d', 'b'],
      ['d', 'e'],
    ];
    expect(rankLayers(ids, pairs)).toEqual([['a'], ['b'], ['c'], ['d'], ['e']]);
  });

  it('puts a box with no inputs in the rank before its earliest target', () => {
    const pairs: Array<[string, string]> = [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['s', 'd'],
      ['t', 'c'],
      ['t', 'd'],
    ];
    expect(rankLayers(['a', 'b', 'c', 'd', 's', 't'], pairs)).toEqual([
      ['a'],
      ['b', 't'],
      ['c', 's'],
      ['d'],
    ]);
  });

  it('starts from the first declared node when every node is on a cycle', () => {
    expect(
      rankLayers(
        ['x', 'y', 'z'],
        [
          ['y', 'z'],
          ['z', 'x'],
          ['x', 'y'],
        ],
      ),
    ).toEqual([['x'], ['y'], ['z']]);
  });

  it('keeps a looping pipeline along the requested direction', () => {
    const scene = checkSource(
      chain(4, 'edge back n3 -> n1 "retry"\nlayout root flow direction=right'),
    );
    const xs = ['n0', 'n1', 'n2', 'n3'].map(id => centre(scene, id).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(['n0', 'n1', 'n2', 'n3'].map(id => centre(scene, id).y)).size).toBe(1);
  });
});

describe('spring layout order', () => {
  it('orders the members of a group by the boxes they link to (#908)', async () => {
    // Seven one-to-one lines from one group to two others: a matching order draws them with none.
    const { metrics } = await draw(
      readFileSync(
        'docs/intent/diagram-quality/issues/i908-spring-bipartite-crossings/v0.draft',
        'utf8',
      ),
    );
    expect(metrics.crossings).toBe(0);
  });

  it('draws a grid chain of cell groups on one line (#929)', async () => {
    // Three `cells` groups joined in a chain: on main the grid staggered them down a staircase.
    const scene = await compile(
      readFileSync('docs/intent/diagram-quality/issues/i929-grid-chain-staircase/v0.draft', 'utf8'),
    );
    const at = (id: string) => scene.objects.find(o => o.id === id)!,
      mid = (id: string) => at(id).y + at(id).h / 2;
    expect(at('abey').x + at('abey').w).toBeLessThan(at('acre').x);
    expect(at('acre').x + at('acre').w).toBeLessThan(at('acca').x);
    for (const id of ['acre', 'acca']) expect(Math.abs(mid(id) - mid('abey')), id).toBeLessThan(4);
  });

  it('keeps grid cells for a chain too long for one line', async () => {
    // Ten steps in one row run about 38 times as wide as deep, and folded ranks do not hold:
    // the grid keeps its cells, which main draws at 4.4.
    const steps = Array.from({ length: 10 }, (_, i) => `node s${i} "Step ${i}"\n`).join('');
    const links = Array.from({ length: 9 }, (_, i) => `edge e${i} s${i} -> s${i + 1}\n`).join('');
    const scene = await compile(steps + links + 'layout root engine=grid\n');
    expect(aspect(scene)).toBeLessThan(6);
  });

  it('folds a long grid chain into rows that each read left to right (#1106)', async () => {
    // On main the cells were pushed along the direction: boxes of one row sat at different heights.
    for (const n of [6, 10, 20]) {
      const label = (i: number) => `Step ${i} of the long order process`;
      const steps = Array.from({ length: n }, (_, i) => `node s${i} "${label(i)}"\n`).join('');
      const links = Array.from({ length: n - 1 }, (_, i) => `edge e${i} s${i} -> s${i + 1}\n`);
      const scene = await compile(steps + links.join('') + 'layout root engine=grid\n');
      const mid = (o: { y: number; h: number }) => Math.round(o.y + o.h / 2);
      const rows = [...new Set(scene.objects.map(mid))].sort((a, b) => a - b);
      // Each box is on one of a few shared centre lines, and the lines are a full box apart.
      expect(rows.length, `${n} rows`).toBeGreaterThan(1);
      expect(rows.length, `${n} rows`).toBeLessThanOrEqual(Math.ceil(n / 2));
      const depth = Math.max(...scene.objects.map(o => o.h));
      for (let i = 1; i < rows.length; i++) expect(rows[i] - rows[i - 1]).toBeGreaterThan(depth);
      // Reading row by row, left to right, visits the chain in order.
      const read = [...scene.objects].sort((a, b) => mid(a) - mid(b) || a.x - b.x).map(o => o.id);
      expect(read, `${n} order`).toEqual(Array.from({ length: n }, (_, i) => `s${i}`));
      // Every row starts at the left edge.
      const left = Math.min(...scene.objects.map(o => o.x));
      for (const y of rows)
        expect(Math.min(...scene.objects.filter(o => mid(o) === y).map(o => o.x))).toBe(left);
      expect(aspect(scene), `${n} aspect`).toBeLessThan(3);
      expect(aspect(scene), `${n} aspect`).toBeGreaterThan(1);
    }
  });

  it('folds a long downward grid chain into columns (#1106)', async () => {
    const steps = Array.from({ length: 12 }, (_, i) => `node s${i} "Step ${i}"\n`).join('');
    const links = Array.from({ length: 11 }, (_, i) => `edge e${i} s${i} -> s${i + 1}\n`).join('');
    const scene = await compile(steps + links + 'layout root engine=grid direction=down\n');
    const mid = (o: { x: number; w: number }) => Math.round(o.x + o.w / 2);
    const read = [...scene.objects].sort((a, b) => mid(a) - mid(b) || a.y - b.y).map(o => o.id);
    expect(read).toEqual(Array.from({ length: 12 }, (_, i) => `s${i}`));
    expect(new Set(scene.objects.map(mid)).size).toBeGreaterThan(1);
    expect(new Set(scene.objects.map(mid)).size).toBeLessThanOrEqual(6);
  });

  it('keeps a long grid chain with a fork on shared rows (#1106)', async () => {
    // The example in #1106: a chain of four that forks into two leaves.
    const scene = await compile(
      [
        'node a "Intake form submitted by customer"',
        'node b "Validate the shipping and billing details"',
        'node c "Reserve stock across warehouse partners"',
        'node d "Charge the card on the order"',
        'node e "Send receipt\\nThe customer gets an email copy of the order"',
        'node f "Flag for review\\nA person checks the order by hand later on"',
        'edge ab a -> b',
        'edge bc b -> c',
        'edge cd c -> d',
        'edge de d -> e',
        'edge df d -> f',
        'layout root engine=grid aspect=1.6',
      ].join('\n') + '\n',
    );
    const at = (id: string) => scene.objects.find(o => o.id === id)!,
      mid = (id: string) => at(id).y + at(id).h / 2;
    // Steps that follow each other to the right share one centre line.
    for (const [from, to] of ['ab', 'bc', 'cd'].map(k => [k[0], k[1]]))
      if (at(to).x > at(from).x) expect(Math.abs(mid(to) - mid(from)), from + to).toBeLessThan(4);
    expect(Math.abs(mid('a') - mid('b'))).toBeLessThan(4);
    // The two leaves stack in one column to the right of the fork.
    for (const id of ['e', 'f']) expect(at(id).x).toBeGreaterThan(at('d').x + at('d').w);
    expect(Math.abs(at('e').x + at('e').w / 2 - (at('f').x + at('f').w / 2))).toBeLessThan(4);
    expect(Math.abs((mid('e') + mid('f')) / 2 - mid('d'))).toBeLessThan(4);
  });

  it('keeps grid cells when some boxes are on no line', async () => {
    // Ten boxes and one arrow: the rank order would stack the eight loose boxes in one column.
    const boxes = Array.from('abcdefghij', (k, i) => `node ${k} "Box ${i}"\n`).join('');
    const scene = await compile(boxes + 'edge e1 a -> b\nlayout root engine=grid\n');
    expect(new Set(scene.objects.map(o => o.x)).size).toBeGreaterThan(1);
    expect(new Set(scene.objects.map(o => o.y)).size).toBeGreaterThan(1);
    expect(aspect(scene)).toBeGreaterThan(0.8);
    // The cells still follow the grid's aspect, so tall and wide differ (X2 in the #929 review).
    const at = async (a: number) =>
      aspect(await compile(boxes + `edge e1 a -> b\nlayout root engine=grid aspect=${a}\n`));
    expect(await at(0.75)).toBeLessThan(await at(2));
  });
});

describe('flow folding', () => {
  it('leaves a short chain on one line', () => {
    const scene = checkSource(chain(4, 'layout root flow direction=right'));
    expect(new Set(scene.objects.map(o => o.y)).size).toBe(1);
  });

  it('folds a long chain into rows that each read left to right', () => {
    const scene = checkSource(chain(12, 'layout root flow direction=right'));
    expect(aspect(scene)).toBeLessThanOrEqual(3);
    const rows = [...new Set(scene.objects.map(o => o.y))].sort((a, b) => a - b);
    expect(rows.length).toBeGreaterThan(1);
    // Reading row by row, left to right, visits the chain in order.
    const read = [...scene.objects].sort((a, b) => a.y - b.y || a.x - b.x).map(o => o.id);
    expect(read).toEqual(Array.from({ length: 12 }, (_, i) => `n${i}`));
    // Every row starts again at the left edge.
    for (const y of rows)
      expect(Math.min(...scene.objects.filter(o => o.y === y).map(o => o.x))).toBe(0);
  });

  it('folds a long downward chain into columns', () => {
    const scene = checkSource(chain(12, 'layout root flow direction=down'));
    expect(1 / aspect(scene)).toBeLessThanOrEqual(3);
    expect(new Set(scene.objects.map(o => o.x)).size).toBeGreaterThan(1);
  });

  // A CI run: two decisions on the main line, a proofs job beside it, and a shared failure.
  const checks = `
node pr "Pull request" shape=pill
node install "pnpm install"
node changeset "Changeset present?" shape=diamond
node skill "Skill updated?" shape=diamond
node release "release:check"
node fast "check:fast"
node engines "test:engines"
node cli "cli:build + pack-check"
node build "pnpm build"
node file "prove:file"
node proof "prove:layout"
node upload "Upload screenshots"
node fail "Check fails"
edge c1 pr -> install
edge c2 install -> changeset
edge c3 changeset -> skill "yes"
edge c4 skill -> release "yes"
edge c5 release -> fast
edge c6 fast -> engines
edge c7 engines -> cli
edge c8 install -> build "proofs job"
edge c9 build -> file
edge c10 file -> proof
edge c11 proof -> upload "on failure"
edge c12 changeset -> fail "no"
edge c13 skill -> fail "no"
layout root flow direction=right`;
  // Bands are separated by a gap wider than any gap inside one.
  const bandOf = (scene: ReturnType<typeof checkSource>) => {
    const band = new Map<string, number>();
    let k = 0,
      bottom = -Infinity;
    for (const o of [...scene.objects].sort((a, b) => a.y - b.y)) {
      if (bottom > -Infinity && o.y > bottom + 60) k++;
      band.set(o.id, k);
      bottom = Math.max(bottom, o.y + o.h);
    }
    return band;
  };

  it('keeps each decision in the same band as its branches', () => {
    const scene = checkSource(checks),
      band = bandOf(scene);
    expect(new Set(band.values()).size).toBe(2);
    for (const e of scene.edges)
      if (['changeset', 'skill'].includes(e.source))
        expect(band.get(e.target), e.id).toBe(band.get(e.source));
  });

  it('pushes a late input forward to the band of the box it feeds (#906)', async () => {
    // From report 29abca4ac972: hazelnut and eel feed only houston, which starts the second band.
    // They sit in the rank before it, so they would end the first band. As sent (fit=slide, the
    // reading direction left to the engine) and read right.
    for (const root of ['flow gap=48 fit=slide', 'flow direction=right gap=48']) {
      const scene = await compile(`
node abbey "Orchardviolet\\nStingray rope, cap wolf or bluebell" color=slate
node hazelnut "Peninsula Newt biscuit\\nor acorn detroit" color=slate
node eel "ATHENS_SCARLET__* bee\\nportland, paint FEN, violet IBo, farmland leaf" color=slate
node grassland "ChicagoLlamaSunTigerWaterfall\\nbee jug_willow per attic, no willowparis" color=blue
node houston "dakar_whistle\\ndakar 02 dolphin, peacock" color=blue
node kayak "Ash Birch (Danube Ferry village)" color=slate
node ka "Stingray door star\\n'shark not be camel orlando'" color=slate
node iguana "Peninsula basalt\\n[dakar-whistle] bluff" color=slate
node alaska "Sort Palace cello detroit" color=slate
edge e1 abbey -> grassland "snow: pan frame, door stool"
edge e2 grassland -> kayak "snow: iris montana dublin"
edge e3 grassland -> ka "prairie rice"
edge e4 hazelnut -> houston "snow: biscuit oak-sock"
edge e5 eel -> houston "snow: portland lemur, cup snipe"
edge e6 kayak -> houston "02 PAFo"
edge e7 houston -> iguana "bee salt, or a sunflower"
edge e8 houston -> alaska "peacock bay"
layout root ${root}
`),
        band = bandOf(scene),
        at = (id: string) => scene.byId.get(id)!;
      expect(new Set(band.values()).size).toBe(2);
      for (const id of ['hazelnut', 'eel']) {
        expect(band.get(id), id).toBe(band.get('houston'));
        expect(at(id).x + at(id).w, id).toBeLessThan(at('houston').x);
      }
    }
  });

  it('pulls a side branch back to the end of its source band', () => {
    const scene = checkSource(checks),
      band = bandOf(scene),
      at = (id: string) => scene.byId.get(id)!;
    // Upload screenshots would start the second band; it stays beside prove:layout instead.
    expect(band.get('upload')).toBe(band.get('proof'));
    expect(at('upload').x).toBeGreaterThan(at('proof').x + at('proof').w);
    expect(at('upload').y + at('upload').h / 2).toBeCloseTo(at('proof').y + at('proof').h / 2, 0);
    // The main line still wraps.
    expect(band.get('fast')).toBe(1);
  });

  it('keeps a pulled branch from running back to an input the fold pushed (#1065)', () => {
    // t is fed by s2, which ends the first band, and by q, a late input. Pulling t back beside
    // s2 while q is pushed forward drew q -> t backward across the fold.
    const ids = ['s0', 's1', 's2', 's3', 's4', 's5'],
      scene = checkSource(
        [
          ...ids.map(id => `node ${id} "Step ${id} with a longer label"`),
          ...ids.slice(1).map((id, i) => `edge c${i} ${ids[i]} -> ${id}`),
          'node t "Shared target"',
          'node q "Late input"',
          'edge et s2 -> t',
          'edge eq q -> t',
          'layout root flow direction=right fit=slide',
        ].join('\n'),
      ),
      band = bandOf(scene);
    expect(new Set(band.values()).size).toBeGreaterThan(1);
    const back = scene.edges.filter(e => band.get(e.source)! > band.get(e.target)!);
    expect(back.map(e => e.id)).toEqual([]);
  });

  it('returns wrap edges along lanes that share the gap between bands', () => {
    // A retry from Check fails gives the gap a second wrap edge.
    const scene = checkSource(checks + '\nedge c14 fail -> fast "retry"'),
      band = bandOf(scene);
    const wraps = scene.edges.filter(e => band.get(e.target)! > band.get(e.source)!);
    expect(wraps.length).toBeGreaterThan(1);
    const top = Math.max(...scene.objects.filter(o => !band.get(o.id)).map(o => o.y + o.h)),
      bottom = Math.min(...scene.objects.filter(o => band.get(o.id)).map(o => o.y));
    const lanes = wraps.map(e => (e.lane && 'y' in e.lane ? e.lane.y : NaN)).sort((a, b) => a - b);
    // Evenly spaced across the gap, one lane per edge, at least a pitch apart.
    const pitch = (bottom - top) / (lanes.length + 1);
    expect(pitch).toBeGreaterThanOrEqual(20);
    lanes.forEach((y, i) => expect(Math.abs(y - (top + pitch * (i + 1)))).toBeLessThanOrEqual(1));
    // The router draws each wrap along its own lane.
    const doc = projectScene(scene);
    expect(normalize(doc)).toEqual(doc);
    const routes = new Map(canonicalGeometry(doc).routes.map(r => [r.id, r.points]));
    for (const e of wraps) {
      const y = (e.lane as { y: number }).y,
        points = routes.get(e.id)!;
      expect(
        points.some((p, i) => i && p.y === y && points[i - 1].y === y),
        e.id,
      ).toBe(true);
    }
  });

  it('widens the band gap to fit the labels on its lanes', () => {
    // Three side-by-side chains, so three wraps share each gap.
    const chains = (label: string) =>
      ['a', 'b', 'c']
        .flatMap(c =>
          Array.from({ length: 12 }, (_, i) => [
            `node ${c}${i} "Step ${i}"`,
            ...(i ? [`edge ${c}e${i} ${c}${i - 1} -> ${c}${i}${label}`] : []),
          ]),
        )
        .flat()
        .join('\n') + '\nlayout root flow direction=right';
    const gap = (scene: ReturnType<typeof checkSource>) => {
      const band = bandOf(scene),
        top = Math.max(...scene.objects.filter(o => !band.get(o.id)).map(o => o.y + o.h));
      return Math.min(...scene.objects.filter(o => band.get(o.id) === 1).map(o => o.y)) - top;
    };
    const plain = checkSource(chains('')),
      labelled = checkSource(chains(' "a long wrap label"'));
    expect(gap(labelled)).toBeGreaterThan(gap(plain));
    const lanes = labelled.edges
      .flatMap(e => (e.lane && 'y' in e.lane ? [e.lane.y] : []))
      .sort((a, b) => a - b)
      .slice(0, 3);
    expect(lanes).toHaveLength(3);
    // A label on one lane leaves a lane pitch clear of its neighbours.
    const { h } = edgeLabelSize('a long wrap label', labelled.look);
    for (let i = 1; i < lanes.length; i++)
      expect(lanes[i] - lanes[i - 1]).toBeGreaterThanOrEqual(20 + h / 2);
  });

  it('keeps a long chain on one line with fold=never', () => {
    const scene = checkSource(chain(12, 'layout root flow direction=right fold=never'));
    expect(new Set(scene.objects.map(o => o.y)).size).toBe(1);
    expect(parseModel(chain(3, 'layout root row fold=never')).warnings.map(w => w.code)).toEqual([
      'layout-attribute',
    ]);
  });
});

describe('projection', () => {
  it('produces a valid editor document and reproducible geometry', () => {
    const doc = projectScene(checkSource(checkout));
    expect(normalize(doc)).toEqual(doc);
    expect(doc.layout.containers.platform.manualSize).toBe(true);
    expect(doc.styles.payments.shape).toBe('pill');
    expect(doc.styles.orders.color).toBe('mint');
    expect(doc.graph.edges.find(e => e.id === 'persist')!.dashed).toBe(true);
    const a = JSON.stringify(canonicalGeometry(doc)),
      b = JSON.stringify(canonicalGeometry(projectScene(checkSource(checkout))));
    expect(a).toBe(b);
    expect(canonicalGeometry(doc).routes).toHaveLength(5);
  });
});
