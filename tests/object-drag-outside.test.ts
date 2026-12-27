// @vitest-environment jsdom
// #1164: another editor saves while this one holds an object drag. The drop was planned against
// the older revision, so it must not write over that change, and a cancel must not draw the older
// revision back over it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { rectUnion } from '../src/model/geometry';
import type { DiagramSession } from '../src/state/session';

vi.hoisted(() => {
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {} })) as never;
  HTMLCanvasElement.prototype.getContext = (() => ({
    measureText: (text: string) => ({ width: text.length * 7 }),
  })) as never;
});

afterEach(() => vi.unstubAllGlobals());

const lanes = readFileSync(path.join(__dirname, '../examples/support-lanes.draft'), 'utf8');
const plain = `diagram "Probe" version=1\nnode a "A"\nnode b "B"\nnode c "C"\n`;

const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 200 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};

/** Open a.draft with `source` from a fake file server; `push` is another editor's save. */
async function open(source: string) {
  const streams: EventTarget[] = [];
  vi.stubGlobal(
    'EventSource',
    class extends EventTarget {
      constructor() {
        super();
        streams.push(this);
      }
      close() {}
    },
  );
  const puts: string[] = [];
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PUT')
      return Response.json({ name: 'a.draft', path: '/a.draft', source, revision: 'a1' });
    puts.push(JSON.parse(String(init.body)).source);
    return Response.json({ revision: `mine${puts.length}` });
  });
  const s: DiagramSession = (await import('../src/state/session')).createDiagramSession();
  await s.openFileSession('a.draft');
  await settle(s);
  const push = async (next: string) => {
    streams
      .at(-1)!
      .dispatchEvent(
        new MessageEvent('source', { data: JSON.stringify({ source: next, revision: 'a2' }) }),
      );
    await settle(s);
  };
  const center = (id: string) => {
    const r = s.doc.layout.nodes[id];
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  };
  // The canvas handlers read the target's data, the client point and the button.
  const event = (id: string, p: { x: number; y: number }, altKey = false) => {
    const c = s.doc.camera,
      kind = s.doc.graph.groups.some(g => g.id === id) ? 'group' : 'node';
    return {
      target: {
        closest: (q: string) => (q === '[data-kind]' ? { dataset: { id, kind } } : null),
        getRootNode: () => document,
      },
      currentTarget: { setPointerCapture() {} },
      clientX: p.x * c.k + c.x,
      clientY: p.y * c.k + c.y,
      pointerId: 1,
      button: 0,
      altKey,
      preventDefault() {},
    } as unknown as PointerEvent;
  };
  /** Hold `id`, move it to `to`, and give back the release. */
  const grab = (id: string, to: { x: number; y: number }, altKey = false) => {
    s.onPointerDown(event(id, center(id), altKey));
    s.onPointerMove(event(id, to, altKey));
    return async () => {
      s.onPointerUp(event(id, to, altKey));
      await settle(s);
      await s.settleSave();
    };
  };
  return { s, puts, push, center, grab };
}

it('#1164: a box released after another editor saved does not write over that save', async () => {
  const { s, puts, push, center, grab } = await open(plain);
  const a = center('a');
  const release = grab('a', { x: a.x + 300, y: a.y + 200 });
  // Another editor pins A somewhere else while this one holds it.
  const theirs = `${plain}pin a x=40 y=400\n`;
  await push(theirs);
  await release();
  expect(puts).toEqual([]);
  expect(s.currentSource()).toBe(theirs);
  expect(s.doc.layout.nodes.a.y).toBe(s.fileScene()!.byId.get('a')!.y);
});

it('#1164: a lane step released after another editor reordered the lanes writes nothing', async () => {
  const { s, puts, push, center, grab } = await open(lanes);
  const release = grab('link', center('opens'));
  const theirs = `${lanes}order root billing_team customer bot agents\n`;
  await push(theirs);
  await release();
  expect(puts).toEqual([]);
  expect(s.currentSource()).toBe(theirs);
  expect(s.currentSource()).toMatch(/^node link "Link to incident" in=bot$/m);
});

it('#1164: a cancel after another editor saved keeps their drawing', async () => {
  const { s, push, center, grab } = await open(plain);
  const a = center('a');
  grab('a', { x: a.x + 300, y: a.y + 200 });
  await push(`${plain}pin a x=40 y=400\n`);
  s.cancelGesture();
  await settle(s);
  const drawn = s.fileScene()!.byId.get('a')!;
  expect([s.doc.layout.nodes.a.x, s.doc.layout.nodes.a.y]).toEqual([drawn.x, drawn.y]);
});

