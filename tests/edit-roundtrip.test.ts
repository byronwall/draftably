// Every editor action, on every example file, in file mode. The browser applies an edit at once;
// the session then writes it to the source and draws the source again. The two must agree: what
// the saved file draws has the same objects, captions, members, links and colors the edit showed.
// An edit the file cannot take is refused with a message and the drawing goes back.
//
// A new editor action joins the matrix by adding a line to ACTIONS. KNOWN lists the edits that
// still disagree; each must keep failing until it is fixed, then leave the list.
//
// The matrix takes about 80 seconds, so it runs as `pnpm test:edits` (and in CI through
// `pnpm release:check`), not in `pnpm check:fast`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { setIcon, setObjectField } from '../src/model/edits';
import { headOf } from '../src/model/markers';
import type { Diagram } from '../src/model/types';
import type { DiagramSession } from '../src/state/session';

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('window', { setTimeout, clearTimeout });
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

const settle = async (s: DiagramSession) => {
  for (let i = 0; i < 400 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
};

type Kind = 'node' | 'group' | 'edge';
type Action = { name: string; on: Kind[]; run: (s: DiagramSession, id: string) => void };

// Each action as the editor calls it, with the selection already set to its target.
const ACTIONS: Action[] = [
  { name: 'duplicate', on: ['node', 'group'], run: s => s.duplicateSelection() },
  {
    name: 'copy and paste',
    on: ['node', 'group'],
    run: s => {
      s.copySelection();
      s.pasteFragment();
    },
  },
  { name: 'delete', on: ['node', 'group', 'edge'], run: s => s.deleteSelection() },
  { name: 'delete with contents', on: ['group'], run: s => s.deleteSelection(true) },
  { name: 'ungroup', on: ['group'], run: s => s.ungroupSelection() },
  { name: 'nudge', on: ['node', 'group'], run: s => s.nudgeSelection(24, 0) },
  { name: 'pin', on: ['node', 'group'], run: s => s.togglePin() },
  { name: 'color', on: ['node', 'group', 'edge'], run: s => s.setColor('teal') },
  { name: 'wrap in a group', on: ['node'], run: s => s.wrapSelection() },
  {
    name: 'size',
    on: ['node'],
    run: (s, id) => s.transact('Edit size', d => setObjectField(d, id, { size: 'large' })),
  },
  {
    name: 'line icon',
    on: ['edge'],
    run: (s, id) => s.transact('Edit icon', d => setIcon(d, id, 'lock')),
  },
  { name: 'reverse', on: ['edge'], run: s => s.reverseSelectedEdge() },
  { name: 'reset bends', on: ['edge'], run: s => s.resetSelectedBends() },
  { name: 'fit group', on: ['group'], run: s => s.fitSelectedContainer() },
  { name: 'quick extend', on: ['node'], run: s => s.quickExtend() },
  {
    name: 'rename',
    on: ['node', 'group', 'edge'],
    run: (s, id) => {
      s.startInlineEdit(id);
      if (s.codeEditId())
        return s.finishCodeEdit(s.codeDraft()!.token, { table: false, title: 'Renamed' });
      s.setInlineDraft('Renamed');
      s.finishInlineEdit(true);
    },
  },
];

/** What a reader sees of a drawing, by caption, so ids the save gives new objects do not count. */
function shape(d: Diagram, target = '') {
  const name = new Map<string, string>();
  for (const n of d.graph.nodes) name.set(n.id, `n:${n.title}`);
  for (const g of d.graph.groups) name.set(g.id, `g:${g.title}`);
  const of = (id: string | undefined) => (id ? (name.get(id) ?? '?') : '-');
  // Only the edited object's own color: others inherit a group's color when the file is drawn
  // again, which the browser does not copy before the save.
  const color = (id: string) => (id === target ? (d.styles[id]?.color ?? 'auto') : '');
  return {
    nodes: d.graph.nodes.map(n => `${of(n.id)} in ${of(n.parentId)} ${color(n.id)}`).sort(),
    groups: d.graph.groups.map(g => `${of(g.id)} in ${of(g.parentId)} ${color(g.id)}`).sort(),
    edges: d.graph.edges
      .map(
        e =>
          `${of(e.from)} -> ${of(e.to)} "${e.label}" ${headOf(e)}${e.directed ? '' : ' undirected'} ${color(e.id)}`,
      )
      .sort(),
  };
}

/** One target of each kind in a drawing: a top-level node, a group, a link. */
function targets(d: Diagram): [Kind, string][] {
  const out: [Kind, string][] = [];
  const node = d.graph.nodes.find(n => !n.parentId) ?? d.graph.nodes[0];
  if (node) out.push(['node', node.id]);
  const group = d.graph.groups[0];
  if (group) out.push(['group', group.id]);
  const edge = d.graph.edges[0];
  if (edge) out.push(['edge', edge.id]);
  return out;
}

/**
 * Edits whose saved file draws something else today, as `<example>: <action> on <kind> <id>`,
 * with what goes wrong. Fix one, then delete its line: the test fails while a fixed edit is listed.
 */
const KNOWN: Record<string, string> = {};

it('saves a box on a slide that shows a queue without its resource', async () => {
  const { createDiagramSession } = await import('../src/state/session');
  const s = createDiagramSession();
  await s.openSource(`deck "Boarding"
node seats "Seats" count=2
node guests "Guests" count=4 on=seats
node queue "Waiting" overflow-of=guests
slide waiting "Next departure"
show queue`);
  await s.showSlide('waiting');
  s.addNode({ title: 'Gate closes at noon' }, { x: 500, y: 420 });
  await settle(s);
  expect(s.currentSource()).toContain('Gate closes at noon');
  expect(s.doc.graph.nodes.find(n => n.id === 'queue')?.chart?.count).toBe(2);
});

it('duplicates the visible queue only when its file can accept the copy', async () => {
  const { createDiagramSession } = await import('../src/state/session');
  const { toastMessage } = await import('../src/state/toast');
  const s = createDiagramSession();
  const source = `node seats "Seats" count=2
node guests "Guests" on=seats count=4
units guests icon=user size=32 color=blue
node q "Waiting" overflow-of=seats
units q columns=4`;
  await s.openExampleSession('queue', 'Queue', source);
  await settle(s);
  const invalid = source.replace('columns=4', 'columns=0');
  await s.receiveSource(invalid);
  await settle(s);
  expect(s.sourceError()).toBeTruthy();
  s.setSelection(['q']);
  s.duplicateSelection();
  await settle(s);
  expect(s.currentSource()).toBe(invalid);
  expect(s.doc.graph.nodes).toHaveLength(3);
  expect(s.selectedIds()).toEqual(['q']);
  expect(toastMessage()?.text).not.toBe('Duplicated selection');
  await s.receiveSource(source);
  await settle(s);
  s.setSelection(['q']);
  s.duplicateSelection();
  await settle(s);
  const queues = s.doc.graph.nodes.filter(n => n.title === 'Waiting');
  expect(queues).toHaveLength(2);
  const copy = queues.find(n => n.id !== 'q')!;
  expect(copy.chart?.count).toBe(2);
  expect(copy.units?.icon).toBe('user');
  expect(copy.units?.size).toBe(queues.find(n => n.id === 'q')?.units?.size);
  expect(copy.units?.columns).toBe(4);
});

it('redraws the lines when only a style or a color changes, as a fresh open draws them', async () => {
  const { createDiagramSession } = await import('../src/state/session');
  const source = `theme bare
layout root flow direction=right
node a "API"
node b "B" color=teal
node c "C"
node d "DB"
node e "Events"
edge e1 a -> b
edge e2 b -> c
edge e3 b -> d
edge e4 b -> e`;
  const open = async (text: string) => {
    const s = createDiagramSession();
    await s.openExampleSession('lines', 'Lines', text);
    await settle(s);
    return s;
  };
  const paths = (s: DiagramSession) => s.routing().routes.map(r => [r.id, r.path]);
  const s = await open(source);
  let was = paths(s);
  for (const edit of [
    () => s.setAppearanceOverrides({ lines: 'curved' }, 'Edit lines'),
    () => (s.setSelection(['b']), s.setColor('auto')),
  ]) {
    edit();
    await settle(s);
    expect(paths(s)).not.toEqual(was);
    was = paths(s);
    expect(was).toEqual(paths(await open(s.currentSource()!)));
  }
});

const RUN = !!process.env.EDIT_MATRIX;
const dir = path.join(__dirname, '../examples');
const examples = readdirSync(dir)
  .filter(f => f.endsWith('.draft'))
  .sort();

it.runIf(RUN)('lists the examples the matrix runs over', () => {
  expect(examples.length).toBeGreaterThan(20);
});

for (const file of examples)
  it.runIf(RUN)(
    `saves every editor action on ${file} as the browser drew it`,
    async () => {
      const source = readFileSync(path.join(dir, file), 'utf8');
      const { createDiagramSession } = await import('../src/state/session');
      const { toastMessage } = await import('../src/state/toast');
      const probe = createDiagramSession();
      await probe.openExampleSession(`probe-${file}`, file, source);
      await settle(probe);
      if (probe.sourceError()) return;
      const failures: string[] = [];
      let ran = 0;
      for (const [kind, id] of targets(JSON.parse(JSON.stringify(probe.doc)))) {
        for (const action of ACTIONS.filter(a => a.on.includes(kind))) {
          const s = probe;
          s.setSelection([]);
          await s.openExampleSession(`${file}-${action.name}-${id}`, file, source);
          await settle(s);
          const opened = s.currentSource(),
            before = shape(s.doc, id),
            lastToast = toastMessage();
          s.setSelection([id]);
          try {
            action.run(s, id);
          } catch (error) {
            failures.push(`${action.name} on ${kind} ${id}: threw ${(error as Error).message}`);
            continue;
          }
          const shown = shape(s.doc, id);
          await settle(s);
          const saved = shape(s.doc, id),
            toast = toastMessage();
          // The edit changed nothing a reader sees: nothing to compare.
          if (JSON.stringify(shown) === JSON.stringify(before)) continue;
          ran++;
          const label = `${action.name} on ${kind} ${id}`;
          if (s.currentSource() === opened) {
            // Refused: it says why, and the drawing goes back.
            if (toast === lastToast) failures.push(`${label}: refused without a message`);
            if (JSON.stringify(saved) !== JSON.stringify(before))
              failures.push(`${label}: refused, but the drawing kept the edit`);
            continue;
          }
          if (JSON.stringify(saved) !== JSON.stringify(shown))
            failures.push(
              `${label}: saved file draws something else\n  shown ${JSON.stringify(diff(shown, saved))}`,
            );
        }
      }
      const key = (f: string) => `${file}: ${f.split(':')[0]}`,
        known = Object.keys(KNOWN).filter(k => k.startsWith(`${file}: `));
      expect(
        failures.filter(f => !(key(f) in KNOWN)),
        `${file}: ${ran} edits compared`,
      ).toEqual([]);
      // A listed edit that now saves as drawn is fixed: take it off KNOWN.
      expect(known.filter(k => !failures.some(f => key(f) === k))).toEqual([]);
    },
    120_000,
  );

// A copy is a new declaration, so it must carry every attribute of the original, not a fixed few.
it('duplicates a node, a group and a connection with all their attributes', async () => {
  const source = `diagram "Copies" version=1
~node a "Alpha" icon=database icon-pos=top href="https://x.dev" count=3 was="Old" color=teal
~group g "Team" href="https://x.dev" frame=soft fold=never was="Crew"
node b "Beta" in=g
-edge e a -> b "sends" constraint=false head=diamond tail=circle kind=async
group constructor "Destination"
edge dest a -> constructor "delivers"
`;
  const { createDiagramSession } = await import('../src/state/session');
  const { readSource, printSource } = await import('../src/dsl/syntax');
  const s = createDiagramSession();
  await s.openExampleSession('copies', 'copies.draft', source);
  await settle(s);
  expect(s.sourceError()).toBeFalsy();
  for (const id of ['a', 'g']) {
    s.setSelection([id]);
    s.duplicateSelection();
    await settle(s);
  }
  s.setSelection(['a', 'b', 'constructor']);
  s.duplicateSelection();
  await settle(s);
  const box = s.doc.graph.groups.find(g => g.id !== 'constructor' && g.title === 'Destination');
  expect(box).toBeDefined();
  expect(s.doc.graph.edges.some(e => e.to === box!.id && e.label === 'delivers')).toBe(true);
  const lines = printSource(readSource(s.currentSource())).split('\n');
  // Every attribute of the original is on its copy, whatever the copy is called.
  for (const original of lines.filter(l => /^[~-](node a|group g|edge e) /.test(l))) {
    const attrs = original.split(' ').filter(w => w.includes('=') && !w.startsWith('"'));
    const head = original.slice(0, original.indexOf(' ')),
      command = head.replace(/^[+~.-]/, ''),
      label = /"[^"]*"/.exec(original)![0].slice(0, -1),
      copies = lines.filter(
        l =>
          l !== original && l.replace(/^[+~.-]/, '').startsWith(command + ' ') && l.includes(label),
      );
    expect(copies.length, original).toBeGreaterThan(0);
    for (const copy of copies) {
      expect(copy.startsWith(head + ' '), `${copy} keeps ${head}`).toBe(true);
      for (const attr of attrs.filter(a => !a.startsWith('in=')))
        expect(copy, attr).toContain(attr);
    }
  }
});

