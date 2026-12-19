import { afterAll, expect, it, vi } from 'vitest';
import type { DiagramSession } from '../src/state/session';

afterAll(() => vi.unstubAllGlobals());

// One session for the file: the tests run in order and later ones start from earlier state.
let shared: DiagramSession | undefined;
const session = async () =>
  (shared ??= (await import('../src/state/session')).createDiagramSession());

it('keeps the first title edit on a new file-mode shape and selects its source id', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('window', {
    setTimeout,
    clearTimeout,
  });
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

  const s = await session();
  await s.openExampleSession(
    'title-race',
    'Title race',
    'diagram "Title race" version=1\nnode start "Start"\n',
  );

  s.quickExtend();
  for (let i = 0; i < 20 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
  expect(s.selectedIds()).toEqual(['next-step']);
  expect(s.inlineEditId()).toBe('next-step');

  s.setInlineDraft('Approve request');
  s.finishInlineEdit(true);
  for (let i = 0; i < 20 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));

  expect(s.currentSource()).toContain('node next-step "Approve request"');
  expect(s.selectedIds()).toEqual(['next-step']);
});

it('keeps a title finished while the new shape is still compiling', async () => {
  const s = await session();
  s.quickExtend();
  // Finish before the add's compile ends: the edit waits for it instead of being refused.
  expect(s.fileCompiling()).toBe(true);
  s.setInlineDraft('Ship order');
  s.finishInlineEdit(true);
  for (let i = 0; i < 40 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));

  expect(s.currentSource()).toMatch(/node \S+ "Ship order"/);
});

it('releases cached-page streams and catches up when the file page returns', async () => {
  const page = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  vi.stubGlobal('window', page);
  const streams: FakeEventSource[] = [];
  class FakeEventSource extends EventTarget {
    close = vi.fn();
    constructor(readonly url: string) {
      super();
      streams.push(this);
    }
  }
  vi.stubGlobal('EventSource', FakeEventSource);
  let source = 'diagram "File" version=1\nnode a "Before leaving"\n';
  vi.stubGlobal('fetch', async () =>
    Response.json({ name: 'file.draft', path: '/file.draft', source, revision: source }),
  );
  const s = await session();
  await s.openFileSession('one.draft');
  await s.openFileSession('two.draft');
  expect(streams[0].close).toHaveBeenCalledOnce();
  expect(streams[1].url).toMatch(/^\.\/api\/events\?file=two\.draft&client=\w+$/);

  page.dispatchEvent(new Event('pagehide'));
  expect(streams[1].close).toHaveBeenCalledOnce();
  streams[1].dispatchEvent(new Event('error'));
  expect(s.fileStatus()).toBe('saved');

  source = 'diagram "File" version=1\nnode a "Changed while away"\n';
  const restored = Object.assign(new Event('pageshow'), { persisted: true });
  page.dispatchEvent(restored);
  expect(streams).toHaveLength(3);
  streams[2].dispatchEvent(new Event('open'));
  await vi.waitFor(() => expect(s.currentSource()).toContain('Changed while away'));

  await s.openExampleSession('scratch', 'Scratch', 'node a "Scratch"\n');
  expect(streams[2].close).toHaveBeenCalledOnce();
  page.dispatchEvent(restored);
  expect(streams).toHaveLength(3);
});