it('a release with no outside save still saves the move', async () => {
  const { puts, center, grab } = await open(lanes);
  const release = grab('link', center('opens'));
  await release();
  expect(puts.at(-1)).toMatch(/^node link "Link to incident" in=customer$/m);
});

// The release saves what the preview showed.

const drawn = (s: DiagramSession, id: string) => s.fileScene()!.byId.get(id)!;

/** What the held drag shows, once the layout of the file it would save is done. */
const preview = async (s: DiagramSession) => {
  for (let i = 0; i < 50 && !s.drag()!.slots; i++)
    await new Promise(resolve => setTimeout(resolve, 0));
  return structuredClone(s.drag()!);
};

it('#1182: a collapsed group is saved where its preview fits, and not where it is refused', async () => {
  const source = `diagram "Probe" version=1
node a "A"
group g "G"
node g1 "G1" in=g
node g2 "G2" in=g
node b "B"
node c "C"
node d "D"
layout root column gap=20
pin b x=0 y=400
pin c x=0 y=600
`;
  const seen = { refused: 0, saved: 0 };
  for (const y of [60, 240, 420, 500, 560, 640, 700]) {
    const { s, puts, center, grab } = await open(source);
    s.toggleCollapse('g');
    s.selectItems(['a', 'g']);
    const release = grab('a', { x: center('a').x, y }),
      { refused, slots } = await preview(s);
    await release();
    if (refused) {
      seen.refused++;
      expect({ y, puts }).toEqual({ y, puts: [] });
    } else if (slots) {
      seen.saved++;
      expect({ y, at: Math.min(drawn(s, 'a').y, drawn(s, 'g').y) }).toEqual({
        y,
        at: slots[0].y,
      });
    }
  }
  expect(seen.refused).toBeGreaterThan(0);
  expect(seen.saved).toBeGreaterThan(0);
});

it.each([true, false])(
  '#1183: a pinned box and a free box dragged together stay together (Alt %s)',
  async alt => {
    const { s, puts, center, grab } = await open(`${plain}layout root column gap=20
pin b x=0 y=120
`);
    const a = center('a');
    s.selectItems(['a', 'b']);
    const release = grab('a', { x: a.x, y: a.y + 400 }, alt);
    expect((await preview(s)).slots).toBeUndefined();
    await release();
    expect(puts.at(-1)).toContain('pin b x=0 y=520');
    expect([drawn(s, 'a').y, drawn(s, 'b').y]).toEqual([400, 520]);
  },
);

it('#1214: a pinned box and a free box from two rows stay together', async () => {
  const { s, puts, center, grab } = await open(`diagram "Probe" version=1
group top "Top"
node a "A" in=top
node b "B" in=top
node c "C" in=top
group low "Low"
node d "D" in=low
node e "E" in=low
node f "F" in=low
layout root column gap=40
layout top row gap=200
layout low row gap=200
pin a x=0 y=0
`);
  const apart = () => ({
      x: drawn(s, 'd').x - drawn(s, 'a').x,
      y: drawn(s, 'd').y - drawn(s, 'a').y,
    }),
    before = apart();
  s.selectItems(['a', 'd']);
  // Past the middle of the next box in each row, where a free box alone would take a slot.
  await grab('a', { x: center('b').x + 180, y: center('a').y }, true)();
  expect(puts.at(-1)).toMatch(/^pin a x=544 y=0$/m);
  expect(puts.at(-1)).not.toMatch(/^order /m);
  expect(apart()).toEqual(before);
});

it('a pair dragged along a row lands in the slot the preview showed', async () => {
  const { s, center, grab } = await open(`${plain}node d "D"\nlayout root row gap=20\n`);
  s.selectItems(['b', 'c']);
  const release = grab('b', { x: center('d').x + 100, y: center('d').y }),
    { slots } = await preview(s);
  await release();
  expect(drawn(s, 'b').x).toBe(slots![0].x);
});