/** The lines one drawing has and the other lacks. */
function diff(a: ReturnType<typeof shape>, b: ReturnType<typeof shape>) {
  const out: Record<string, { shown: string[]; saved: string[] }> = {};
  for (const k of Object.keys(a) as (keyof typeof a)[]) {
    const shown = a[k].filter(x => !b[k].includes(x)),
      saved = b[k].filter(x => !a[k].includes(x));
    if (shown.length || saved.length) out[k] = { shown, saved };
  }
  return out;
}

async function openExample(file: string) {
  const source = readFileSync(path.join(dir, file), 'utf8');
  const { createDiagramSession } = await import('../src/state/session');
  const s = createDiagramSession();
  await s.openExampleSession(file, file, source);
  await settle(s);
  expect(s.sourceError()).toBeFalsy();
  return s;
}

// A cell's `span` is refused outside a cells layout, and the copy of a cells container is plain.
it('duplicates a cells container: the copy is saved, without the spans', async () => {
  const s = await openExample('tcp-header.draft');
  const before = s.currentSource();
  s.setSelection(['tcp']);
  s.duplicateSelection();
  await settle(s);
  expect(s.sourceError()).toBeFalsy();
  expect(s.currentSource().split('\n').length).toBeGreaterThan(before.split('\n').length);
});

