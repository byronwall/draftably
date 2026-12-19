// The file session keeps save progress, a held conflict and the event stream as separate state.
// Each test is a case where one concern used to erase another.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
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

const src = (label: string) => `diagram "Probe" version=1\nnode a "${label}"\n`;
const session = async (): Promise<DiagramSession> =>
  (await import('../src/state/session')).createDiagramSession();
const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 200 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};

/**
 * A fake file server: GET returns each file, PUT answers from `onPut`. Every report carries a
 * `seq` taken when the server reads the file, as the real server's does; `nextSeq` gives one to a
 * report a test builds.
 */
function server(onPut: (url: string, body: { source: string; base: string }) => Promise<Response>) {
  let clock = 0;
  const nextSeq = () => ++clock;
  const disk: Record<string, { source: string; revision: string }> = {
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
  const puts: { url: string; source: string; base: string }[] = [];
  /** Runs after a GET of a file is read and before it is answered, as a slow response would. */
  const hooks = { onGet: async (_file: string) => {} };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      puts.push({ url, source: body.source, base: body.base });
      const res = await onPut(url, body),
        answer = await res.json();
      return Response.json({ seq: nextSeq(), ...answer }, { status: res.status });
    }
    if (url.includes('api/workspace')) return Response.json({ name: '', root: '/', files: [] });
    const file = decodeURIComponent(url.split('file=')[1] ?? '');
    if (url.includes('file=') && !disk[file])
      return Response.json({ error: 'No such file.' }, { status: 404 });
    const answer = { name: file, path: `/${file}`, ...disk[file], seq: nextSeq() };
    if (disk[file]) await hooks.onGet(file);
    return Response.json(answer);
  });
  const send = (event: string, data: object) =>
    streams
      .at(-1)!
      .dispatchEvent(
        new MessageEvent(event, { data: JSON.stringify({ seq: nextSeq(), ...data }) }),
      );
  const push = (source: string, revision: string) => send('source', { source, revision });
  return { streams, puts, push, send, disk, hooks, nextSeq };
}

/** Open a.draft and leave it with a held edit: the save of "My edit to A" met a newer file. */
async function heldEditInA(s: DiagramSession) {
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit to A'), 1);
  await s.settleSave();
  await settle(s);
  expect(s.conflictProposal()).toBe(src('My edit to A'));
}
const conflictInA = async (url: string) =>
  url.includes('a.draft')
    ? Response.json({ source: src('A changed'), revision: 'a2' }, { status: 409 })
    : Response.json({ revision: 'b2' });

it('D1: a second outside change keeps a conflict a conflict', async () => {
  const fs = server(async () =>
    Response.json({ source: src('A changed'), revision: 'a2' }, { status: 409 }),
  );
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit'), 1); // the save meets a newer file: Conflict
  await s.settleSave();
  await settle(s);
  expect(s.fileStatus()).toBe('conflict');
  expect(s.conflictProposal()).toBe(src('My edit'));
  fs.push(src('A changed again'), 'a3'); // the outside writer keeps going
  await settle(s);
  // The banner still offers "My edit"; the toolbar and the file-switch guard must agree.
  expect(s.conflictProposal()).toBe(src('My edit'));
  expect(s.fileStatus()).toBe('conflict');
  // A dropped stream shows beside the conflict, not instead of it.
  fs.streams.at(-1)!.dispatchEvent(new Event('error'));
  expect(s.fileStatus()).toBe('conflict');
  expect(s.fileOffline()).toBe(true);
});

it("D2: opening another file never offers the last file's unsaved edit", async () => {
  const fs = server(async url =>
    url.includes('a.draft')
      ? Response.json({ source: src('A changed'), revision: 'a2' }, { status: 409 })
      : Response.json({ revision: 'b2' }),
  );
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit to A'), 1);
  await s.settleSave();
  await settle(s);
  fs.push(src('A changed again'), 'a3');
  await settle(s);
  await s.openFileSession('b.draft');
  await settle(s);
  // "Save my edit" in B's banner would write A's text into B.
  s.saveProposalOverDisk();
  await s.settleSave();
  expect(
    fs.puts.filter(p => p.url.includes('b.draft') && p.source === src('My edit to A')),
  ).toEqual([]);
});

