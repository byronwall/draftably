// @vitest-environment jsdom
// #1164: another editor saves while this one holds an object drag. The drop was planned against
// the older revision, so it must not write over that change, and a cancel must not draw the older
// revision back over it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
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
  const event = (id: string, p: { x: number; y: number }) => {
    const c = s.doc.camera;
    return {
      target: {
        closest: (q: string) => (q === '[data-kind]' ? { dataset: { id, kind: 'node' } } : null),
        getRootNode: () => document,
      },
      currentTarget: { setPointerCapture() {} },
      clientX: p.x * c.k + c.x,
      clientY: p.y * c.k + c.y,
      pointerId: 1,
      button: 0,
      preventDefault() {},
    } as unknown as PointerEvent;
  };
  /** Hold `id`, move it to `to`, and give back the release. */
  const grab = (id: string, to: { x: number; y: number }) => {
    s.onPointerDown(event(id, center(id)));
    s.onPointerMove(event(id, to));
    return async () => {
      s.onPointerUp(event(id, to));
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