it.each([
  ['tcp-header.draft', 'sport'],
  ['prompt-request.draft', 'cp'],
])('duplicates %s field %s without saving a free position', async (file, id) => {
  const s = await openExample(file);
  const original = s.doc.graph.nodes.find(n => n.id === id)!;
  s.setSelection([id]);
  s.duplicateSelection();
  await settle(s);
  const [copy] = s.selectedIds();
  expect(copy).not.toBe(id);
  expect(s.doc.graph.nodes.find(n => n.id === copy)).toEqual({ ...original, id: copy });
  expect(s.currentSource()).not.toMatch(/^(near|nudge|stay|pin) /m);
});

it('keeps dates on a duplicated milestone and a pasted timeline row', async () => {
  const s = await openExample('roadmap.draft');
  for (const id of ['beta', 'rank']) {
    s.setSelection([id]);
    if (id === 'rank') s.setColor('red');
    const original = s
      .currentSource()
      .split('\n')
      .find(l => l.startsWith(`milestone ${id} `) || l.startsWith(`node ${id} `))!;
    if (id === 'beta') s.duplicateSelection();
    else {
      const clipboard = JSON.parse(JSON.stringify(s.copySelection()));
      s.setSelection(['api']);
      s.pasteFragment(clipboard);
      // Delete before the paste redraws must not remove the last selection and its links.
      s.deleteSelection();
    }
    await settle(s);
    const [copy] = s.selectedIds();
    expect(s.doc.graph.nodes.some(n => n.id === 'api')).toBe(true);
    expect(s.doc.graph.edges.some(e => e.id === 'e2')).toBe(true);
    expect(copy).not.toBe(id);
    expect(s.currentSource().split('\n')).toContain(original.replace(` ${id} `, ` ${copy} `));
    expect(s.doc.layout.timelines?.some(t => t.ids.includes(copy))).toBe(true);
  }
});