it('D3: a save that lands while the event stream is down keeps the Offline status', async () => {
  let release!: () => void;
  const paused = new Promise<void>(resolve => (release = resolve));
  const fs = server(async () => {
    await paused;
    return Response.json({ revision: 'a2' });
  });
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  void s.typeSource(src('My edit'), 1);
  await vi.waitFor(() => expect(s.fileStatus()).toBe('saving'));
  fs.streams.at(-1)!.dispatchEvent(new Event('error')); // the stream drops
  expect(s.fileStatus()).toBe('offline');
  release();
  await s.settleSave();
  // Outside changes are not followed until the stream reopens; the banner must say so.
  expect(s.fileStatus()).toBe('offline');
});

it('a disk event buffered during a save that meets a 409 does not roll back the conflict', async () => {
  const fs = server(async () => {
    fs.push(src('A older'), 'a2'); // arrives while the PUT is in flight
    fs.disk['a.draft'] = { source: src('A newest'), revision: 'a3' };
    return Response.json({ source: src('A newest'), revision: 'a3' }, { status: 409 });
  });
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  await settle(s);
  expect(s.fileStatus()).toBe('conflict');
  expect(s.currentSource()).toBe(src('A newest'));
});

it('#739: a file closed for the start page takes its held edit with it', async () => {
  const fs = server(conflictInA);
  const s = await session();
  await heldEditInA(s);
  s.closeFileSession();
  // No file is open, so nothing can be held: the next open is not refused and never offers A's text.
  expect(s.conflictProposal()).toBeNull();
  expect(s.pendingEdit()).toBe(false);
  expect(await s.openFileSession('b.draft')).toBe(true);
  await settle(s);
  s.saveProposalOverDisk();
  await s.settleSave();
  expect(fs.puts.filter(p => p.url.includes('b.draft'))).toEqual([]);
});

it('#739: Source text typed in one file is never saved to the file opened after it', async () => {
  const fs = server(async () => Response.json({ revision: 'x2' }));
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  const typedIn = s.sourceBase();
  await s.openFileSession('b.draft');
  await settle(s);
  // The Source panel sends its keys after a pause, which can end after the next file opened.
  await s.typeSource(src('Typed in A'), 1, typedIn);
  await s.settleSave();
  await settle(s);
  expect(fs.puts).toEqual([]);
  expect(s.currentSource()).toBe(src('B on disk'));
  expect(s.sourceDraft()).toBeNull();
});

/** The app shell around a session: a served folder, the page address and in-place navigation. */
async function shell(s: DiagramSession) {
  const assign = vi.fn(),
    pushState = vi.fn();
  vi.stubGlobal('location', {
    href: 'http://draft.test/?file=a.draft',
    origin: 'http://draft.test',
    pathname: '/',
    assign,
  });
  vi.stubGlobal('history', { pushState });
  (await import('../src/state/workspace')).setWorkspace({ name: '', root: '/', files: [] });
  (await import('../src/state/active-session')).setActiveSession(s);
  const { go, launchView } = await import('../src/state/launch');
  return { go, launchView, assign, pushState };
}

it('#761: a link to a removed file does not reload the page over a held edit', async () => {
  server(conflictInA);
  const s = await session();
  const { go, assign } = await shell(s);
  await heldEditInA(s);
  await go('http://draft.test/?file=gone.draft');
  expect(assign).not.toHaveBeenCalled();
  expect(s.fileSession()?.file).toBe('a.draft');
  expect(s.conflictProposal()).toBe(src('My edit to A'));
  // Once the edit is resolved, the same link reloads as before.
  s.keepDiskVersion();
  await go('http://draft.test/?file=gone.draft');
  expect(assign).toHaveBeenCalledWith('http://draft.test/?file=gone.draft');
});