it('keeps framing through a theme change, in a document and in a file', async () => {
  const s = await session();
  const framing = {
    heading: { title: 'T', subtitle: 'Why' },
    notes: [{ text: 'Scope' }],
    legend: [{ color: 'blue', label: 'Blue' }],
    states: [{ id: 's', label: 'S', ids: [] }],
  };
  s.closeFileSession();
  s.setDoc('appearance', { ...s.doc.appearance, ...framing } as never);
  s.chooseTheme('ink');
  expect(s.doc.appearance).toMatchObject({ theme: 'ink', ...framing });

  const source = [
    'diagram "Framed" version=1',
    'subtitle "Why it matters"',
    'note "Scope"',
    'legend blue "Blue"',
    'node a "A" color=blue',
    'node b "B"',
    'edge m1 a -> b "1"',
    'state s "S" m1',
    'layout root sequence',
  ].join('\n');
  await s.openExampleSession('framed', 'Framed', source);
  s.chooseTheme('ink');
  for (let i = 0; i < 20 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
  const saved = s.currentSource();
  expect(saved).toContain('theme ink');
  for (const line of source.split('\n')) expect(saved).toContain(line);
  s.undo();
  for (let i = 0; i < 20 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
  expect(s.currentSource().trim()).toBe(source);
});

it('draws typed source, keeps the last valid drawing for a broken line, and undoes one step', async () => {
  const s = await session();
  const source = 'diagram "Typed" version=1\nnode a "Start"\nnode b "End"\nedge ab a -> b\n';
  await s.openExampleSession('typed', 'Typed', source);
  const title = (id: string) => s.doc.graph.nodes.find(n => n.id === id)?.title;

  await s.typeSource(source.replace('"Start"', '"Sta"'), 1);
  const typed = source.replace('"Start"', '"Started"');
  await s.typeSource(typed, 1);
  expect(title('a')).toBe('Started');
  expect(s.currentSource()).toBe(typed);

  const broken = `${typed}edge bad a -> nowhere\n`;
  await s.typeSource(broken, 1);
  expect(s.sourceError()?.line).toBe(5);
  expect(s.sourceDraft()).toBe(broken);
  expect(s.currentSource()).toBe(typed);
  expect(title('a')).toBe('Started');

  await s.typeSource(typed, 1);
  expect(s.sourceError()).toBeNull();
  expect(s.sourceDraft()).toBeNull();

  // Both valid texts typed in one focus of the panel undo together.
  s.undo();
  for (let i = 0; i < 20 && s.fileCompiling(); i++)
    await new Promise(resolve => setTimeout(resolve, 0));
  expect(s.currentSource()).toBe(source);
  expect(title('a')).toBe('Start');
});

it('saves Inspector fields through the session, and clears them', async () => {
  const edits = await import('../src/model/edits');
  const s = await session();
  const settled = async () => {
    for (let i = 0; i < 100 && s.fileCompiling(); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  await s.openExampleSession(
    'fields',
    'Fields',
    'diagram "Fields" version=1\ngroup g "G"\nnode a "A" in=g\nnode b "B"\nedge e a -> b\n',
  );
  s.setSelection(['g']);
  s.transact('Edit fold', d => edits.setObjectField(d, 'g', { fold: 'never' }));
  expect(await settled()).toContain('group g "G" fold=never');
  s.setSelection(['e']);
  s.transact('Edit constraint', d => edits.setEdge(d, 'e', { constraint: false }));
  expect(await settled()).toContain('edge e a -> b constraint=false');
  s.transact('Edit constraint', d => edits.setEdge(d, 'e', { constraint: undefined }));
  expect(await settled()).not.toContain('constraint');
});

it('keeps a box released in a Direction preview through the next Direction and Keep', async () => {
  const fs = await import('node:fs');
  const s = await session();
  (document as { hidden?: boolean }).hidden = true;
  const settled = async () => {
    for (let i = 0; i < 100 && (s.fileCompiling() || s.layoutBusy()); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  const checkout = fs.readFileSync('examples/checkout.draft', 'utf8');
  await s.openExampleSession('released', 'Released', checkout + '\npin web x=20 y=30\n');
  await settled();
  s.setSelection([]);
  await s.previewShape({ direction: 'down' });
  await s.releasePlacements(['web']);
  await s.previewShape({ direction: 'right' });
  expect(s.layoutPreview()?.file?.source).not.toContain('pin web');
  // #1048: the Arrange list shows what the preview keeps, not the released box.
  expect(s.placedHere().map(b => b.id)).not.toContain('web');
  s.acceptPreview();
  expect(await settled()).not.toContain('pin web');
});

it('says why Columns=2 cannot arrange cells with a marker, and changes nothing (#989)', async () => {
  const fs = await import('node:fs');
  const { toastMessage } = await import('../src/state/toast');
  const s = await session();
  (document as { hidden?: boolean }).hidden = true;
  const settled = async () => {
    for (let i = 0; i < 100 && (s.fileCompiling() || s.layoutBusy()); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  const text = fs.readFileSync('examples/prompt-request.draft', 'utf8');
  await s.openExampleSession('cells-marker', 'Cells marker', text);
  await settled();
  s.setSelection(['req']);
  const why = 'A marker cuts one row or column of cells; req has 2 columns.';
  expect(await s.previewShape({ columns: 2 })).toEqual({ status: 'error', message: why });
  expect(toastMessage()?.text).toBe(why);
  expect(s.layoutPreview()).toBeNull();
  expect(await settled()).toBe(text);
});

it('#1049: a second Release before the first lands releases both boxes', async () => {
  const fs = await import('node:fs');
  const s = await session();
  (document as { hidden?: boolean }).hidden = true;
  const settled = async () => {
    for (let i = 0; i < 200 && (s.fileCompiling() || s.layoutBusy()); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  const checkout = fs.readFileSync('examples/checkout.draft', 'utf8');
  await s.openExampleSession(
    'two-pins',
    'Two pins',
    checkout + '\npin web x=20 y=30\npin mobile x=200 y=30\n',
  );
  await settled();
  // Two clicks at once: the second starts while the first is still laying out.
  const first = s.releasePlacements(['web']),
    second = s.releasePlacements(['mobile']);
  await Promise.all([first, second]);
  const source = await settled();
  expect(source).not.toContain('pin web');
  expect(source).not.toContain('pin mobile');
});

it('draws one line when Connect writes over a table row line', async () => {
  const s = await session();
  const settled = async () => {
    for (let i = 0; i < 100 && s.fileCompiling(); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  await s.openExampleSession(
    'row-line',
    'Row line',
    [
      'diagram "Row line" version=1',
      'group orgs "orgs" <<T',
      '  id  uuid  pk',
      'T',
      'layout orgs table',
      'group users "users" <<T',
      '  id      uuid  pk',
      '  org_id  uuid  fk -> orgs.id',
      'T',
      'layout users table',
      '',
    ].join('\n'),
  );
  await settled();
  const between = () =>
    s.doc.graph.edges.filter(e => [e.from, e.to].sort().join(' ') === 'orgs.id users.org_id')
      .length;
  expect(between()).toBe(1);
  s.setConnectFrom({ id: 'orgs.id', side: 'auto' });
  s.completeConnection('users.org_id');
  // The written line replaces the row's own line at once, not only after the redraw.
  expect(between()).toBe(1);
  expect(await settled()).toContain('edge orgs-id-users-org-id orgs.id -> users.org_id');
  expect(between()).toBe(1);
});

it('adds a legend row at the shade the nodes in the note draw (#982)', async () => {
  const s = await session();
  const settled = async () => {
    for (let i = 0; i < 100 && s.fileCompiling(); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  // The file defines basil at 600 only, so a row with no shade (500) is refused.
  await s.openExampleSession(
    'legend-shade',
    'Legend shade',
    [
      'diagram "Legend shade" version=1',
      'theme-color basil shade=600 fill="#405D48" stroke="#244431" ink="#FFFFFF"',
      'node a "A" color=basil shade=600',
      'node b "B" color=amber',
      'node c "C" color=basil shade=600',
      'edge e1 a -> b color=basil shade=600',
      'legend amber "Waits"',
      '',
    ].join('\n'),
  );
  await settled();
  const note = () => s.fileDiagnostics().find(d => d.code === 'legend-missing');
  s.addLegendFamilies(note()!.ids!);
  expect(await settled()).toContain('legend basil "Meaning" shade=600');
  expect(s.fileDiagnostics().filter(d => d.level !== 'info')).toEqual([]);
});

it("adds a line row in a selected colored line's color (#1075)", async () => {
  const s = await session();
  const settled = async () => {
    for (let i = 0; i < 100 && s.fileCompiling(); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  const head = 'diagram "Legend line" version=1\nnode a "A"\nnode b "B"\n';
  for (const [edge, row] of [
    ['edge e1 a -> b color=teal', 'legend line solid "Meaning" color=teal'],
    [
      'edge e1 a -> b kind=async color=teal shade=700',
      'legend line dashed "Meaning" color=teal shade=700',
    ],
  ]) {
    await s.openExampleSession(`legend-line-${row.length}`, 'Legend line', head + edge + '\n');
    await settled();
    s.setSelection(['e1']);
    expect(s.legendRowBlocked()).toBeNull();
    s.addLegendRow();
    expect(await settled()).toContain(row);
    // The legend names teal now: a second row for the same line is refused.
    s.setSelection(['e1']);
    expect(s.legendRowBlocked()).toBe('The legend already has a row for teal.');
  }
});

it('pastes a file-defined color into a file that does not define it, in one undo step (#981)', async () => {
  const s = await session();
  const settled = async () => {
    for (let i = 0; i < 100 && s.fileCompiling(); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  await s.openExampleSession(
    'paste-from',
    'Paste from',
    [
      'diagram "Paste from" version=1',
      'theme-color basil shade=600 fill="#405D48" stroke="#244431" ink="#FFFFFF"',
      'node a "Charge" color=basil shade=600',
      'node b "Retry" color=basil shade=600',
      'edge e1 a -> b color=basil shade=600',
      '',
    ].join('\n'),
  );
  await settled();
  s.setSelection(['a', 'b']);
  s.copySelection();
  const target = 'diagram "Paste to" version=1\nnode x "Other"\n';
  await s.openExampleSession('paste-to', 'Paste to', target);
  await settled();
  s.pasteFragment();
  const saved = await settled();
  expect(saved).toContain('theme-color basil shade=600');
  expect(saved).toContain('"Charge" color=basil shade=600');
  expect(saved).toContain('"Retry" color=basil shade=600');
  expect(saved).toMatch(/-> \S+ color=basil shade=600/);
  s.undo();
  expect((await settled()).trim()).toBe(target.trim());
});

it('does not save a legend row edit onto the row that took its index', async () => {
  const s = await session();
  const settled = async () => {
    for (let i = 0; i < 100 && s.fileCompiling(); i++)
      await new Promise(resolve => setTimeout(resolve, 0));
    return s.currentSource();
  };
  const head = 'diagram "Legend" version=1\nnode a "A" color=blue\nnode b "B" color=amber\n';
  await s.openExampleSession(
    'legend-race',
    'Legend race',
    head + 'legend blue "Same"\nlegend amber "Same"\n',
  );
  await settled();
  s.startInlineEdit('@legend:0');
  s.setInlineDraft('Renamed');
  // The row being edited goes from the file before the edit ends; the amber row takes index 0.
  await s.typeSource(head + 'legend amber "Same"\n', 1);
  await settled();
  s.finishInlineEdit(true);
  expect(await settled()).toContain('legend amber "Same"');
  expect(s.currentSource()).not.toContain('Renamed');
  // Edit row `id` of `rows` while another writer swaps in `next` (or nothing), then save.
  const notes = 'diagram "Notes" version=1\nnode a "A"\n';
  const race = async (rows: string, id: string, next?: string) => {
    await s.openExampleSession(`race-${id}`, 'Race', notes + rows);
    await settled();
    s.startInlineEdit(id);
    s.setInlineDraft('Edited');
    if (next !== undefined) await s.typeSource(notes + next, 1);
    await settled();
    s.finishInlineEdit(true);
    return settled();
  };
  // With no other writer the edit saves.
  expect(await race('note "First"\nnote "Second"\n', '@note:1')).toContain('note "Edited"');
  // A row below the edited one going away leaves its index alone, so the edit saves.
  expect(await race('note "First"\nnote "Second"\n', '@note:0', 'note "First"\n')).toContain(
    'note "Edited"',
  );
  // Removing a different note between identical ones leaves both in order (#1055).
  const twins = 'note "Same"\nnote "Same"\n';
  expect(await race('note "Same"\nnote "Middle"\nnote "Same"\n', '@note:0', twins)).toContain(
    'note "Edited"\nnote "Same"\n',
  );
  // A row added above, the edited row or its twin removed, a twin copied next to it, or a copy
  // pasted above it with another row between (#926): refused.
  for (const [rows, id, next] of [
    ['note "First"\nnote "Second"\n', '@note:1', 'note "Zero"\nnote "First"\nnote "Second"\n'],
    ['footnote "A"\nfootnote "B"\n', '@footnote:0', 'footnote "A"\nfootnote "A"\nfootnote "B"\n'],
    [twins, '@note:0', 'note "Same"\n'],
    // The copy count alone cannot distinguish deletion from a rewrite.
    ['note "Same"\nnote "Middle"\nnote "Same"\nnote "Last"\n', '@note:0', twins + 'note "Other"\n'],
    ['note "Check"\nnote "Later"\n', '@note:0', 'note "Check"\nnote "Check"\nnote "Later"\n'],
    [
      'note "Check"\nnote "Later"\n',
      '@note:0',
      'note "Check"\nnote "Other"\nnote "Check"\nnote "Later"\n',
    ],
  ])
    expect(await race(rows, id, next)).not.toContain('Edited');
});

it('#1008: a first source with an error draws nothing, and no canvas edit stays', async () => {
  // Another drawing is on the canvas first, as the built-in sample is when /app opens a file.
  const s = (await import('../src/state/session')).createDiagramSession();
  await s.openExampleSession('other', 'Other', 'diagram "Other" version=1\nnode other "Other"\n');
  expect(s.nodeIds()).toEqual(['other']);
  const typo = 'diagram "My typo file"\nnode a "A"\nedge e a -> \n';
  const sent: string[] = [];
  await s.openSource(typo, source => sent.push(source));
  expect(s.sourceError()?.line).toBe(3);
  // Not the sample: nothing of this file was drawn, so nothing is.
  expect([...s.nodeIds(), ...s.groupIds()]).toEqual([]);
  expect(s.fileUndrawn()).toBe(true);

  s.quickExtend();
  expect(s.nodeIds()).toEqual([]);
  expect(s.inlineEditId()).toBeNull();
  expect(sent).toEqual([]);
  expect(s.currentSource()).toBe(typo);

  // The fixed source draws; a later error keeps that drawing, and still takes no edit.
  await s.receiveSource('diagram "My typo file"\nnode a "A"\n');
  expect(s.nodeIds()).toEqual(['a']);
  expect(s.fileUndrawn()).toBe(false);
  await s.receiveSource(typo);
  expect(s.sourceError()?.line).toBe(3);
  expect(s.fileUndrawn()).toBe(false);
  s.setSelection(['a']);
  s.quickExtend();
  expect(s.nodeIds()).toEqual(['a']);
  expect(sent).toEqual([]);
});
