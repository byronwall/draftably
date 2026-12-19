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

// --- #741: a pasted table's temporary id -------------------------------------------------------------

const TABLE = ['a\tb', '1\t2'];
const blank = 'diagram "Probe" version=1\nnode a "A"\n';
/** A different untitled table, under the id a pasted table would get in `blank`. */
const withTable = (id: string) =>
  `diagram "Probe" version=1\nnode a "A"\nnode ${id} "" shape=code table=on <<TXT\nx\ty\n8\t9\nTXT\n`;

/** Save a caption from the Code draft `token`, and wait for it to be drawn. */
async function saveCaption(s: DiagramSession, token: number) {
  s.finishCodeEdit(token, { table: true, title: 'Mine' });
  await settle(s);
  await s.settleSave();
  await settle(s);
}

/** The first body line of the table that holds the caption "Mine", or null when none does. */
const captioned = (source: string) => /"Mine"[^\n]*\n([^\n]*)/.exec(source)?.[1] ?? null;

/** Paste a table and open its Code draft while the paste is still being drawn. */
function pasteAndOpen(s: DiagramSession) {
  const id = s.addTable(TABLE);
  expect(s.fileCompiling()).toBe(true);
  s.startInlineEdit(id);
  expect(s.codeEditId()).toBe(id);
  return s.codeDraft()!.token;
}

it('keeps a pasted table and its caption together when nothing replaces the source', async () => {
  const s = await session();
  await s.openSource(blank);
  await settle(s);
  const token = pasteAndOpen(s);
  await settle(s);
  expect(s.codeEditId()).toBe('table');
  await saveCaption(s, token);
  expect(captioned(s.currentSource())).toBe(TABLE[0]);
});

it('never saves a pasted table caption on a table a host put in its place', async () => {
  const s = await session();
  const sent: string[] = [];
  await s.openSource(blank, text => sent.push(text));
  await settle(s);
  const token = pasteAndOpen(s);
  // The host replaces the source before the paste draws, with its own table under the same id.
  void s.receiveSource(withTable('table'));
  await settle(s);
  await saveCaption(s, token);
  expect(captioned(s.currentSource())).toBeNull();
  expect(sent.map(captioned).filter(Boolean)).toEqual([]);
});

it('never saves it there when the host answers the paste itself with another source', async () => {
  const s = await session();
  const sent: string[] = [];
  // The host rewrites each text it receives.
  await s.openSource(blank, text => {
    sent.push(text);
    if (sent.length === 1) void s.receiveSource(withTable('table'));
  });
  await settle(s);
  const token = pasteAndOpen(s);
  await settle(s);
  await saveCaption(s, token);
  expect(captioned(s.currentSource())).toBeNull();
  expect(sent.map(captioned).filter(Boolean)).toEqual([]);
});

it('keeps a table pasted while a host source compiles apart from the host table', async () => {
  const s = await session();
  await s.openSource(blank);
  await settle(s);
  void s.receiveSource(withTable('table'));
  expect(s.fileCompiling()).toBe(true);
  const id = s.addTable(TABLE); // queued until the host's source is drawn
  s.startInlineEdit(id);
  const token = s.codeDraft()?.token;
  await settle(s);
  if (token) await saveCaption(s, token);
  // Wherever the caption went, it is not the host's table.
  expect(captioned(s.currentSource())).not.toBe('x\ty');
});

it('never saves a pasted table caption on a table the disk put in its place', async () => {
  // The paste's save meets a newer file that has its own untitled table under the same id.
  const puts: string[] = [];
  server({
    onPut: async (_, body) => {
      puts.push(body.source);
      return puts.length === 1
        ? Response.json({ source: withTable('table'), revision: 'a2' }, { status: 409 })
        : Response.json({ revision: `a${puts.length + 1}` });
    },
  });
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  const token = pasteAndOpen(s);
  await s.settleSave();
  await settle(s);
  expect(s.fileStatus()).toBe('conflict');
  s.keepDiskVersion(); // the user keeps the file: its table is not the pasted one
  await saveCaption(s, token);
  expect(captioned(s.currentSource())).toBeNull();
  expect(puts.map(captioned).filter(Boolean)).toEqual([]);
});

it('keeps the caption with the pasted table when the user saves the paste over the disk', async () => {
  const puts: string[] = [];
  server({
    onPut: async (_, body) => {
      puts.push(body.source);
      return puts.length === 1
        ? Response.json({ source: withTable('table'), revision: 'a2' }, { status: 409 })
        : Response.json({ revision: `a${puts.length + 1}` });
    },
  });
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  const token = pasteAndOpen(s);
  await s.settleSave();
  await settle(s);
  s.saveProposalOverDisk(); // the paste is the file again, so its table is the draft's table
  await s.settleSave();
  await settle(s);
  await saveCaption(s, token);
  expect(captioned(s.currentSource())).toBe(TABLE[0]);
});

// --- #742: a file open after a newer Back or Start ------------------------------------------------

/**
 * `a.draft` open at its URL in a served folder, with each later session GET held. `go` is the
 * in-place navigation that link clicks and the Back button run.
 */
async function served(onPut?: () => Promise<Response>) {
  const page = { href: '', origin: '', pathname: '', search: '', assign: vi.fn() };
  const show = (href: string) => {
    const url = new URL(href, 'http://local/');
    Object.assign(page, {
      href: url.href,
      origin: url.origin,
      pathname: url.pathname,
      search: url.search,
    });
  };
  show('/?file=a.draft');
  vi.stubGlobal('location', page);
  vi.stubGlobal('history', { pushState: (_: unknown, __: string, href: string) => show(href) });
  let holding = false;
  const fs = server({ hold: () => holding, onPut });
  const s = await session();
  (await import('../src/state/active-session')).setActiveSession(s);
  (await import('../src/state/workspace')).setWorkspace({ files: [] } as never);
  const launch = await import('../src/state/launch');
  await s.openFileSession('a.draft');
  await settle(s);
  holding = true;
  /** Wait until `count` session GETs are held. */
  const asked = async (count: number) => {
    for (let i = 0; i < 200 && fs.held.length < count; i++) await tick();
    expect(fs.held).toHaveLength(count);
  };
  return { fs, s, page, asked, ...launch };
}

