// A timeline is a display list the compiler makes. Right after an edit, before the save compiles,
// the editor must already draw the timeline the edited source plans: no old row, title or link.
// The compiled drawing is the source of truth, so each check compares the drawing right after the
// edit with the drawing once the compile has landed.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { unwrap } from 'solid-js/store';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as edits from '../src/model/edits';
import { placedItems } from '../src/runtime/geometry';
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
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
});
afterAll(() => vi.unstubAllGlobals());

const example = (name: string) =>
  readFileSync(path.join(__dirname, `../examples/${name}.draft`), 'utf8');
const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 400 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};
async function open(name: string) {
  const s = (await import('../src/state/session')).createDiagramSession();
  await s.openExampleSession(`optimistic-${name}`, name, example(name));
  await settle(s);
  return s;
}

/**
 * What the editor draws of its timelines now: the marks, the links, and each member's box. A
 * timeline in a group is read from that group's corner: where the layout engines put the group
 * among the other objects is known only once the compile lands, as for any edit.
 */
function drawn(s: DiagramSession) {
  const doc = unwrap(s.doc),
    timelines = doc.layout.timelines ?? [];
  const boxes: Record<string, unknown> = {};
  for (const t of timelines) {
    const group = doc.layout.nodes[t.scope],
      o = group ?? { x: 0, y: 0 };
    if (group) boxes[t.scope] = { w: group.w, h: group.h };
    for (const id of [
      ...t.ids,
      ...doc.graph.groups.filter(g => (g.parentId ?? 'root') === t.scope).map(g => g.id),
    ]) {
      // A member the drawing has no box for is a row the edit removed and the list still names.
      const r = doc.layout.nodes[id];
      boxes[id] = r ? { x: r.x - o.x, y: r.y - o.y, w: r.w, h: r.h } : 'no box';
    }
  }
  return structuredClone({
    timelines: timelines.map(t => {
      const group = doc.layout.nodes[t.scope];
      return group ? { ...t, x: t.x - group.x, y: t.y - group.y } : t;
    }),
    boxes,
    edges: Object.keys(placedItems(s.doc, s.sceneRects(), s.routes()).edges).sort(),
  });
}

const text = (s: DiagramSession) =>
  (unwrap(s.doc).layout.timelines ?? []).flatMap(t =>
    [...t.under, ...t.over].flatMap(m => (m.k === 'text' ? [m.text] : [])),
  );

/** The dated rows of the open file's timelines that have a title. */
const rows = (s: DiagramSession) =>
  (s.doc.layout.timelines ?? []).flatMap(t =>
    t.ids.filter(id => s.doc.graph.nodes.some(n => n.id === id && n.title)),
  );

function rename(s: DiagramSession, id: string, title: string) {
  s.startInlineEdit(id);
  s.setInlineDraft(title);
  s.finishInlineEdit(true);
}

function remove(s: DiagramSession, id: string) {
  s.setSelection([id]);
  s.deleteSelection();
}

it('draws a renamed row with its new title at once, as the compile then draws it', async () => {
  const s = await open('roadmap');
  const id = rows(s)[0],
    old = s.doc.graph.nodes.find(n => n.id === id)!.title;
  expect(text(s).join('\n')).toContain(old);
  rename(s, id, 'Renamed row');
  expect(s.fileCompiling()).toBe(true);
  const now = drawn(s),
    shown = text(s).join('\n');
  expect(shown).toContain('Renamed row');
  expect(shown).not.toContain(old);
  await settle(s);
  expect(now).toEqual(drawn(s));
});

it('removes a deleted row and its links at once, as the compile then draws it', async () => {
  const s = await open('roadmap');
  const t = s.doc.layout.timelines![0],
    [edge, link] = Object.entries(t.links!)[0],
    id = link.from;
  expect(drawn(s).edges).toContain(edge);
  remove(s, id);
  expect(s.fileCompiling()).toBe(true);
  const now = drawn(s);
  expect(now.timelines[0].ids).not.toContain(id);
  expect(Object.keys(now.timelines[0].links ?? {})).not.toContain(edge);
  // Public geometry reads the same list: it must not report a link the graph no longer has.
  expect(now.edges).not.toContain(edge);
  expect(now.boxes[id]).toBeUndefined();
  await settle(s);
  expect(now).toEqual(drawn(s));
});

it('keeps a resize of a timeline group, and saves it', async () => {
  const s = await open('release-investigation');
  const was = { ...s.doc.layout.nodes.history };
  s.setSelection(['history']);
  s.transact('Resize', d => edits.setGeometry(d, 'history', 'w', was.w + 60));
  expect(s.currentSource()).toMatch(/layout history timeline[^\n]* min-width=/);
  const now = drawn(s);
  expect((now.boxes.history as { w: number }).w).toBeGreaterThan(was.w);
  await settle(s);
  expect(now).toEqual(drawn(s));
});

it('leaves a timeline group where it is when a row in it is renamed', async () => {
  const s = await open('roadmap');
  const was = { ...s.doc.layout.nodes.plan };
  rename(s, rows(s)[0], 'Renamed row');
  // The rename fits the group round its rows again; the file does not keep that.
  expect({ ...s.doc.layout.nodes.plan }).toMatchObject({ x: was.x, y: was.y });
  await settle(s);
  expect({ ...s.doc.layout.nodes.plan }).toMatchObject({ x: was.x, y: was.y });
});

// Every titled row of every timeline example: a rename, then a delete, each compared with its
// compile. `checked` counts the comparisons, so an example that loses its timeline shows up.
it('matches the compiled drawing after a rename and a delete of each row of each example', async () => {
  let checked = 0;
  const off: string[] = [];
  for (const name of ['bug-timeline', 'release-investigation', 'roadmap']) {
    const s = await open(name);
    for (const id of rows(s)) {
      for (const [label, edit] of [
        ['rename', () => rename(s, id, `Renamed ${id} with a longer title`)],
        ['delete', () => remove(s, id)],
      ] as const) {
        const before = s.currentSource();
        edit();
        // An edit the file refuses changes nothing: there is no optimistic drawing to check.
        if (s.currentSource() === before) continue;
        const now = drawn(s);
        await settle(s);
        checked++;
        try {
          expect(now).toEqual(drawn(s));
        } catch {
          off.push(`${name} ${label} ${id}`);
        }
      }
    }
  }
  expect(off).toEqual([]);
  expect(checked).toBe(72);
  // 72 compiles in one test: about 1.5 s alone, past vitest's 5 s default on a loaded runner.
}, 30_000);

// #1034 (X2): a second row delete made while the first one compiles waits for that compile. Until
// it is planned, the drawing must not keep the row's bar, title or link.
it('takes a second quick row delete off the drawing while it waits for the compile', async () => {
  const s = await open('roadmap');
  const links = s.doc.layout.timelines![0].links!,
    [first, second] = ['index', 'api'],
    edge = Object.keys(links).find(id => links[id].from === second)!;
  const title = s.doc.graph.nodes.find(n => n.id === second)!.title;
  remove(s, first);
  remove(s, second);
  expect(s.fileCompiling()).toBe(true);
  const now = drawn(s);
  expect(now.timelines[0].ids).not.toContain(second);
  expect(Object.keys(now.timelines[0].links ?? {})).not.toContain(edge);
  expect(now.edges).not.toContain(edge);
  expect(text(s)).not.toContain(title);
  await settle(s);
  expect(drawn(s).timelines[0].ids).not.toContain(second);
  expect(text(s)).not.toContain(title);
});
