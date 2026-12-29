import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { compileWithout, hintMoves, sceneConflicts } from '../src/dsl/conflicts';
import { handPlacements } from '../src/dsl/layout-edits';

const conflicts = async (lines: string[]) =>
  sceneConflicts(await compile(['diagram "Conflicts" version=1', ...lines].join('\n')));

describe('drawing conflicts', () => {
  it('blames the pin that boxes a line in, with new coordinates', async () => {
    // Pins close the target in on every side; the way in runs through w.
    const found = await conflicts([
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
    const hit = found.find(d => d.code === 'edge-through-node')!;
    expect(hit.ids).toEqual(['go', 'w']);
    expect(hit.line).toBe(13);
    expect(hit.message).toMatch(/Remove the pin on line 13, or change it to x=230 y=\d+\./);
  });

  it('lets a set side with no clear path give way, and says so', async () => {
    // Under the group's title there is no room above b to turn into its top.
    const lines = [
      'group g "Azure"',
      'node a "Admin" in=g',
      'node b "Vault" in=g',
      'edge s a -> b "Secrets" from=bottom to=top',
    ];
    const row = await conflicts([...lines, 'layout g row']);
    expect(row.map(d => d.code)).toEqual(['side-ignored']);
    expect(row[0]).toMatchObject({ ids: ['s'], line: 5 });
    // The bottom of a is clear, so only the top of b gives way.
    expect(row[0].message).toContain('no clear path with to=top, so it enters by the left');
    // Stacked, the same sides are clear and stay.
    expect(await conflicts([...lines, 'layout g column'])).toEqual([]);
  });

  it('reports a pinned box on another scope’s member', async () => {
    const found = await conflicts([
      'group g "Payments"',
      'node a "Charge" in=g',
      'node x "Ledger"',
      'pin g x=200 y=100',
      'pin x x=230 y=150',
    ]);
    const overlap = found.find(d => d.code === 'node-overlap')!;
    expect(overlap.ids).toEqual(['a', 'x']);
    expect(overlap.line).toBe(6);
  });

  it('measures how far a refinement moved its target', async () => {
    const source = [
      'diagram "Moves" version=1',
      'node a "A"',
      'node b "B"',
      'edge e a -> b',
      'pin b x=300 y=200',
    ].join('\n');
    const { rows } = await hintMoves(source, await compile(source));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'b', hint: 'pin', line: 5, final: { x: 300, y: 200 } });
    expect(rows[0].delta).toBeGreaterThan(100);
  });

  it('puts the editor ghost of a box placed by hand where releasing it moves the box', async () => {
    // Three boxes dragged in examples/checkout.draft, as the editor writes them.
    const base = fs.readFileSync('examples/checkout.draft', 'utf8') + '\n# Layout refinements\n',
      lines = ['stay web x=-24 y=18', 'stay orders x=12 y=-30', 'stay db x=40 y=26'],
      ghostOf = async (source: string, id: string) => {
        const held = handPlacements(await compile(source), 'root');
        const o = (await compileWithout(source, new Set(held.get(id)))).byId.get(id)!;
        return { x: o.x, y: o.y };
      };
    // With one placement, the ghost is the raw position `check --hints` reports.
    for (const line of lines) {
      const source = base + line + '\n',
        id = line.split(' ')[1],
        { rows } = await hintMoves(source, await compile(source));
      expect(await ghostOf(source, id)).toEqual(rows[0].raw);
    }
    // With three, it is where Release puts that box while the others stay placed. The others
    // still push it, so it can differ from `check --hints`, which drops every refinement.
    const source = base + lines.join('\n') + '\n';
    for (const line of lines) {
      const id = line.split(' ')[1],
        released = (await compile(source.replace(line + '\n', ''))).byId.get(id)!;
      expect(await ghostOf(source, id)).toEqual({ x: released.x, y: released.y });
    }
  });

  it('lets lines cross a soft group, which draws a tint and not a box', async () => {
    // The connection into cart_1 crosses where cart_deploy's title would sit as a box.
    const source = fs
      .readFileSync('examples/kubernetes-cluster.draft', 'utf8')
      .replace('group cart_deploy "deploy: cart" in=ns_shop', '$& frame=soft');
    expect(sceneConflicts(await compile(source))).toEqual([]);
  });
});
