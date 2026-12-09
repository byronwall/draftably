// @vitest-environment jsdom
// The file banner reports three separate concerns: a source error, an edit that needs the user
// (held or failed) and a dropped event stream. Each test is a pair that used to hide one of them.
import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { FileBanner } from '../src/components/FileBanner';
import { DiagramSessionProvider } from '../src/components/session-context';
import type { DiagramSession } from '../src/state/session';

// The editor state reads these at load; jsdom lacks them.
vi.hoisted(() => {
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {} })) as never;
  HTMLCanvasElement.prototype.getContext = (() => ({
    measureText: (text: string) => ({ width: text.length * 7 }),
  })) as never;
});

const src = (label: string) => `diagram "Probe" version=1\nnode a "${label}"\n`;
const broken = 'diagram "Probe" version=1\nnode a "Mine\n';

let dispose = () => {};
afterEach(() => {
  dispose();
  document.body.innerHTML = '';
});

/** Open a.draft from a fake file server that answers each save with `put`, and draw its banner. */
async function open(put: () => Response) {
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
      return Response.json({ name: 'a.draft', path: '/a.draft', source: src('A'), revision: 'a1' });
    puts.push(JSON.parse(String(init.body)).source);
    return put();
  });
  const s: DiagramSession = (await import('../src/state/session')).createDiagramSession();
  await s.openFileSession('a.draft');
  await settle(s);
  dispose = render(
    () =>
      createComponent(DiagramSessionProvider, {
        session: s,
        get children() {
          return createComponent(FileBanner, {});
        },
      }),
    document.body,
  );
  const push = (source: string, revision: string) =>
    streams
      .at(-1)!
      .dispatchEvent(new MessageEvent('source', { data: JSON.stringify({ source, revision }) }));
  const drop = () => streams.at(-1)!.dispatchEvent(new Event('error'));
  return { s, puts, push, drop };
}
const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 200 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};
const banner = () => document.querySelector('.file-banner')?.textContent ?? '';
const button = (name: string) =>
  [...document.querySelectorAll('.file-banner button')].find(
    b => b.textContent?.trim() === name,
  ) as HTMLButtonElement | undefined;

it('#763: a source error on disk leaves the conflict actions in the banner', async () => {
  const { s, puts, push } = await open(() =>
    Response.json({ source: src('A changed'), revision: 'a2' }, { status: 409 }),
  );
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  await settle(s);
  push(broken, 'a3'); // the outside writer saves a file with an error
  await settle(s);
  expect(s.sourceError()).not.toBeNull();
  expect(s.fileStatus()).toBe('conflict');
  expect(banner()).toContain(s.sourceError()!.message);
  expect(banner()).toContain('changed on disk before your edit was saved');
  expect(button('Keep file')).toBeDefined();
  // The held edit can still be resolved here.
  button('Save my edit over it')!.click();
  await s.settleSave();
  expect(puts.at(-1)).toBe(src('My edit'));
});

it('#763: a source error leaves Try again in the banner after a failed save', async () => {
  const { s } = await open(() => Response.json({ error: 'Disk full.' }, { status: 500 }));
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  await settle(s);
  await s.typeSource(broken, 1);
  expect(s.sourceError()).not.toBeNull();
  expect(s.fileStatus()).toBe('failed');
  expect(banner()).toContain(s.sourceError()!.message);
  expect(button('Try again')).toBeDefined();
});

it('#763: a source error leaves the disconnect notice in the banner', async () => {
  const { s, drop } = await open(() => Response.json({ revision: 'a2' }));
  await s.typeSource(broken, 1);
  drop();
  expect(s.fileStatus()).toBe('offline');
  expect(banner()).toContain(s.sourceError()!.message);
  expect(banner()).toContain('Lost contact with the file server');
});

it('says each concern once, and nothing when the file is saved', async () => {
  const { s, drop } = await open(() =>
    Response.json({ source: src('A changed'), revision: 'a2' }, { status: 409 }),
  );
  expect(document.querySelector('.file-banner')).toBeNull();
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  await settle(s);
  drop();
  expect(banner().match(/Lost contact/g)).toHaveLength(1);
  expect(banner().match(/changed on disk before/g)).toHaveLength(1);
  expect(button('Try again')).toBeUndefined();
});