it('#761: the start page link keeps a file with a held edit open, with its actions', async () => {
  server(conflictInA);
  const s = await session();
  const { go, launchView, pushState } = await shell(s);
  await heldEditInA(s);
  await go('http://draft.test/');
  expect(s.fileSession()?.file).toBe('a.draft');
  expect(s.fileMode()).toBe(true); // the banner and its actions draw only in file mode
  expect(s.conflictProposal()).toBe(src('My edit to A'));
  expect(launchView()).not.toBe('start');
  expect(pushState).not.toHaveBeenCalled();
  // Once the edit is resolved, the start page opens and another file is not refused.
  s.keepDiskVersion();
  await go('http://draft.test/');
  expect(launchView()).toBe('start');
  expect(s.fileSession()).toBeNull();
  expect(await s.openFileSession('b.draft')).toBe(true);
});

it('#1020: Back past a held edit puts the open file back in the address bar', async () => {
  server(conflictInA);
  const s = await session();
  const { go, pushState } = await shell(s);
  await heldEditInA(s);
  // Back: the browser shows the start page's address, then tells the page.
  (location as { href: string }).href = 'http://draft.test/';
  await go('http://draft.test/', { push: false });
  expect(s.fileSession()?.file).toBe('a.draft');
  expect(pushState).toHaveBeenCalledWith(null, '', 'http://draft.test/?file=a.draft');
});

const broken = 'diagram "Probe" version=1\nnode a "Mine\n';
/** A server that takes every save and names its revisions s1, s2, … */
const accepting = () => {
  let saves = 0;
  return server(async () => Response.json({ revision: `s${++saves}` }));
};

it('#762: an invalid Source draft fixed after an outside save is held, not saved over it', async () => {
  const fs = accepting();
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(broken, 1);
  expect(s.sourceError()).not.toBeNull();
  fs.push(src('Outside edit'), 'a2'); // another editor saves the file
  await settle(s);
  await s.typeSource(src('Mine'), 1); // the syntax is fixed
  await s.settleSave();
  await settle(s);
  // The draft was typed against a1. Sent with base a2, the server would take it without a 409.
  expect(fs.puts).toEqual([]);
  expect(s.fileStatus()).toBe('conflict');
  expect(s.conflictProposal()).toBe(src('Mine'));
  expect(s.currentSource()).toBe(src('Outside edit'));
  expect(s.sourceDraft()).toBeNull();
  // The user decides: saving the edit over the file is then one explicit PUT.
  s.saveProposalOverDisk();
  await s.settleSave();
  expect(fs.puts.map(p => [p.source, p.base])).toEqual([[src('Mine'), 'a2']]);
});

it('#762: a Source draft still being drawn when the file changes is held, not saved over it', async () => {
  const fs = accepting();
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  const typed = s.typeSource(src('Mine'), 1);
  fs.push(src('Outside edit'), 'a2'); // arrives before the draft is drawn
  await typed;
  await s.settleSave();
  await settle(s);
  // Held at once (#1019), not left as a draft until the next key.
  expect(fs.puts).toEqual([]);
  expect(s.conflictProposal()).toBe(src('Mine'));
  expect(s.currentSource()).toBe(src('Outside edit'));
});

it('#762: keys typed before the file changed, and sent after, are held too', async () => {
  const fs = accepting();
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  const firstKey = s.sourceBase(); // the Source panel sends its keys after a pause
  fs.push(src('Outside edit'), 'a2');
  await settle(s);
  await s.typeSource(src('Mine'), 1, firstKey);
  await s.settleSave();
  await settle(s);
  expect(fs.puts).toEqual([]);
  expect(s.conflictProposal()).toBe(src('Mine'));
  expect(s.currentSource()).toBe(src('Outside edit'));
});

it('#762: a Source draft is saved as before when only our own saves moved the file', async () => {
  const fs = accepting();
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('One'), 1);
  await s.typeSource(broken, 1); // starts while the first save may still be in flight
  await s.settleSave();
  await s.typeSource(src('Two'), 1);
  await s.settleSave();
  await settle(s);
  expect(s.fileStatus()).toBe('saved');
  expect(fs.puts.map(p => [p.source, p.base])).toEqual([
    [src('One'), 'a1'],
    [src('Two'), 's1'],
  ]);
});

/**
 * A server whose first save meets a 409 built for a3, after which the disk moves to a4 and the a4
 * event overtakes the 409's body. Later saves are checked against the disk as the real server does.
 */
