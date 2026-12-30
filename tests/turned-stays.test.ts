import { describe, expect, it } from 'vitest';
import { compile, type Scene } from '../src/dsl/compile';
import { projectScene } from '../src/dsl/project';
import { staleLines } from '../src/dsl/stale';
import { printSource, readSource } from '../src/dsl/syntax';
import { layoutDeck, parseDeck } from '../src/dsl/slides';
import { keepDropped, reflowGroup, translateEdit } from '../src/dsl/translate';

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

  it('holds again when the direction changes back', async () => {
    const dragged = await drag(file('flow direction=down'), { ship: [180, 0] }),
      back = dragged
        .replace('root flow direction=down', 'root flow direction=right')
        .replace('root flow direction=right', 'root flow direction=down');
    expect(places(await compile(back))).toEqual(places(await compile(dragged)));
  });

  const chain = (n: number, layout: string) =>
    [
      'diagram "Chain" version=1',
      ...Array.from({ length: n }, (_, i) => `node n${i} "Box ${i}"`),
      ...Array.from({ length: n - 1 }, (_, i) => `edge e${i} n${i} -> n${i + 1}`),
      `layout root ${layout}`,
      '',
    ].join('\n');
  const turn = (text: string) => text.replace('direction=down', 'direction=right');

  it.each([
    ['two boxes', chain(2, 'flow direction=down'), { n1: [60, 0] }, (t: string) => t],
    [
      'two of three boxes',
      chain(3, 'flow direction=down'),
      { n0: [60, 0], n1: [60, 0] },
      (t: string) => t,
    ],
    [
      'fit= with a direction',
      chain(4, 'flow direction=down fit=slide'),
      { n1: [60, 0] },
      (t: string) => t,
    ],
    [
      'a label changed after the drag',
      chain(4, 'flow direction=down'),
      { n1: [60, 0] },
      (t: string) => t.replace('"Box 2"', '"A much longer label than before"'),
    ],
  ] as const)('lets go of a drag of %s', async (_, text, by, then) => {
    const dragged = await drag(text, by as never);
    expect(places(await compile(then(turn(dragged))))).toEqual(
      places(await compile(then(turn(text)))),
    );
  });

  it('lets go inside a group that the root engine arranges', async () => {
    const text = [
      'diagram "Groups" version=1',
      'group g "Group"',
      ...['a', 'b', 'c'].map(id => `node ${id} "${id}" in=g`),
      'node d "d"',
      'edge e1 a -> b',
      'edge e2 b -> c',
      'edge e3 c -> d',
      'layout root engine=layered direction=down',
      '',
    ].join('\n');
    const dragged = await drag(text, { b: [90, 0] });
    expect(dragged).toMatch(/^stay a .*when=down$/m);
    expect(places(await compile(turn(dragged)))).toEqual(places(await compile(turn(text))));
  });

  it('keeps a position the author wrote, beside ignored ones', async () => {
    const turned = turn(await drag(chain(4, 'flow direction=down'), { n1: [60, 0] })),
      text = `${turned}node key "Legend"\nnear key n3 side=below gap=60\n`,
      scene = await compile(text);
    expect(scene.byId.get('key')!.x).toBe(scene.byId.get('n3')!.x);
    const near = text.split('\n').findIndex(l => l.startsWith('near key')) + 1;
    expect(staleLines(scene).has(near)).toBe(false);
    expect(await drag(text, { n2: [0, 90] })).toContain('near key n3 side=below gap=60\n');
  });

  it('keeps a drag when a new connection makes it match the other direction', async () => {
    const fork = (more: string) =>
      `diagram "Fork" version=1\nnode v "V"\nnode s "S"\nnode f "F"\nedge e1 v -> f\n${more}layout root flow direction=right\n`;
    const dragged = await drag(fork(''), { f: [100, 0] }),
      scene = await compile(dragged.replace('layout root', 'edge e2 v -> s\nlayout root'));
    expect(staleLines(scene).size).toBe(0);
  });

  it('lets go on a slide too', async () => {
    const deck = (text: string) =>
        text.replace('diagram "Chain" version=1', 'deck "D"\npage 16:9\nslide s "S"'),
      drawn = async (text: string) => {
        const [slide] = (await layoutDeck(parseDeck(deck(text)))).slides;
        return slide.blocks.flatMap(b => (b.kind === 'diagram' ? [places(b.scene)] : []));
      };
    const text = chain(4, 'flow direction=down'),
      clean = await drawn(turn(text));
    expect(clean).toHaveLength(1);
    expect(await drawn(turn(await drag(text, { n1: [60, 0] })))).toEqual(clean);
  });

  it('keeps when= on an exact drop, and writes it when a group reflows', async () => {
    const dropped = readSource(await drag(chain(3, 'flow direction=down'), { n1: [60, 0] }));
    keepDropped(dropped, [{ id: 'n1', x: 61, y: 84, local: { x: 61, y: 84 } }]);
    expect(printSource(dropped)).toMatch(/^stay n1 x=61 y=84 when=down$/m);
    const text = `${chain(2, 'flow direction=down')}group g "G"\nnode a "A" in=g\n`,
      source = readSource(text);
    reflowGroup(source, await compile(text), 'g');
    expect(printSource(source)).toMatch(/^stay n0 .* when=down$/m);
  });

  it('writes no when= where fit= picks the direction', async () => {
    expect(await drag(chain(4, 'flow fit=slide'), { n1: [0, 60] })).not.toContain('when=');
  });

  it('keeps a column made by hand in a rightward flow', async () => {
    const text = `${file('flow direction=right')}stay cart x=0 y=0\nstay ship x=0 y=140\nstay pay x=0 y=300\nstay work x=20 y=420\nstay done x=0 y=640\n`,
      scene = await compile(text);
    expect(stale(scene)).toBe(false);
    expect(scene.byId.get('pay')!.y).toBe(300);
  });
});
