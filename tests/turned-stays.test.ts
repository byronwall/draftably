import { describe, expect, it } from 'vitest';
import { compile, type Scene } from '../src/dsl/compile';
import { projectScene } from '../src/dsl/project';
import { staleLines } from '../src/dsl/stale';
import { printSource, readSource } from '../src/dsl/syntax';
import { translateEdit } from '../src/dsl/translate';

const boxes = [
  'diagram "Checkout" version=1',
  'node cart "Cart"',
  'node ship "Shipping details"',
  'node pay "Payment"',
  'node work "Processing" shape=diamond',
  'node done "Order confirmed" shape=pill',
  'edge e1 cart -> ship "checkout"',
  'edge e2 ship -> pay "continue"',
  'edge e3 pay -> work "pay"',
  'edge e4 work -> done "approved"',
  'edge e5 work -> pay "declined"',
  'edge e6 ship -> cart "back"',
];
const file = (layout: string) => [...boxes, `layout root ${layout}`, ''].join('\n');
const places = (s: Scene) => s.objects.map(o => [o.id, o.x, o.y]);
const stale = (s: Scene) =>
  s.diagnostics.some(d => d.code === 'stale-stay' || d.code === 'turned-stay');

/** Drag boxes by an offset, as the Editor saves it. */
async function drag(text: string, by: Record<string, [number, number]>) {
  const scene = await compile(text),
    before = projectScene(scene),
    after = structuredClone(before);
  for (const [id, [dx, dy]] of Object.entries(by)) {
    after.layout.nodes[id].x += dx;
    after.layout.nodes[id].y += dy;
  }
  const source = readSource(text);
  translateEdit({
    source,
    scene,
    before,
    after,
    label: 'Move objects',
    selection: Object.keys(by),
  });
  return printSource(source);
}

describe('positions saved before a direction change', () => {
  for (const [was, now] of [
    ['flow direction=down', 'flow direction=right'],
    ['flow direction=right', 'flow direction=down'],
    ['column', 'row'],
    ['engine=layered direction=down', 'engine=layered direction=right'],
  ])
    it(`draws ${now} as if never dragged, after a drag in ${was}`, async () => {
      const dragged = await drag(file(was), { ship: [180, 0] });
      expect(dragged).toMatch(/^stay pay /m);
      expect(stale(await compile(dragged))).toBe(false);
      const turned = await compile(dragged.replace(`root ${was}`, `root ${now}`));
      expect(places(turned)).toEqual(places(await compile(file(now))));
      expect(stale(turned)).toBe(true);
      const saved = dragged
        .split('\n')
        .flatMap((l, i) => (/^(stay|nudge|near) /.test(l) ? [i + 1] : []));
      expect([...staleLines(turned)].sort((a, b) => a - b)).toEqual(saved);
    });

  it('saves a new drag after the turn', async () => {
    const turned = (await drag(file('flow direction=down'), { ship: [180, 0] })).replace(
      'direction=down',
      'direction=right',
    );
    const was = await compile(turned),
      now = await compile(await drag(turned, { ship: [0, 120] }));
    expect(stale(now)).toBe(false);
    const moved = now.byId.get('ship')!.y - was.byId.get('ship')!.y;
    expect(moved).toBe(120);
    for (const id of ['cart', 'pay', 'work', 'done'])
      expect([id, now.byId.get(id)!.x]).toEqual([id, was.byId.get(id)!.x]);
  });

  it('keeps a column made by hand in a rightward flow', async () => {
    const text = `${file('flow direction=right')}stay cart x=0 y=0\nstay ship x=0 y=140\nstay pay x=0 y=300\nstay work x=20 y=420\nstay done x=0 y=640\n`,
      scene = await compile(text);
    expect(stale(scene)).toBe(false);
    expect(scene.byId.get('pay')!.y).toBe(300);
  });
});
