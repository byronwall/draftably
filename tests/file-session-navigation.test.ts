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
  /** The request reaches the server now: the answer holds the file as it is now. */
  arrive: () => void;
  answer: () => void;
  fail: () => void;
}

/**
 * A fake file server. A GET of a session is answered at once, or held for the test to answer
 * when `hold` says so. PUT answers from `onPut`. Every report carries a `seq` taken when the file is read,
 * as the real server's does.
 */
function server({
  hold = () => false,
  onPut,
}: {
  hold?: (url: string) => boolean;
  onPut?: (url: string, body: { source: string; base: string }) => Promise<Response>;
} = {}) {
  let clock = 0;
  const disk: Disk = {
    'a.draft': { source: src('A on disk'), revision: 'a1' },
    'b.draft': { source: src('B on disk'), revision: 'b1' },
  };
  const streams: (EventTarget & { url: string; closed?: boolean })[] = [];
  vi.stubGlobal(
    'EventSource',
    class extends EventTarget {
      constructor(readonly url: string) {
        super();
        streams.push(this);
      }
      closed = false;
      close() {
        this.closed = true;
      }
    },
  );
  const held: Held[] = [];
  let saves = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const file = decodeURIComponent(url.split('file=')[1]?.split('&')[0] ?? '');
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      if (onPut) {
        const res = await onPut(url, body);
        return Response.json({ ...(await res.json()), seq: ++clock }, { status: res.status });
      }
      // The save lands: the file now holds it, under a new revision.
      disk[file] = { source: body.source, revision: `saved${++saves}` };
      return Response.json({ revision: disk[file].revision, seq: ++clock });
    }
    if (!url.includes('/api/session')) return new Response('', { status: 404 });
    // The server reads the file when the request arrives, not when the answer does.
    const read = () => Response.json({ name: file, path: `/${file}`, ...disk[file], seq: ++clock });
    let answer = read();
    if (!hold(url)) return answer;
    return new Promise<Response>((resolve, reject) =>
      held.push({
        url,
        arrive: () => void (answer = read()),
        answer: () => resolve(answer),
        fail: () => reject(Error('offline')),
      }),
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
        new MessageEvent('source', {
          data: JSON.stringify({ source, revision, seq: ++clock }),
        }),
      ),
  };
}

// --- #765: the reconnect catch-up ----------------------------------------------------------------

/** `a.draft` open and drawn, with each later session GET held for the test to answer. */
async function openA(options: Parameters<typeof server>[0] = {}) {
  let holding = false;
  const fs = server({ ...options, hold: () => holding });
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
  expect(s.fileStatus()).toBe('saved');
});

it('#1037: a catch-up read that answers after Undo saved does not bring the undone edit back', async () => {
  // Saves get a revision from their text, so the undone text has its first revision again.
  const revisions: Record<string, string> = { [src('A on disk')]: 'a1', [src('My edit')]: 'a2' };
  const { fs, s } = await openA({
    onPut: async (_url, body) => {
      const revision = revisions[body.source];
      fs.disk['a.draft'] = { source: body.source, revision };
      return Response.json({ revision });
    },
  });
  fs.drop();
  fs.reopen(); // the read is sent while the file holds the text it opened with
  await tick();
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  await settle(s);
  fs.held[0].arrive(); // the read reaches the server late, and reads "My edit"
  s.undo();
  await s.settleSave();
  await settle(s);
  expect(fs.disk['a.draft'].source).toBe(src('A on disk'));
  fs.held[0].answer(); // its answer arrives after Undo saved
  await tick();
  await settle(s);
  expect(s.currentSource()).toBe(src('A on disk'));
  expect(s.fileStatus()).toBe('saved');
});