// #1213: the slot is the room the moved boxes take in the saved drawing.
it.each([
  // `b` is as wide as `a` and `c`, and stays: the outline must not hold the room it leaves.
  ['two boxes with another between them', ['a', 'c'], '', 'row'],
  ['two boxes with another between them', ['a', 'c'], '', 'column'],
  ['a box taller than its row', ['c'], 'size c width=90 height=100', 'row'],
  ['a box wider than its column', ['c'], 'size c width=300 height=60', 'column'],
  ['two boxes with another between them, past a pin', ['a', 'c'], 'pin d x=900 y=0', 'row'],
  // A label widens its own gap, so the line has no one gap to measure the outline with.
  ['a box with a labeled connection', ['b'], 'edge ab a -> b "a rather long label"', 'row'],
  ['a box with a labeled connection', ['c'], 'edge cd c -> d "a rather long label"', 'column'],
])('%s: %j lands on its outline (%s, %s)', async (_, ids, line, recipe) => {
  const { s, center, grab, puts } = await open(
    `${plain}node d "D"\nnode e "E"\nlayout root ${recipe} gap=20\n${line}\n`,
  );
  s.selectItems(ids);
  const to = center(ids.length > 1 ? 'e' : 'a'),
    release = grab(
      ids[0],
      recipe === 'row'
        ? { x: to.x + (ids[0] === 'b' ? -60 : 60), y: to.y }
        : { x: to.x, y: to.y + 40 },
    ),
    { slots, shift } = await preview(s),
    before = Object.fromEntries(s.fileScene()!.objects.map(o => [o.id, o]));
  await release();
  expect(puts.at(-1)).toContain('order root');
  const boxes = ids.map(id => drawn(s, id));
  expect([rectUnion(boxes)]).toEqual(slots);
  for (const id of ['a', 'b', 'c', 'd', 'e'].filter(o => !ids.includes(o)))
    expect([id, drawn(s, id).x, drawn(s, id).y]).toEqual([
      id,
      before[id].x + (shift?.[id]?.dx ?? 0),
      before[id].y + (shift?.[id]?.dy ?? 0),
    ]);
});

it('a drag that keeps the order shows no slot, because it saves where it lands', async () => {
  const { s, center, grab } = await open(`${plain}layout root row gap=20\n`);
  grab('b', { x: center('b').x, y: center('b').y + 12 });
  expect((await preview(s)).slots).toBeUndefined();
  expect(s.drag()!.insertion).toBeUndefined();
});

it('a soft group shows no slot or refusal, because its boxes save where they land', async () => {
  const source = `diagram "Probe" version=1
node a "A"
group g "G" frame=soft
node g1 "G1" in=g
node g2 "G2" in=g
node b "B"
node c "C"
layout root column gap=20
pin b x=0 y=400
pin c x=0 y=560
`;
  const { s, center, grab, puts } = await open(source);
  s.toggleCollapse('g');
  const release = grab('g', { x: center('g').x, y: 490 }, true),
    { slots, refused } = await preview(s);
  await release();
  expect({ slots, refused }).toEqual({ slots: undefined, refused: undefined });
  expect(puts.at(-1)).toContain('stay g1');

  // A box dragged with it still takes a slot, so its refusal shows before the release.
  const mixed = await open(source);
  mixed.s.toggleCollapse('g');
  mixed.s.selectItems(['a', 'g']);
  const drop = mixed.grab('a', { x: mixed.center('a').x, y: 490 }, true);
  expect(mixed.s.drag()!.refused).toBeTruthy();
  await drop();
  expect(mixed.puts).toEqual([]);
});

it('a collapsed soft group and a box dropped between two pins land in their slot', async () => {
  const { s, center, grab, puts } = await open(`diagram "Probe" version=1
node a "A"
group g "G" frame=soft
node g1 "G1" in=g
node g2 "G2" in=g
node b "B"
node c "C"
layout root column gap=20
pin b x=0 y=400
pin c x=0 y=1200
`);
  s.toggleCollapse('g');
  s.selectItems(['a', 'g']);
  const release = grab('a', { x: center('a').x, y: 690 }, true),
    { slots } = await preview(s);
  await release();
  expect(puts.at(-1)).toMatch(/^order root b a g1 g2 c$/m);
  expect(rectUnion(['a', 'g1', 'g2'].map(id => drawn(s, id)))).toEqual(slots![0]);
});