it('reports the duplicate after a column reorder and the reason for a refused copy', async () => {
  const { toastMessage } = await import('../src/state/toast');
  const { createDiagramSession } = await import('../src/state/session');
  const s = createDiagramSession();
  await s.openExampleSession(
    'column',
    'column.draft',
    `group clients "Clients"
node a "Alpha" in=clients
node b "Beta" in=clients
layout clients column
`,
  );
  await settle(s);
  s.setSelection(['a']);
  s.duplicateSelection();
  await settle(s);
  expect(s.doc.graph.nodes).toHaveLength(3);
  expect(toastMessage()?.text).toMatch(/only · Duplicated selection/);
  // A position correction can make a second save for the same duplicate.
  const free = await openExample('code-review.draft');
  free.setSelection(['report']);
  free.duplicateSelection();
  await settle(free);
  expect(toastMessage()?.text).toMatch(/only · Duplicated selection/);
  const table = await openExample('billing-schema.draft');
  const before = table.currentSource();
  table.setSelection(['users']);
  table.duplicateSelection();
  await settle(table);
  expect(table.currentSource()).toBe(before);
  expect(toastMessage()?.text).toContain('A table is copied in the source');
  expect(table.selectedIds()).toEqual(['users']);
});

it('keeps both named ends when copying a callout with its listings', async () => {
  const s = await openExample('code-review.draft');
  s.setSelection(['sql', 'fix']);
  s.pasteFragment(JSON.parse(JSON.stringify(s.copySelection())));
  await settle(s);
  const edge = s.doc.graph.edges.find(e => s.selection().has(e.from) && s.selection().has(e.to));
  expect(edge).toMatchObject({ fromRange: 'scan2', toRange: 'one' });
  const ranges = (id: string) => s.doc.graph.nodes.find(n => n.id === id)?.code?.ranges;
  for (const [copy, original] of [
    [edge!.from, 'sql'],
    [edge!.to, 'fix'],
  ]) {
    expect(copy).not.toBe(original);
    expect(ranges(copy)).toEqual(ranges(original));
  }
  // Only the pattern follows the query when a new line shifts the copy's body.
  const copy = edge!.from;
  s.startCodeEdit(copy);
  const { token, open } = s.codeDraft()!;
  s.finishCodeEdit(token, { ...open, body: ['  -- comment', ...open.body] });
  await settle(s);
  expect(ranges(copy)).toMatchObject([
    { name: 'scan1', from: 2, to: 4 },
    { name: 'scan2', from: 6, to: 8 },
  ]);
});

