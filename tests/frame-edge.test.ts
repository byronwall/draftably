// @vitest-environment jsdom
// The frame's right edge is a drag like any other on the canvas: it commits only a real change,
// Escape puts it back, and a release never writes over a width another editor saved meanwhile.
import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { Frame } from '../src/components/canvas/Frame';
import { DiagramSessionProvider } from '../src/components/session-context';
import type { DiagramSession } from '../src/state/session';

vi.hoisted(() => {
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {} })) as never;
  HTMLCanvasElement.prototype.getContext = (() => ({
    measureText: (text: string) => ({ width: text.length * 7 }),
  })) as never;
});

const src = (width?: number) =>
  `diagram "Probe" version=1${width ? ` width=${width}` : ''}\nnode a "A"\n`;

let dispose = () => {};
afterEach(() => {
  dispose();
  document.body.innerHTML = '';
});

const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 200 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};

/** Open a.draft with `source` from a fake file server and draw its frame. */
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
  let revision = 1;
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PUT')
      return Response.json({ name: 'a.draft', path: '/a.draft', source, revision: 'a1' });
    puts.push(JSON.parse(String(init.body)).source);
    return Response.json({ revision: `mine${++revision}` });
  });
  const s: DiagramSession = (await import('../src/state/session')).createDiagramSession();
  await s.openFileSession('a.draft');
  await settle(s);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  document.body.append(svg);
  dispose = render(
    () =>
      createComponent(DiagramSessionProvider, {
        session: s,
        get children() {
          return createComponent(Frame, {});
        },
      }),
    svg,
  );
  const push = (next: string, rev: string) =>
    streams
      .at(-1)!
      .dispatchEvent(
        new MessageEvent('source', { data: JSON.stringify({ source: next, revision: rev }) }),
      );
  const edge = () => document.querySelector('[data-frame-edge]') as SVGRectElement;
  // jsdom has no pointer capture or PointerEvent; the handlers read clientX and button.
  Element.prototype.setPointerCapture = () => {};
  const fire = (type: string, clientX: number) =>
    edge().dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 }),
    );
  /** The frame's right edge on screen, with the camera at rest. */
  const right = () => {
    const f = s.viewerFrame(),
      c = s.doc.camera;
    return (f.x + f.w) * c.k + c.x;
  };
  return { s, puts, push, fire, right };
}

const saved = (puts: string[]) => puts.at(-1)?.match(/width=(\d+)/)?.[1];

it('#1155: a release keeps a width another editor saved during the drag', async () => {
  const { s, puts, push, fire, right } = await open(src(700));
  const x = right();
  fire('pointerdown', x);
  fire('pointermove', x + 150);
  // Another editor saves a new width while this one still holds the edge.
  push(src(900), 'a2');
  await settle(s);
  expect(s.doc.appearance.heading?.width).toBe(900);
  fire('pointerup', x + 150);
  await settle(s);
  await s.settleSave();
  expect(s.doc.appearance.heading?.width).toBe(900);
  expect(puts).toEqual([]);
});

it('#1155: a release after an outside change that left the width alone still saves', async () => {
  const { s, puts, push, fire, right } = await open(src(700));
  const x = right();
  fire('pointerdown', x);
  fire('pointermove', x + 150);
  push(`${src(700)}node b "B"\n`, 'a2');
  await settle(s);
  fire('pointerup', x + 150);
  await settle(s);
  await s.settleSave();
  expect(s.doc.appearance.heading?.width).toBe(850);
  expect(saved(puts)).toBe('850');
  expect(puts.at(-1)).toContain('node b');
});

it('#1156: Escape during a resize puts the width back and saves nothing', async () => {
  const { s, puts, fire, right } = await open(src(700));
  const x = right();
  fire('pointerdown', x);
  fire('pointermove', x + 150);
  expect(s.isDragging()).toBe(true);
  s.cancelGesture(); // what Escape runs mid-drag
  expect(s.dragWidth()).toBeUndefined();
  fire('pointerup', x + 150);
  await settle(s);
  await s.settleSave();
  expect(s.doc.appearance.heading?.width).toBe(700);
  expect(puts).toEqual([]);
});

it('#1156: a click on the edge of a drawing grown past its saved width keeps that width', async () => {
  // A saved width under the drawing's own: the frame shows the drawing's width.
  const wide = `${src(200)}${'bcdefgh'
    .split('')
    .map(id => `node ${id} "Box ${id}"\n`)
    .join('')}`;
  const { s, puts, fire, right } = await open(wide);
  expect(s.doc.appearance.heading?.width).toBe(200);
  expect(s.viewerFrame().w).toBeGreaterThan(200);
  const x = right();
  fire('pointerdown', x);
  fire('pointerup', x);
  await settle(s);
  await s.settleSave();
  expect(s.doc.appearance.heading?.width).toBe(200);
  expect(puts).toEqual([]);
});
