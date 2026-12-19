// @vitest-environment jsdom
// Two editors on one page hold separate state (#475), even for the same text: an edit, a
// selection, an undo or a save in one leaves the other as it was. jsdom has no workers, so both
// compile on the main thread and meet the same compile and routing caches.
import { afterEach, expect, it } from 'vitest';

globalThis.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as never;
const { mountEditor } = await import('../src/editor/mount');
const { sessionOf } = await import('../src/editor/internal');
const { activeSession, setActiveSession } = await import('../src/state/active-session');
const { runCanvasCommand } = await import('../src/state/canvas-commands');

const source = 'node a "A"\nnode b "B"\nedge e a -> b\n';
const mounted: Array<{ destroy(): void }> = [];
afterEach(() => mounted.splice(0).forEach(e => e.destroy()));

async function pair() {
  const changes: string[][] = [[], []];
  const editors = [0, 1].map(i => {
    const host = document.createElement('div');
    document.body.append(host);
    const editor = mountEditor(host, {
      source,
      onChange: next => changes[i].push(next),
    });
    mounted.push(editor);
    return editor;
  });
  await Promise.all(editors.map(e => e.ready));
  const [left, right] = editors.map(sessionOf);
  return { editors, left, right, changes };
}

type Session = ReturnType<typeof sessionOf>;
/** Wait until a session has no compile or layout running. */
async function idle(...all: Session[]) {
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 10));
    if (all.every(s => !s.fileCompiling() && !s.layoutBusy())) return;
  }
  throw Error('session did not settle');
}

/** What one editor holds that another editor's work must not change. */
const held = (s: Session) =>
  JSON.stringify({
    layout: s.doc.layout.nodes,
    graph: s.doc.graph,
    selected: s.selectedIds(),
    canUndo: s.canUndo(),
    source: s.currentSource(),
  });

it('an edit, selection, undo and save (onChange) in one editor leave the other alone', async () => {
  const { editors, left, right, changes } = await pair();
  expect(left.doc).not.toBe(right.doc);
  const rightBefore = held(right),
    leftSource = left.currentSource();

  editors[0].select(['a']);
  expect(left.nudgeSelection(40, 0)).toBe(true);
  await idle(left, right);
  expect(left.currentSource()).not.toBe(leftSource);
  expect(left.canUndo()).toBe(true);
  // The editor saves through onChange: the first one reports its text, the other nothing.
  expect(changes[0].length).toBeGreaterThan(0);
  expect(held(right)).toBe(rightBefore);
  expect(changes[1]).toEqual([]);

  // The other editor edits on its own, and its undo does not reach the first.
  const leftAfter = held(left);
  editors[1].select(['b']);
  right.nudgeSelection(0, 30);
  await idle(left, right);
  expect(right.currentSource()).not.toBe(leftSource);
  expect(held(left)).toBe(leftAfter);
  right.undo();
  await idle(left, right);
  expect(right.currentSource()).toBe(leftSource);
  expect(held(left)).toBe(leftAfter);

  left.undo();
  await idle(left, right);
  expect(left.currentSource()).toBe(leftSource);
  expect(left.selectedIds()).toEqual(['a']);
  expect(right.selectedIds()).toEqual(['b']);
});

it('a shortcut command acts on the active editor only', async () => {
  const { editors, left, right } = await pair();
  editors[1].select(['b']);
  right.nudgeSelection(0, 30);
  editors[0].select(['a']);
  left.nudgeSelection(30, 0);
  await idle(left, right);
  const rightAfter = held(right);

  setActiveSession(left);
  expect(activeSession()).toBe(left);
  runCanvasCommand('undo');
  await idle(left, right);
  expect(left.canUndo()).toBe(false);
  expect(held(right)).toBe(rightAfter);

  // Destroying the active editor leaves no target for later commands.
  editors[0].destroy();
  expect(() => activeSession()).toThrow();
});

it("one editor's redraw does not rewrite the other's icons or folds", async () => {
  // Same text, so both editors get one compiled scene from the main-thread cache.
  const text = (icon: string) => `node a "A" icon=${icon}\nnode b "B"\nedge e a -> b\n`;
  const editors = [0, 1].map(() => {
    const host = document.createElement('div');
    document.body.append(host);
    const editor = mountEditor(host, { source: text('star') });
    mounted.push(editor);
    return editor;
  });
  await Promise.all(editors.map(e => e.ready));
  const [left, right] = editors.map(sessionOf);
  expect(Object.keys(right.doc.icons ?? {})).toEqual(['star']);
  const before = JSON.stringify(right.doc);

  await editors[0].update(text('heart'));
  await idle(left, right);
  expect(Object.keys(left.doc.icons ?? {})).toEqual(['heart']);
  expect(JSON.stringify(right.doc)).toBe(before);
});

it('a projected document shares no object with its scene, for every example', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { compile } = await import('../src/dsl/compile');
  const { projectScene } = await import('../src/dsl/project');
  const { isDeckSource } = await import('../src/state/session/deck');
  const { join } = await import('node:path');
  const dir = join(__dirname, '../examples');
  const objects = (root: unknown) => {
    const seen = new Set<object>();
    const walk = (v: unknown) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      for (const child of v instanceof Map ? v.values() : Object.values(v)) walk(child);
    };
    walk(root);
    return seen;
  };
  const files = readdirSync(dir).filter(f => f.endsWith('.draft'));
  let checked = 0;
  for (const file of files) {
    const source = readFileSync(join(dir, file), 'utf8');
    if (isDeckSource(source)) continue;
    const scene = await compile(source);
    const inScene = objects(scene);
    const shared = [...objects(projectScene(scene))].filter(o => inScene.has(o));
    expect(shared, file).toEqual([]);
    checked++;
  }
  expect(checked).toBeGreaterThan(20);
}, 60_000);

it('two editors on one page draw no element id twice', async () => {
  await pair();
  const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
  expect(ids.length).toBeGreaterThan(2);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});

it('Space held in one editor ends when the user moves to the other', async () => {
  const { handleCanvasKey, handleKeyUp } = await import('../src/state/canvas-keyboard');
  const { editors, left, right } = await pair();
  const key = (type: string, host: Element) => {
    const e = new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true });
    Object.defineProperty(e, 'target', { value: host });
    return e;
  };
  const [leftHost, rightHost] = editors.map(e => sessionOf(e).canvasElement()!);
  setActiveSession(left);
  handleCanvasKey(key('keydown', leftHost));
  expect(left.spaceHeld()).toBe(true);
  // A press in the other editor makes it active; Space comes up there.
  setActiveSession(right);
  handleKeyUp(key('keyup', rightHost));
  expect(left.spaceHeld()).toBe(false);
  expect(right.spaceHeld()).toBe(false);
});