function delayed409() {
  let first = true;
  const fs = server(async (_url, body) => {
    const disk = fs.disk['a.draft'];
    if (first) {
      // The server read a3 for the 409; then the file became a4, and its event arrived first.
      first = false;
      const seq = fs.nextSeq();
      fs.disk['a.draft'] = { source: src('A four'), revision: 'a4' };
      fs.push(src('A four'), 'a4');
      return Response.json({ source: src('A three'), revision: 'a3', seq }, { status: 409 });
    }
    if (body.base !== disk.revision) return Response.json(disk, { status: 409 });
    fs.disk['a.draft'] = { source: body.source, revision: 'saved' };
    return Response.json({ revision: 'saved' });
  });
  return fs;
}

it('#764: a 409 overtaken by a newer disk event ends on the disk version, edit still held', async () => {
  delayed409();
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  // Neither the 409 nor the event says which is newer, so the session reads the file again.
  expect(s.conflictProposal()).toBe(src('My edit'));
  await vi.waitFor(() => expect(s.currentSource()).toBe(src('A four')));
  await settle(s);
  expect(s.fileStatus()).toBe('conflict');
  expect(s.conflictProposal()).toBe(src('My edit'));
});

it('#1022: Save my edit over a 409 overtaken by an event lands, and nothing older is redrawn', async () => {
  const fs = delayed409();
  // A read of the file after the 409 (main read it again to learn which version was newer) is
  // slow: it answers with a4 only after the user chose.
  let release!: () => void;
  const paused = new Promise<void>(resolve => (release = resolve));
  let reads = 0;
  fs.hooks.onGet = async () => {
    if (reads++ === 1) await paused;
  };
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  // The edit is held against the newest version the server reported: a4, which is on screen.
  expect(s.conflictProposal()).toBe(src('My edit'));
  s.saveProposalOverDisk();
  await s.settleSave();
  release();
  await new Promise(resolve => setTimeout(resolve, 50));
  await settle(s);
  expect(fs.disk['a.draft'].source).toBe(src('My edit'));
  expect(s.currentSource()).toBe(src('My edit'));
  expect(s.fileStatus()).toBe('saved');
});

it('#1022: a file that changes and changes back inside one save ends the conflict on the disk version', async () => {
  const fs = server(async () => {
    // The file goes A, B, A while the save is in flight: the 409 read B.
    fs.disk['a.draft'] = { source: src('B'), revision: 'b' };
    fs.push(src('B'), 'b');
    const refused = Response.json(
      { source: src('B'), revision: 'b', seq: fs.nextSeq() },
      { status: 409 },
    );
    fs.disk['a.draft'] = { source: src('A on disk'), revision: 'a1' };
    fs.push(src('A on disk'), 'a1');
    return refused;
  });
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  await settle(s);
  expect(s.conflictProposal()).toBe(src('My edit'));
  expect(s.currentSource()).toBe(src('A on disk'));
});

it("#1072: a save's answer that arrives after a newer picture event keeps the newer picture", async () => {
  const old = { 'pic.png': 'b2xk' },
    fresh = { 'pic.png': 'bmV3' };
  const fs = server(async () => {
    // The server answers the save with the pictures it read then; a picture changes after, and
    // its event reaches the editor first.
    const seq = fs.nextSeq();
    fs.send('files', { files: {}, images: fresh, revision: 'saved' });
    return Response.json({ revision: 'saved', images: old, seq });
  });
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  await settle(s);
  expect(Object.keys(s.imageFiles() ?? {})).toEqual(['pic.png']);
  expect(s.imageFiles()!['pic.png']).toEqual(
    (await import('../src/model/image-file')).fromWire(fresh)['pic.png'],
  );
});

it('#1073: a picture event during a save leaves the report the pictures on screen', async () => {
  const open: { s?: DiagramSession } = {};
  let reported: unknown = 'unread';
  const fs = server(async () => {
    // A newer file with a picture arrives while the save is in flight: it waits for the answer,
    // so the drawing on screen, laid out with no picture, stays until then.
    fs.send('source', { source: src('B'), revision: 'b2', images: { 'pic.png': 'bmV3' } });
    expect(open.s!.reportBlocked()).toBeNull();
    reported = open.s!.imageFiles();
    return Response.json({ revision: 'a2' });
  });
  const s = (open.s = await session());
  await s.openFileSession('a.draft');
  await settle(s);
  await s.typeSource(src('My edit'), 1);
  await s.settleSave();
  expect(reported).toBeUndefined();
});

