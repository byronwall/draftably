// @vitest-environment jsdom
// Collapse, lay out and expand through the editor's own actions, in a browser document.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRoot } from 'solid-js';
import { expect, it } from 'vitest';
import { normalize } from '../src/model/document';

globalThis.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
const { createDiagramSession } = await import('../src/state/session');

const template = JSON.parse(
  readFileSync(path.join(__dirname, '../src/samples/guided-process.json'), 'utf8'),
);
const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, pinned: false });
const node = (id: string, parentId: string) => ({
  ...template.graph.nodes[0],
  id,
  title: id,
  parentId,
});
/** `outer` holds a, c and the tall `inner`, which holds n. */
const doc = normalize({
  ...template,
  settings: { ...template.settings, growContainers: true },
  graph: {
    nodes: [node('a', 'outer'), node('c', 'outer'), node('n', 'inner')],
    groups: [
      { id: 'outer', title: 'Outer', parentId: null },
      { id: 'inner', title: 'Inner', parentId: 'outer' },
    ],
    edges: [
      { id: 'ac', from: 'a', to: 'c' },
      { id: 'cn', from: 'c', to: 'n' },
    ],
  },
  collapsed: [],
  layout: {
    ...template.layout,
    intent: {},
    edges: {},
    containers: {
      outer: { padding: 24, direction: 'inherit' },
      inner: { padding: 24, direction: 'inherit' },
    },
    nodes: {
      outer: rect(100, 100, 700, 600),
      inner: rect(124, 152, 210, 524),
      n: rect(160, 600, 120, 44),
      a: rect(400, 152, 120, 44),
      c: rect(560, 152, 120, 44),
    },
  },
});

it('holds an expanded group in the group around it, and moves no card for a hidden expand', async () => {
  await createRoot(async dispose => {
    const s = createDiagramSession();
    s.restoreDocument(structuredClone(doc));
    const at = (id: string) => ({ ...s.doc.layout.nodes[id] }),
      holds = () => at('outer').y + at('outer').h >= at('inner').y + at('inner').h;
    s.toggleCollapse('inner');
    const run = await s.runLayout({
      algorithm: 'layered',
      direction: 'DOWN',
      mode: 'rebuild',
      scope: 'all',
    });
    expect(run.status).toBe('complete');
    const fitted = at('outer');
    // The case under test: the open frame is taller than the room the layout left below the card.
    expect(holds()).toBe(false);

    s.toggleCollapse('outer');
    s.toggleCollapse('inner');
    expect(at('outer')).toEqual(fitted);
    s.toggleCollapse('outer');
    expect(holds()).toBe(true);
    s.undo();
    expect(at('outer')).toEqual(fitted);
    dispose();
  });
});

it('keeps a group collapsed in a file while a layout pass runs', async () => {
  await createRoot(async dispose => {
    const s = createDiagramSession();
    await s.openSource(`diagram "Probe" version=1
group g "G"
node a "A" in=g
node b "B" in=g
node p "P"
edge pa p -> a
layout root flow direction=right
`);
    const run = s.runLayout({ algorithm: 'tidy', mode: 'pass', scope: 'all' });
    s.toggleCollapse('g');
    expect((await run).status).toBe('complete');
    expect(s.doc.collapsed).toEqual(['g']);
    dispose();
  });
});
