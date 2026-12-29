import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ExplorerLab } from '../src/engines/explorer-engine';
import { compile } from '../src/dsl/compile';
import { sceneConflicts } from '../src/dsl/conflicts';
import { moves } from '../src/cli/moves';
import {
  applyEdits,
  autoVariants,
  draw,
  grid,
  improves,
  neighbors,
  parseTry,
  shapeOf,
  sweep,
  vary,
  type Edit,
  type Metrics,
} from '../src/cli/variants';

const SOURCE = `diagram "Orders"

# Intake
group intake "Intake" color=blue
node web "Web" in=intake
node api "API" in=intake
node queue "Queue"
node worker "Worker"
node db "Database"

edge a web -> api
edge b api -> queue
edge c queue -> worker
edge d worker -> db
edge e api -> db

layout root flow gap=48 # keep this note
stay worker x=400 y=0
`;

const auto = async (lines: string[]) => {
  const scene = await compile(['diagram "Auto" version=1', ...lines].join('\n'));
  return autoVariants(scene, sceneConflicts(scene));
};

describe('vary', () => {
  it('changes only the layout line it names and keeps comments and refinements', () => {
    const { source, changes } = applyEdits(SOURCE, [
      { kind: 'layout', scope: 'root', attrs: { engine: 'layered', direction: 'down' } },
    ]);
    expect(changes).toEqual([
      {
        line: 17,
        before: 'layout root flow gap=48 # keep this note',
        after: 'layout root engine=layered direction=down # keep this note',
      },
    ]);
    const before = SOURCE.split('\n'),
      after = source.split('\n');
    expect(after.filter((l, i) => l !== before[i])).toEqual([changes[0].after]);
  });

  it('drops fit= only from a line it changes', () => {
    const file = 'node a "A"\nlayout root flow direction=right fit=slide\n';
    const set = (direction: string) =>
      applyEdits(file, [{ kind: 'layout', scope: 'root', attrs: { direction } }]).source;
    expect(set('right')).toBe(file);
    expect(set('down')).toContain('layout root flow direction=down\n');
  });

  it('adds a routing line after the layout lines', () => {
    const { source, changes } = applyEdits(SOURCE, [
      { kind: 'routing', attrs: { 'crossing-penalty': '900' } },
    ]);
    expect(changes).toEqual([{ line: 0, after: 'routing crossing-penalty=900' }]);
    expect(source.split('\n')[17]).toBe('routing crossing-penalty=900');
  });

  it('gives the same variants twice and never recommends one worse than the file', async () => {
    const a = await vary(SOURCE),
      b = await vary(SOURCE);
    const strip = (r: typeof a) =>
      r.variants.map(({ id, title, edits, metrics }) => ({ id, title, edits, metrics }));
    expect(strip(a)).toEqual(strip(b));
    expect(a.variants.length).toBeLessThanOrEqual(5);
    expect(a.variants[0].id).toBe('v0');
    const pick = a.variants.find(v => v.id === a.recommended)!;
    if (pick.id !== 'v0') expect(improves(pick.metrics!, a.variants[0].metrics!)).toBe(true);
  });

  it('takes --try steps from the viewer Compare parameters', () => {
    expect(parseTry('rank-gap').values).toEqual(
      ExplorerLab.layoutParams.rankGap.values.map(String),
    );
    expect(parseTry('edge-gap').values).toEqual(ExplorerLab.routeParams.edgeGap.values.map(String));
    expect(() => parseTry('rank-gap=999')).toThrow('use 12 to 220');
  });

  it('sweeps direction on a file with no layout line', async () => {
    const result = await vary('node a "A"\nnode b "B"\nedge e a -> b\n', {
      axes: [parseTry('direction')],
    });
    expect(result.failed).toEqual([]);
    expect(result.drawn.get('v2')!.source).toContain('layout root flow direction=down');
  });

  it('does not call a cell marker an overlap', async () => {
    const scene = await compile(
      `group req "Request"
layout req cells
node a "First part" in=req
node cp "cache point" in=req shape=marker
node b "Second part" in=req`,
    );
    expect(sceneConflicts(scene)).toEqual([]);
  });

  it('gives a built-in recipe an engine when a sweep sets an engine setting', async () => {
    const shape = shapeOf(await compile(SOURCE));
    const [first] = sweep(shape, [parseTry('rank-gap=52'), parseTry('crossing-penalty=900')]);
    expect(first.edits).toEqual([
      { kind: 'layout', scope: 'root', attrs: { engine: 'compound-flow', 'rank-gap': '52' } },
      { kind: 'routing', attrs: { 'crossing-penalty': '900' } },
    ]);
    expect(() => sweep(shape, [parseTry('engine'), parseTry('direction')])).toThrow('12 or fewer');
  });

  it('tries engines on a lanes root and keeps the lanes as v0', async () => {
    const shape = shapeOf(await compile(fs.readFileSync('examples/support-lanes.draft', 'utf8')));
    expect(shape.fixed).toBe('lanes');
    expect(grid(shape).length).toBe(6);
    expect(sweep(shape, [parseTry('engine=layered,flow')]).length).toBe(2);
    const seq = shapeOf(
      await compile(
        'diagram "S"\nnode a "A"\nnode b "B"\nedge e a -> b "go"\nlayout root sequence',
      ),
    );
    expect(() => grid(seq)).toThrow('--grid varies engines');
  });

  it('stops at --budget, keeps v0 and reports what it skipped', async () => {
    const seen: string[] = [];
    let elapsed = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => elapsed);
    try {
      const result = await vary(SOURCE, {
        grid: true,
        budget: 0,
        progress: d => {
          seen.push(d.title);
          elapsed = 1;
        },
      });
      expect(result.variants.map(v => v.id)).toEqual(['v0', 'v1']);
      expect(result.skipped).toBe(5);
      expect(seen).toEqual([result.variants[1].title]);

      // Time that runs out during the search for moves leaves that search untried.
      elapsed = 0;
      const cut = await vary(SOURCE, {
        budget: 0,
        progress: (_, left) => {
          if (!left) elapsed = 1;
        },
      });
      expect(cut.skipped).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('lets --fit trade area for the target shape, never crossings', () => {
    const m = (width: number, height: number, crossings = 0): Metrics => ({
      width,
      height,
      crossings,
      bends: 0,
      length: 0,
      warnings: 0,
      faults: 0,
      conflicts: 0,
      pairs: 0,
      strays: 0,
      backward: 0,
      tight: 0,
      moved: 0,
    });
    const tall = m(700, 1000);
    expect(improves(m(1200, 700), tall)).toBe(false);
    expect(improves(m(1200, 700), tall, 'slide')).toBe(true);
    expect(improves(m(1200, 700, 1), tall, 'slide')).toBe(false);
    // Sprawl: the right shape, but three times the room. Clearing a fault does not buy it either.
    expect(improves(m(1800, 1000), m(900, 600), 'slide')).toBe(false);
    expect(improves(m(1800, 1000), { ...m(900, 600), faults: 1 }, 'slide')).toBe(false);
    // Four stranded boxes cleared do not buy one new conflict, or one more crossing pair.
    const far = { ...m(900, 600), faults: 4 };
    expect(improves({ ...m(900, 600), faults: 1, conflicts: 1 }, far)).toBe(false);
    expect(improves({ ...m(900, 600), pairs: 1 }, far)).toBe(false);
  });

  it('prefers straight lines and a much tighter drawing over a closer --fit shape', () => {
    const m = (width: number, height: number, bends = 0, length = 600): Metrics => ({
      width,
      height,
      crossings: 0,
      bends,
      length,
      warnings: 0,
      faults: 0,
      conflicts: 0,
      pairs: 0,
      strays: 0,
      backward: 0,
      tight: 0,
      moved: 0,
    });
    // A chain that loses its dogleg turns tall: still better for a slide (#601).
    expect(improves(m(392, 580, 0), m(918, 389, 2), 'slide')).toBe(true);
    expect(improves(m(392, 580, 1), m(918, 389, 2), 'slide')).toBe(false);
    // A fifth smaller with shorter lines, a little squarer (#592).
    expect(improves(m(768, 744, 4, 618), m(921, 782, 4, 817), 'slide')).toBe(true);
    expect(improves(m(768, 744, 4, 900), m(921, 782, 4, 817), 'slide')).toBe(false);
  });

  it('searches around a variant while keeping its own edits', async () => {
    const shape = shapeOf(await compile(SOURCE));
    const pick = [
      { kind: 'layout' as const, scope: 'root', attrs: { engine: 'layered', 'rank-gap': '52' } },
    ];
    const list = neighbors(shape, { id: 'v2', edits: pick });
    expect(list[0]).toEqual({ edits: pick, why: 'the earlier v2 as it was' });
    const attrs = (e: Edit) => ('attrs' in e ? e.attrs : {});
    expect(list.map(n => attrs(n.edits[0])['rank-gap'])).toContain('88');
    expect(list.map(n => attrs(n.edits[0])['rank-gap'])).toContain('28');
    for (const n of list) expect(attrs(n.edits[0]).engine).toBe('layered');
  });

  it('drops the refinement check blames for a conflict', async () => {
    const found = await auto([
      'node src "Source"',
      'node dst "Target"',
      'node n "North"',
      'node s "South"',
      'node e "East"',
      'node w "West"',
      'edge go src -> dst',
      'pin src x=0 y=200',
      'pin dst x=400 y=200',
      'pin n x=400 y=140',
      'pin s x=400 y=260',
      'pin w x=230 y=200',
      'pin e x=570 y=200',
    ]);
    expect(found[0].edits).toEqual([{ kind: 'drop', line: 13 }]);
  });

  it('softens groups that have no layout or position of their own', async () => {
    const found = await auto([
      'group big "Platform"',
      'group a "A" in=big',
      'node a1 "A1" in=a',
      'node a2 "A2" in=a',
      'group b "B" in=big',
      'node b1 "B1" in=b',
      'node x "Outside"',
      'edge e1 a1 -> a2',
      'edge e2 a2 -> b1',
      'edge e3 b1 -> x',
      'layout b column gap=20',
    ]);
    // `big` holds most of the drawing and `b` has its own layout line.
    expect(found.map(f => f.edits)).toEqual([
      [{ kind: 'group', id: 'a', attrs: { frame: 'soft' } }],
    ]);
  });

  it('straightens a chain through groups, and offers it on one line (#601)', async () => {
    const source = fs.readFileSync(
      'docs/intent/diagram-quality/issues/i601-straight-chain/v0.draft',
      'utf8',
    );
    const result = await vary(source, { fit: 'slide' });
    const [v0, v1] = result.variants;
    expect(result.variants.map(v => v.title)).toContain('compound-flow right');
    expect(result.recommended).toBe('v1');
    expect(v1.metrics!.bends).toBe(0);
    expect(v0.metrics!.bends).toBeGreaterThan(1);
    expect(v1.metrics!.width).toBeLessThanOrEqual(v0.metrics!.width);
  });

  it('recommends a tight drawing for two groups feeding one (#592)', async () => {
    // The loose drawing of #592 was 921x782 with 817px of lines. Compound flow fixed it; since
    // the engine places recipe groups at their drawn size (#929), the file as written draws as
    // tight, so either may be the pick.
    const source = fs.readFileSync(
      'docs/intent/diagram-quality/issues/i592-two-groups-feed/v0.draft',
      'utf8',
    );
    const result = await vary(source, { fit: 'slide' });
    const pick = result.variants.find(v => v.id === result.recommended)!;
    expect(pick.metrics!.width * pick.metrics!.height).toBeLessThan(921 * 782 * 0.85);
    expect(pick.metrics!.length).toBeLessThan(817);
    expect(
      result.variants.some(v =>
        v.edits.some(e => 'attrs' in e && e.attrs.engine === 'compound-flow'),
      ),
    ).toBe(true);
  });

  it('offers cells for a group of boxes that no edge ends on', async () => {
    const lines = [
      'node a "Start"',
      'group done "Done"',
      'node k1 "One" in=done',
      'node k2 "Two" in=done',
      'node k3 "Three" in=done',
      'group busy "Busy"',
      'node b1 "One" in=busy',
      'node b2 "Two" in=busy',
      'node b3 "Three" in=busy',
      'edge e1 a -> done',
      'edge e2 a -> b1',
      'layout done row gap=16',
    ];
    const found = (await auto(lines)).filter(f => f.edits[0].kind === 'layout');
    // `busy` has an edge end in it, so only `done` packs.
    expect(found.map(f => f.edits)).toEqual([
      [{ kind: 'layout', scope: 'done', recipe: 'cells', attrs: { columns: '2' } }],
    ]);
    const { changes } = applyEdits(lines.join('\n'), found[0].edits);
    expect(changes).toEqual([
      { line: 12, before: 'layout done row gap=16', after: 'layout done cells columns=2' },
    ]);
  });

  it('offers compare panels for a marked file', async () => {
    const found = await auto(['node a "A"', '+node b "B"', '+edge e a -> b']);
    expect(found.map(f => f.edits)).toEqual([
      [{ kind: 'compare', attrs: { direction: 'right' } }],
      [{ kind: 'compare', attrs: { direction: 'down' } }],
    ]);
    const { source } = applyEdits('node a "A"\n+node b "B"\n', found[0].edits);
    expect(source).toContain('compare direction=right');
  });

  it('puts connected boxes side by side, and keeps what the author placed', async () => {
    // One long way round: `log` hangs off the first step but draws past the last one.
    const file = [
      'node a "Start"',
      'node b "Middle"',
      'node c "End"',
      'node log "Log"',
      'edge e1 a -> b',
      'edge e2 b -> c',
      'edge e3 c -> log',
      'edge e4 a -> log',
      'layout root flow direction=right',
    ];
    const list = async (lines: string[]) => {
      const { scene, routes } = await draw(lines.join('\n'));
      return moves(scene, routes).map(m => m.edit);
    };
    const near = (edits: Edit[], id: string) => edits.filter(e => e.kind === 'near' && e.id === id);
    const found = await list(file);
    // A target goes right of or below its source, never before it.
    expect(
      near(found, 'log')
        .map(e => e.kind === 'near' && `${e.side} ${e.ref}`)
        .sort(),
    ).toEqual(['below a', 'below c', 'right a', 'right c']);
    // `b` has something before it, so it does not move to `c`.
    expect(near(found, 'b').every(e => e.kind === 'near' && e.ref === 'a')).toBe(true);
    // The stated direction stays; an object with a position line, or in a soft group, stays put.
    expect(found.filter(e => e.kind === 'layout').map(e => e.attrs)).toEqual([
      { direction: 'right', fold: 'never' },
    ]);
    expect(near(await list([...file, 'stay log x=0 y=200']), 'log')).toEqual([]);
    const soft = file.map(l => (l.startsWith('node log') ? `${l} in=g` : l));
    expect(near(await list(['group g "G" frame=soft', ...soft]), 'log')).toEqual([]);

    const { source, changes } = applyEdits(file.join('\n'), near(found, 'log').slice(0, 1));
    expect(changes).toEqual([{ line: 0, after: expect.stringMatching(/^near log /) }]);
    expect((await compile(source)).diagnostics.filter(d => d.level === 'error')).toEqual([]);
  });

  it('puts a stated preference and an accepted shape before short lines', async () => {
    const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const lakehouse = await vary(read('examples/data-lakehouse.draft'), {
      prefer: 'fewer-crossings',
    });
    expect(lakehouse.variants[1].metrics!.crossings).toBe(
      Math.min(...lakehouse.variants.map(v => v.metrics!.crossings)),
    );
    // Straightening this chain gives a strip five times taller than it is wide.
    const issues = 'docs/intent/diagram-quality/issues';
    for (const file of [
      `${issues}/i1106-grid-long-chain/v0.draft`,
      'examples/order-lifecycle.draft',
    ]) {
      const { variants, recommended } = await vary(read(file), { fit: 'square' });
      const { width, height } = variants.find(v => v.id === recommended)!.metrics!;
      expect(width / height).toBeGreaterThan(1 / 1.5);
      expect(width / height).toBeLessThan(1.5);
    }
  });

  it('counts neighbors that crowd each other, in each group', async () => {
    const tight = async (gap: number) =>
      (
        await draw(
          `diagram "D"\ngroup g "G"\nnode a "A" in=g\nnode b "B" in=g\nnode c "C" in=g\nlayout g row gap=${gap}`,
        )
      ).metrics.tight;
    expect(await tight(15)).toBe(2);
    expect(await tight(16)).toBe(0);
  });

  it('adds up moves that make a drawing easier to follow', async () => {
    const source = fs.readFileSync(
      new URL('../examples/incident-response.draft', import.meta.url),
      'utf8',
    );
    const { variants, recommended } = await vary(source);
    const file = variants[0].metrics!,
      pick = variants.find(v => v.id === recommended)!;
    expect(pick.edits.length).toBeGreaterThan(1);
    expect(pick.edits.every(e => e.kind === 'near')).toBe(true);
    expect(pick.metrics!.length).toBeLessThan(file.length * 0.85);
    expect(pick.metrics!.bends).toBeLessThan(file.bends);
  });

  it('accepts a shape exactly at the limit for --fit', async () => {
    // Two thirds of the `wide` aspect, which a logarithm puts just past the limit.
    const { metrics, notes } = await draw(
      fs.readFileSync(
        new URL(
          '../docs/intent/diagram-quality/population/plan-viewer-7594c88295/v0.draft',
          import.meta.url,
        ),
        'utf8',
      ),
      { fit: 'wide' },
    );
    expect(metrics.height * 4).toBe(metrics.width * 3);
    expect(notes.filter(d => d.code === 'aspect')).toEqual([]);
  });

  it('counts a label that sits on its line as attached', async () => {
    const { metrics } = await draw(
      'diagram "D"\nnode a "A"\nnode b "B"\nedge e a -> b "a long label on it"\nlayout root flow direction=right',
    );
    expect(metrics.strays).toBe(0);
  });

  it('keeps the file when a variant only moves boxes or adds a defect', () => {
    const file: Metrics = {
      width: 1000,
      height: 600,
      crossings: 0,
      bends: 6,
      length: 2000,
      warnings: 0,
      faults: 0,
      conflicts: 0,
      pairs: 0,
      strays: 0,
      backward: 0,
      tight: 0,
      moved: 0,
    };
    expect(improves({ ...file, width: 990 }, file)).toBe(false);
    expect(improves({ ...file, length: 1900 }, file)).toBe(false);
    const short = { ...file, length: 1200 };
    expect(improves(short, file)).toBe(true);
    for (const defect of ['crossings', 'strays', 'backward', 'tight'] as const)
      expect(improves({ ...short, [defect]: 1 }, file)).toBe(false);
    // Shorter, but a strip too wide for a page.
    expect(improves({ ...short, width: 2000, height: 300 }, file)).toBe(false);
    expect(improves({ ...short, width: 2000, height: 300 }, file, 'slide')).toBe(false);
    // Shorter lines, but the drawing runs past one screen. `--fit page` asks for that.
    const tall = { ...short, width: 640, height: 940 };
    expect(improves(tall, file)).toBe(false);
    expect(improves(tall, file, 'page')).toBe(true);
    expect(improves({ ...tall, height: 840 }, file)).toBe(true);
  });
});