it('#967: Keep on a layout preview never saves over a change made on disk meanwhile', async () => {
  const fs = server(async () => Response.json({ revision: 'a9' }));
  fs.disk['a.draft'] = {
    source: 'diagram "Probe" version=1\nnode a "A"\nnode b "B"\nedge ab a -> b\n',
    revision: 'a1',
  };
  const s = await session();
  (document as { hidden?: boolean }).hidden = true;
  await s.openFileSession('a.draft');
  await settle(s);
  s.setSelection([]);
  await s.previewShape({ direction: 'down' });
  expect(s.layoutPreview()?.file?.source).toContain('layout root');
  const changed =
    'diagram "Probe" version=1\nnode a "A changed elsewhere"\nnode b "B"\nedge ab a -> b\n';
  fs.push(changed, 'a2');
  await settle(s);
  // The preview was made from the older text: it ends, and Keep has nothing to save.
  expect(s.layoutPreview()).toBeNull();
  s.acceptPreview();
  await s.settleSave();
  await settle(s);
  expect(fs.puts).toEqual([]);
  expect(s.currentSource()).toBe(changed);
});

it('#968: Keep exact position never writes into another file opened after the drop', async () => {
  const fs = server(async (url, body) => {
    const file = url.includes('a.draft') ? 'a.draft' : 'b.draft';
    fs.disk[file] = { source: body.source, revision: `${file}-${fs.puts.length}` };
    return Response.json({ revision: fs.disk[file].revision });
  });
  const three = (label: string) =>
    `diagram "${label}" version=1\nnode a "A"\nnode b "B"\nnode c "C"\nedge ab a -> b\nedge bc b -> c\n`;
  fs.disk['a.draft'] = { source: three('Deck'), revision: 'a1' };
  fs.disk['b.draft'] = { source: three('Copy'), revision: 'b1' };
  const { toastMessage } = await import('../src/state/toast');
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  const before = JSON.stringify(s.doc);
  s.setSelection(['c']);
  const { a, c } = s.doc.layout.nodes;
  s.setDoc('layout', 'nodes', 'c', { ...c, x: a.x + 3, y: a.y + a.h + 41 });
  s.commit(before, 'Move');
  await settle(s);
  await s.settleSave();
  await settle(s);
  const action = toastMessage()?.action;
  expect(action?.label).toBe('Keep exact position');
  // In the file it was made in, the action saves the exact point.
  action!.run();
  await s.settleSave();
  await settle(s);
  expect(fs.disk['a.draft'].source).toMatch(/^stay c x=/m);
  await s.openFileSession('b.draft');
  await settle(s);
  const puts = fs.puts.length;
  action!.run();
  await s.settleSave();
  await settle(s);
  expect(fs.puts.slice(puts)).toEqual([]);
  expect(fs.disk['b.draft'].source).toBe(three('Copy'));
});

it('#1157: Duplicate while an outside revision draws selects the copy it saved', async () => {
  const fs = server(async () => Response.json({ revision: 'a3' }));
  const s = await session();
  await s.openFileSession('a.draft');
  await settle(s);
  s.setSelection(['a']);
  // A second editor saves; its revision is still laying out when Duplicate runs.
  fs.push(`${src('A on disk')}node b "From the other editor"\n`, 'a2');
  expect(s.fileCompiling()).toBe(true);
  s.duplicateSelection();
  await settle(s);
  await s.settleSave();
  await settle(s);
  const [copy] = s.selectedIds();
  expect(s.selectedIds()).toHaveLength(1);
  expect(copy).not.toBe('a');
  expect(s.doc.graph.nodes.find(n => n.id === copy)?.title).toBe('A on disk');
  // The copy is saved on top of the other editor's revision.
  expect(fs.puts.at(-1)?.source).toContain('From the other editor');
  expect(fs.puts[0]?.base).toBe('a2');
});