it('keeps the start page when an older file open answers after Start', async () => {
  const { fs, s, page, asked, go, launchView, startUrl, fileUrl } = await served();
  const older = go(fileUrl('b.draft')); // a click whose GET is slow
  await asked(1);
  await go(startUrl());
  expect(launchView()).toBe('start');
  fs.held[0].answer();
  await older;
  await settle(s);
  expect(launchView()).toBe('start');
  expect(s.fileSession()).toBeNull();
  expect(page.search).toBe('');
  expect(page.assign).not.toHaveBeenCalled();
});

it('keeps the file Back returned to when the older file open answers late', async () => {
  const { fs, s, page, asked, go, launchView, fileUrl } = await served();
  const older = go(fileUrl('b.draft'));
  await asked(1);
  await go(fileUrl('a.draft'), { push: false }); // Back: the URL is a.draft again
  fs.held[0].answer();
  await older;
  await settle(s);
  expect(s.fileSession()?.file).toBe('a.draft');
  expect(s.currentSource()).toBe(src('A on disk'));
  expect(page.search).toBe('?file=a.draft');
  expect(launchView()).toBe('file');
});

it('never reloads the page for an older file open that fails after Start', async () => {
  const { fs, page, asked, go, launchView, startUrl, fileUrl } = await served();
  const older = go(fileUrl('gone.draft'));
  await asked(1);
  await go(startUrl());
  fs.held[0].fail();
  await older;
  expect(page.assign).not.toHaveBeenCalled();
  expect(launchView()).toBe('start');
});

it('drops an older navigation that still waits on a save when Back comes', async () => {
  let land = () => {};
  const { fs, s, page, go, fileUrl } = await served(
    () => new Promise(resolve => (land = () => resolve(Response.json({ revision: 'a2' })))),
  );
  void s.typeSource(src('My edit'), 1);
  for (let i = 0; i < 200 && s.fileStatus() !== 'saving'; i++) await tick();
  expect(s.fileStatus()).toBe('saving');
  const older = go(fileUrl('b.draft')); // waits for the save before it asks for b.draft
  const back = go(fileUrl('a.draft'), { push: false });
  land();
  await back;
  for (let i = 0; i < 50; i++) await tick();
  fs.held[0]?.answer();
  await older;
  await settle(s);
  expect(s.fileSession()?.file).toBe('a.draft');
  expect(s.currentSource()).toBe(src('My edit'));
  expect(page.search).toBe('?file=a.draft');
});

it('follows the disk when the same file is clicked again while it is still drawing', async () => {
  const { fs, s, go, fileUrl } = await served();
  const first = go(fileUrl('b.draft'));
  for (let i = 0; i < 200 && fs.held.length < 1; i++) await tick();
  fs.held[0].answer();
  // The session names b.draft from the start of its drawing: a click in that time is the second.
  for (let i = 0; i < 10_000 && s.fileSession()?.file !== 'b.draft'; i++) await Promise.resolve();
  expect(s.fileSession()?.file).toBe('b.draft');
  expect(s.fileCompiling()).toBe(true);
  const second = go(fileUrl('b.draft'));
  await Promise.all([first, second]);
  await settle(s);
  // Exactly one stream stays open, and it follows the file on screen.
  const live = fs.streams.filter(stream => !stream.closed);
  expect(live.map(stream => stream.url.split('&')[0])).toEqual(['./api/events?file=b.draft']);
  fs.push(src('B from outside'), 'b2');
  await settle(s);
  expect(s.currentSource()).toBe(src('B from outside'));
});

it('never reloads the page for a removed file when a newer navigation came during its save wait', async () => {
  let land = () => {};
  const { fs, s, page, asked, go, launchView, startUrl, fileUrl } = await served(
    () => new Promise(resolve => (land = () => resolve(Response.json({ revision: 'a2' })))),
  );
  const older = go(fileUrl('gone.draft'));
  await asked(1);
  void s.typeSource(src('My edit'), 1);
  for (let i = 0; i < 200 && s.fileStatus() !== 'saving'; i++) await tick();
  expect(s.fileStatus()).toBe('saving');
  fs.held[0].fail(); // the removed file: the older navigation now waits for the save to land
  for (let i = 0; i < 20; i++) await tick();
  const start = go(startUrl());
  land();
  await Promise.all([older, start]);
  expect(page.assign).not.toHaveBeenCalled();
  expect(launchView()).toBe('start');
});

it('#1036: a delete on the last canvas while the next file draws is not saved to the next file', async () => {
  const fs = server();
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  const opening = s.openFileSession('b.draft');
  // Wait until b is the open file and its drawing is on its way, with a's still on screen.
  for (let i = 0; i < 100000 && s.fileSession()?.file !== 'b.draft'; i++) await Promise.resolve();
  expect(s.fileSession()?.file).toBe('b.draft');
  expect(s.fileCompiling()).toBe(true);
  s.setSelection(['a']); // the box a of a.draft, still drawn
  s.deleteSelection();
  await opening;
  await settle(s);
  await s.settleSave();
  expect(fs.disk['b.draft'].source).toBe(src('B on disk'));
  expect(s.currentSource()).toBe(src('B on disk'));
});
