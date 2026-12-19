// Held edits: an edit that is not on disk and needs the user (a held conflict, a failed save, a
// Source draft) is one thing to every check that asks for it.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { DiagramSession } from '../src/state/session';

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal('document', {
    title: '',
    createElement: () => ({
      getContext: () => ({ measureText: (text: string) => ({ width: text.length * 7 }) }),
    }),
  });
});
afterAll(() => vi.unstubAllGlobals());

const src = (label: string) => `diagram "Probe" version=1\nnode a "${label}"\n`;
const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 200 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};

/** A file server that takes every save. */
function server() {
  let clock = 0;
  const disk = { source: src('A on disk'), revision: 'a1' };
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
    if (init?.method === 'PUT') {
      const { source } = JSON.parse(String(init.body));
      puts.push(source);
      Object.assign(disk, { source, revision: `s${puts.length}` });
      return Response.json({ revision: disk.revision, seq: ++clock });
    }
    return Response.json({ name: 'a.draft', path: '/a.draft', ...disk, seq: ++clock });
  });
  const push = (source: string, revision: string) => {
    Object.assign(disk, { source, revision });
    streams
      .at(-1)!
      .dispatchEvent(
        new MessageEvent('source', { data: JSON.stringify({ source, revision, seq: ++clock }) }),
      );
  };
  return { puts, push, disk };
}

async function open() {
  const fs = server();
  const s = (await import('../src/state/session')).createDiagramSession();
  await s.openFileSession('a.draft');
  await settle(s);
  return { fs, s };
}

/** Hold `text` typed in Source: its first key came before an outside change. */
async function holdDraft(s: DiagramSession, fs: ReturnType<typeof server>, text: string) {
  const firstKey = s.sourceBase(); // the Source panel sends its keys after a pause
  fs.push(src('Outside edit'), 'a2');
  await settle(s);
  await s.typeSource(text, 1, firstKey);
  await s.settleSave();
  await settle(s);
}

it('#1021: an empty Source text held as the proposal can be saved over the file', async () => {
  const { fs, s } = await open();
  await holdDraft(s, fs, '');
  expect(s.fileStatus()).toBe('conflict');
  expect(s.conflictProposal()).toBe('');
  s.saveProposalOverDisk();
  await s.settleSave();
  await settle(s);
  expect(fs.puts).toEqual(['']);
  expect(s.fileStatus()).toBe('saved');
});

it('#1021: an empty held proposal still refuses other edits until the user chooses', async () => {
  const { fs, s } = await open();
  await holdDraft(s, fs, '');
  await s.typeSource(src('Typed later'), 2);
  await s.settleSave();
  await settle(s);
  expect(fs.puts).toEqual([]);
  expect(s.conflictProposal()).toBe('');
});

it('#1019: Source text that does not compile keeps the file open', async () => {
  const { s } = await open();
  await s.typeSource('diagram "Probe" version=1\nnode a "unclosed\n', 1);
  await settle(s);
  expect(s.sourceDraft()).not.toBeNull();
  expect(s.pendingEdit()).toBe(true);
  expect(s.leaveBlocked()).toBe(true);
});

it('#1019: a valid draft whose drawing an outside change superseded is held, not stranded', async () => {
  const { fs, s } = await open();
  const typed = s.typeSource(src('Mine'), 1);
  fs.push(src('Outside edit'), 'a2'); // redraws while the draft compiles
  await typed;
  await s.settleSave();
  await settle(s);
  expect(s.sourceDraft()).toBeNull();
  expect(s.conflictProposal()).toBe(src('Mine'));
  expect(s.currentSource()).toBe(src('Outside edit'));
});

it('#1019: Keep file drops a Source draft typed during the conflict', async () => {
  const { fs, s } = await open();
  await holdDraft(s, fs, src('Mine'));
  await s.typeSource(src('Mine, more'), 2); // typed while the conflict shows
  s.keepDiskVersion();
  expect(s.sourceDraft()).toBeNull();
  await s.typeSource(src('After keep'), 3);
  await s.settleSave();
  await settle(s);
  expect(s.conflictProposal()).toBeNull();
  expect(fs.puts).toEqual([src('After keep')]);
});

it('#1070: Save my edit on a conflict held from a whole-file edit lands over the newer file', async () => {
  const { fs, s } = await open();
  // A second editor writes the file inside the save's PUT window: the save meets a 409.
  const served = globalThis.fetch;
  let first = true;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT' && first) {
      first = false;
      fs.push(src('Second editor'), 'a3');
      return Response.json(
        { source: src('Second editor'), revision: 'a3', seq: 1e9 },
        { status: 409 },
      );
    }
    return served(url, init);
  });
  expect(await s.commitSource(src('Properties edit'), 'Edit', 'edited')).toBe(true);
  await s.settleSave();
  await settle(s);
  expect(s.conflictProposal()).toBe(src('Properties edit'));
  expect(s.currentSource()).toBe(src('Second editor'));
  s.saveProposalOverDisk();
  await s.settleSave();
  await settle(s);
  expect(fs.disk.source).toBe(src('Properties edit'));
  expect(s.fileStatus()).toBe('saved');
});