it('duplicates a sequence band with the reply attached to the new call', async () => {
  const s = await openExample('checkout-sequence.draft');
  s.setSelection(['server']);
  s.duplicateSelection();
  await settle(s);
  const copies = s.doc.graph.edges.filter(
    e => s.selection().has(e.from) && s.selection().has(e.to),
  );
  const call = copies.find(e => e.message === 'call');
  expect(call).toBeDefined();
  expect(call!.id).not.toBe('m3');
  expect(copies.find(e => e.message === 'reply')?.replyTo).toBe(call!.id);
});

it.each([
  ['roadmap.draft', 'plan'],
  ['release-investigation.draft', 'history'],
])(
  '#1158: duplicating the whole timeline in %s keeps the dates of all its marks',
  async (file, id) => {
    const s = await openExample(file);
    const dated = () => s.currentSource().match(/^(node|milestone) .* (at|from)=/gm) ?? [];
    const before = dated().length;
    s.setSelection([id]);
    s.duplicateSelection();
    await settle(s);
    expect(s.sourceError()).toBeFalsy();
    expect(dated()).toHaveLength(before * 2);
    const [copy] = s.selectedIds();
    expect(copy).not.toBe(id);
    expect(s.doc.layout.timelines?.some(t => t.scope === copy)).toBe(true);
  },
);