it('boxes dragged from two rows show an outline in each row they reorder', async () => {
  const { s, center, grab, puts } = await open(`diagram "Probe" version=1
group top "Top"
node a "A" in=top
node b "B" in=top
group low "Low"
node c "C" in=low
node d "D" in=low
layout root column gap=40
layout top row gap=20
layout low row gap=20
`);
  s.selectItems(['a', 'c']);
  const release = grab('a', { x: center('b').x + 60, y: center('a').y }, true),
    { slots } = await preview(s);
  await release();
  expect(puts.at(-1)).toMatch(/^order top b a$/m);
  expect(puts.at(-1)).toMatch(/^order low d c$/m);
  expect(slots).toEqual(
    ['a', 'c'].map(id => {
      const { x, y, w, h } = drawn(s, id);
      return { x, y, w, h };
    }),
  );
});

it('the outline counts the position that the save corrects for a box beside it', async () => {
  const { s, center, grab, puts } = await open(`diagram "Probe" version=1
group t "T"
node a "A" in=t
node b "B" in=t
node x "X" in=t
group l "L"
node c "C" in=l
node d "D" in=l
node e "E" in=l
layout root column gap=40
layout t row gap=20
layout l row gap=20
`);
  s.selectItems(['a', 'c', 'e']);
  const { x, y } = center('a'),
    release = grab('a', { x: x + 131, y }, true),
    { slots } = await preview(s);
  await release();
  expect(puts.at(-1)).toContain('order l d c e');
  expect(puts.at(-1)).toMatch(/^stay a /m);
  expect(slots).toEqual([rectUnion(['c', 'e'].map(id => drawn(s, id)))]);
});

it('a soft group moves on its own when the box dragged with it is in another container', async () => {
  const { s, center, grab } = await open(`diagram "Probe" version=1
group w "Wrap"
node p "P" in=w
node a "A"
group g "G" frame=soft
node g1 "G1" in=g
node g2 "G2" in=g
node b "B"
layout root column gap=40
layout w column min-height=500
`);
  s.toggleCollapse('g');
  const y = ['g1', 'g2', 'p'].map(id => drawn(s, id).y);
  s.selectItems(['g', 'p']);
  await grab('g', { x: center('g').x, y: center('g').y + 380 }, true)();
  expect(['g1', 'g2', 'p'].map(id => drawn(s, id).y)).toEqual(y.map(v => v + 380));
});

it('two free boxes move sideways between pins that leave less than the gap', async () => {
  const { s, center, grab } = await open(`${plain}node d "D"
layout root column gap=40
pin a x=0 y=0
pin d x=0 y=220
`);
  s.selectItems(['b', 'c']);
  const release = grab('b', { x: center('b').x + 20, y: center('b').y }, true);
  expect(s.drag()!.refused).toBeUndefined();
  await release();
  expect(['b', 'c'].map(id => drawn(s, id).x)).toEqual([20, 20]);
});

it('swim lanes drop by order alone, even when one holds a pin', async () => {
  const lanes = `diagram "Probe" version=1
group a "A"
node a1 "A1" in=a
group b "B"
node b1 "B1" in=b
group c "C"
node c1 "C1" in=c
group d "D"
node d1 "D1" in=d
layout root lanes
`;
  const pair = await open(`${lanes}pin a x=0 y=0\n`);
  pair.s.selectItems(['a', 'b']);
  await pair.grab('a', { x: pair.center('a').x, y: pair.center('d').y + 200 }, true)();
  expect(pair.puts.at(-1)).toContain('order root c d a b');

  // A small move keeps the order, so the preview shows the lane going back to its place.
  const one = await open(lanes),
    { x, y } = one.center('a'),
    release = one.grab('a', { x: x + 20, y }, true),
    { slots } = await preview(one.s);
  await release();
  expect(slots![0].x).toBe(drawn(one.s, 'a').x);
  expect(one.puts).toEqual([]);

  const pinned = await open(`${lanes}pin a x=0 y=0\n`);
  await pinned.grab('a', { x: pinned.center('a').x, y: pinned.center('d').y + 200 }, true)();
  expect(pinned.puts.at(-1)).toContain('order root b c d a');

  // Its middle is over another lane, and Alt is not held: it is still a lane.
  const over = await open(lanes);
  await over.grab('a', { x: over.center('a').x, y: over.center('c').y + 4 })();
  expect(over.puts.at(-1)).toContain('order root b c a d');
  expect(drawn(over.s, 'a').parent).toBe('root');
});
