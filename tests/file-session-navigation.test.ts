// Answers that arrive out of order: a reconnect catch-up after a later drop, a temporary id after
// another source took its place, and a file open after a newer Back or Start. In each case only
// the newest request may change what the viewer shows.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { DiagramSession } from '../src/state/session';

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal(
    'DOMRect',
    class {
      x = 0;
      y = 0;
      width = 1;
      height = 1;
      left = 0;
      top = 0;
      right = 1;
      bottom = 1;
    },
  );
  vi.stubGlobal('document', {
    title: '',
    createElement: () => ({
      getContext: () => ({ measureText: (text: string) => ({ width: text.length * 7 }) }),
    }),
  });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => vi.resetModules());

const src = (label: string) => `diagram "Probe" version=1\nnode a "${label}"\n`;
const session = async (): Promise<DiagramSession> =>
  (await import('../src/state/session')).createDiagramSession();
const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 200 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

type Disk = Record<string, { source: string; revision: string }>;
/** A GET the test answers by hand, with the file as it was when the GET was sent. */
interface Held {
  url: string;
  answer: () => void;
  fail: () => void;
}

/**
 * A fake file server. A GET of a session is answered at once, or held for the test to answer
 * when `hold` says so. PUT answers from `onPut`.
 */
function server({
  hold = () => false,
  onPut,
}: {
  hold?: (url: string) => boolean;
  onPut?: (url: string, body: { source: string; base: string }) => Promise<Response>;
} = {}) {
  const disk: Disk = {
    'a.draft': { source: src('A on disk'), revision: 'a1' },
    'b.draft': { source: src('B on disk'), revision: 'b1' },
  };
  const streams: (EventTarget & { url: string })[] = [];
  vi.stubGlobal(
    'EventSource',
    class extends EventTarget {
      constructor(readonly url: string) {
        super();
        streams.push(this);
      }
      close() {}
    },
  );
  const held: Held[] = [];
  let saves = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const file = decodeURIComponent(url.split('file=')[1] ?? '');
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      if (onPut) return onPut(url, body);
      // The save lands: the file now holds it, under a new revision.
      disk[file] = { source: body.source, revision: `saved${++saves}` };
      return Response.json({ revision: disk[file].revision });
    }
    if (!url.includes('/api/session')) return new Response('', { status: 404 });
    // The server reads the file when the request arrives, not when the answer does.
    const answer = Response.json({ name: file, path: `/${file}`, ...disk[file] });
    if (!hold(url)) return answer;
    return new Promise<Response>((resolve, reject) =>
      held.push({ url, answer: () => resolve(answer), fail: () => reject(Error('offline')) }),
    );
  });
  const stream = () => streams.at(-1)!;
  return {
    disk,
    streams,
    held,
    drop: () => stream().dispatchEvent(new Event('error')),
    reopen: () => stream().dispatchEvent(new Event('open')),
    push: (source: string, revision: string) =>
      stream().dispatchEvent(
        new MessageEvent('source', { data: JSON.stringify({ source, revision }) }),
      ),
  };
}

// --- #765: the reconnect catch-up ----------------------------------------------------------------

/** `a.draft` open and drawn, with each later session GET held for the test to answer. */
async function openA() {
  let holding = false;
  const fs = server({ hold: () => holding });
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  holding = true;
  return { fs, s };
}

it('keeps Disconnected when an older catch-up answers after a later drop', async () => {
  const { fs, s } = await openA();
  fs.drop();
  fs.reopen(); // its catch-up GET is slow
  await tick();
  expect(fs.held).toHaveLength(1);
  fs.drop(); // the stream drops again before the GET answers
  expect(s.fileOffline()).toBe(true);
  fs.held[0].answer();
  await tick();
  // The stream is still down, so outside changes are not followed: the toolbar must say so.
  expect(s.fileOffline()).toBe(true);
  expect(s.fileStatus()).toBe('offline');
});

it('lets only the newest reopen decide: a late answer or failure of an older one changes nothing', async () => {
  const { fs, s } = await openA();
  fs.drop();
  fs.reopen(); // GET 1, slow; it read revision a1
  await tick();
  fs.drop();
  fs.disk['a.draft'] = { source: src('A changed'), revision: 'a2' };
  fs.reopen(); // GET 2 read revision a2
  await tick();
  expect(fs.held).toHaveLength(2);
  expect(s.fileOffline()).toBe(true); // no catch-up has answered yet
  fs.held[1].answer();
  await tick();
  await settle(s);
  expect(s.fileOffline()).toBe(false);
  expect(s.currentSource()).toBe(src('A changed'));
  // The older GET answers last with the older file: it must not be shown as the current one.
  fs.held[0].answer();
  await tick();
  await settle(s);
  expect(s.currentSource()).toBe(src('A changed'));
  expect(s.fileOffline()).toBe(false);
});

it('stays connected when an older catch-up fails after a newer one answered', async () => {
  const { fs, s } = await openA();
  fs.drop();
  fs.reopen();
  await tick();
  fs.drop();
  fs.reopen();
  await tick();
  fs.held[1].answer();
  await tick();
  expect(s.fileOffline()).toBe(false);
  fs.held[0].fail();
  await tick();
  expect(s.fileOffline()).toBe(false);
});

it('does not show a catch-up that is older than a change the stream already sent', async () => {
  const { fs, s } = await openA();
  fs.drop();
  fs.reopen(); // the GET read revision a1
  await tick();
  fs.disk['a.draft'] = { source: src('A changed'), revision: 'a2' };
  fs.push(src('A changed'), 'a2'); // the file changes, and the stream says so first
  await settle(s);
  expect(s.currentSource()).toBe(src('A changed'));
  fs.held[0].answer();
  await tick();
  await settle(s);
  expect(s.currentSource()).toBe(src('A changed'));
  // This open's GET did answer: the stream is up.
  expect(s.fileOffline()).toBe(false);
  // The outdated read is sent again, so a change from before the reopen is still caught.
  expect(fs.held).toHaveLength(2);
  fs.held[1].answer();
  await tick();
  await settle(s);
  expect(s.currentSource()).toBe(src('A changed'));
});

it('keeps a save that landed while the catch-up was on its way', async () => {
  const { fs, s } = await openA();
  fs.drop();
  fs.reopen(); // the GET read the file before the save
  await tick();
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  expect(fs.disk['a.draft'].source).toBe(src('My edit'));
  fs.held[0].answer();
  await tick();
  await settle(s);
  // The older read must not put the file from before the save back on screen.
  expect(s.currentSource()).toBe(src('My edit'));
  fs.held[1].answer();
  await tick();
  await settle(s);
  expect(s.currentSource()).toBe(src('My edit'));
  expect(s.fileStatus()).toBe('saved');
});

it('still catches up on a change missed while disconnected', async () => {
  const { fs, s } = await openA();
  fs.drop();
  fs.disk['a.draft'] = { source: src('A changed'), revision: 'a2' };
  fs.reopen();
  await tick();
  fs.held[0].answer();
  await tick();
  await settle(s);
  expect(s.fileOffline()).toBe(false);
  expect(s.currentSource()).toBe(src('A changed'));
});
