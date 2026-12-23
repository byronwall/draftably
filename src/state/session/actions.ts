/**
 * Editor operations behind the toolbar, menus, inspector and keyboard shortcuts.
 * Each one is a single undoable step.
 */
import { batch, createMemo, createSignal } from 'solid-js';
import { unwrap } from 'solid-js/store';
import { copyTimelineRow, pasteTimelineRow } from '../../dsl/copy-timeline';
import {
  groupShadeFor,
  isBuiltInFamily,
  legendFamily,
  ICON_KEY_SHADE,
  NODE_SHADE,
  resolveAppearance,
  shadesOf,
  type AppearanceOverrides,
  type Shade,
  type ThemeId,
} from '../../model/appearance';
import {
  CODE_MAX_WIDTH,
  CODE_TAB,
  codeFromBody,
  codeLayout,
  type CodeBlock,
} from '../../model/code';
import type { Table } from '../../model/code-table';
import { normalize } from '../../model/document';
import * as edits from '../../model/edits';
import {
  descendants,
  findEdge,
  findGroup,
  findNode,
  frameRect,
  isCollapsed,
  isEdge,
  isGroup,
  onTimeline,
  selectionRoots,
} from '../../model/graph';
import { DEFAULT_SAMPLE, loadSample } from '../../model/samples';
import type { LegendLine } from '../../model/appearance';
import type { Diagram, IntentPlacement, IntentRole, Point, Rect, Side } from '../../model/types';
import { type Tool } from './editor';
import {
  addFootnote,
  addLegendRow as pushLegendRow,
  addNote as pushNote,
  parseTextId,
  setTextValue,
  TEXT_NAMES,
  textId,
  textValue,
  textRows,
  rowMoved,
} from './canvas-text';
import { toast } from '../toast';
import { pageKey } from './deck';
import type { ConfirmRequest } from '.';
import type { EditorPart } from './editor';
import type { DocumentPart } from './document';
import type { ScenePart } from './scene';
import type { LayoutPart } from './layout';
import type { FileSessionPart } from './file-session';
import type { CanvasTextPart } from './canvas-text';

/** Inline-edit ids of the frame's title and subtitle; never valid object ids. */
export const HEADING_EDIT = { title: textId('title'), subtitle: textId('subtitle') } as const;

/**
 * An open or queued editor draft. `id` follows its object from a temporary id to its source id.
 * `bound`: a drawn revision has had the object under `id`, so it is in the file. `gone`: a later
 * drawn revision no longer had it. It stays set: a later object that reuses the id is another
 * object, so the draft never saves onto it. A temporary id is in no drawn revision until its
 * source id is, so a draft opened on a new object is judged only once it is bound.
 */
interface Draft {
  id: string;
  bound: boolean;
  gone?: boolean;
}

interface InlineDraft extends Draft {
  value: string;
  file: unknown;
  rows: ReturnType<typeof textRows>;
}

export type CodeFields = { title: string; table: boolean; body: string; cells: string };

/**
 * One open of the code editor. `token` names the draft for its whole life, while `id` follows
 * the node when a temporary id becomes a source id. `open` is the node as it was when the editor
 * opened, a copy the editor starts from; `base` is the same node field by field, which a save
 * checks against the latest source. `file` is the session the draft was opened in: a draft
 * never saves into another file.
 */
export interface CodeDraft extends Draft {
  token: number;
  file: unknown;
  base: CodeFields;
  open: { title: string; table: boolean; tab: number; body: string[]; cells?: Table };
}

const findEntity = (d: Diagram, id: string) =>
  findNode(d, id) ?? findGroup(d, id) ?? findEdge(d, id);

export function createActions(
  s: EditorPart & DocumentPart & CanvasTextPart & FileSessionPart & ScenePart & LayoutPart,
) {
  // --- Tools -----------------------------------------------------------------------------------

  /** Lets the brush and timeline intercept tool changes. Returns true when handled. */
  let toolInterceptor: (tool: Tool) => boolean = () => false;
  const setToolInterceptor = (fn: (tool: Tool) => boolean) => (toolInterceptor = fn);

  function setTool(next: Tool) {
    if (toolInterceptor(next)) return;
    finishInlineEdit(true);
    batch(() => {
      s.setToolSignal(next);
      const only = s.singleSelection();
      s.setConnectFrom(
        next === 'connect' && only && findNode(s.doc, only) ? { id: only, side: 'auto' } : null,
      );
    });
    s.focusCanvas();
  }

  // --- Inline label editing --------------------------------------------------------------------

  const [inlineDraft, setInlineDraft] = createSignal('');
  /** The open label edit: the object it edits (its id follows a source id map) and its value then. */
  let inlineOpen: InlineDraft | null = null;
  function openInline(id: string, value: string) {
    // Another file is opening: the drawing on screen is not the file a save would go to.
    if (s.shownFile() !== s.fileSession()) return toast('Still opening the file. Try again.');
    if (inlineOpen) drafts.delete(inlineOpen);
    inlineOpen = {
      id,
      value,
      file: s.fileSession(),
      rows: textRows(s.doc, id),
      bound: !s.fileCompiling(),
    };
    drafts.add(inlineOpen);
    batch(() => {
      s.setConnectFrom(null);
      setInlineDraft(value);
      s.setInlineEditId(id);
    });
  }

  s.onSourceIdMap((mapId, drawn) => {
    const id = s.inlineEditId();
    if (id) s.setInlineEditId(mapId(id));
    // An open or queued draft follows its object when a temporary id becomes a source id, and is
    // gone for good once a drawn revision no longer has that object.
    for (const draft of drafts) {
      draft.id = mapId(draft.id);
      if (parseTextId(draft.id)) continue;
      if (findEntity(drawn, draft.id)) draft.bound = true;
      else if (draft.bound) draft.gone = true;
    }
    const open = codeDraft();
    if (open) setCodeEditId(open.id);
  });

  // --- Code and table editing ------------------------------------------------------------------

  /** Drafts that are open or waiting to be applied, so a source id map reaches each one. */
  const drafts = new Set<Draft>();
  let draftCount = 0;
  const [codeDraft, setCodeDraft] = createSignal<CodeDraft | null>(null);
  /** The code node whose body is open in the code or table editor. */
  const [codeEditId, setCodeEditId] = createSignal<string | null>(null);
  /** The open draft's token: the editor is keyed by it, so an id change keeps the draft. */
  const codeEditToken = createMemo(() => codeDraft()?.token ?? null);
  /** Saves the open code editor's draft; the editor sets it while it is open. */
  let saveOpenCode: (() => void) | undefined;
  const onCodeSave = (fn: (() => void) | undefined) => (saveOpenCode = fn);
  /** Save the open code editor, if any, before another edit or a press on the canvas. */
  const commitCodeEdit = () => saveOpenCode?.();

  /**
   * The fields of a code node the editor can write: caption, table setting and body. `cells` is
   * what a grid read its cells with, tab width and table setting: a body written from grid cells
   * after either changed could move or drop cells. A body typed as text does not depend on them.
   */
  const codeFields = (id: string): CodeFields | undefined => {
    const node = findNode(s.doc, id),
      code = node?.code;
    return node && code
      ? {
          title: node.title,
          table: !!code.table,
          body: JSON.stringify(code.body ?? code.lines),
          cells: JSON.stringify([code.tab ?? CODE_TAB, !!code.table]),
        }
      : undefined;
  };

  function startCodeEdit(id: string) {
    finishInlineEdit(true);
    commitCodeEdit();
    const node = findNode(s.doc, id),
      code = node?.code;
    if (!node || !code) return;
    if (code.src)
      return toast(`This code reads its lines from ${code.src.path}. Edit that file instead.`);
    // Another file is opening: the drawing on screen is not the file a save would go to.
    if (s.shownFile() !== s.fileSession()) return toast('Still opening the file. Try again.');
    // Copies: the node is live, and the file can change while the editor is open.
    const draft: CodeDraft = {
      token: ++draftCount,
      id,
      // Nothing compiling: the drawing on screen is the file's, so the node is in it.
      bound: !s.fileCompiling(),
      file: s.fileSession(),
      base: codeFields(id)!,
      open: structuredClone({
        title: node.title,
        table: !!code.table,
        tab: code.tab ?? CODE_TAB,
        body: [...(code.body ?? code.lines)],
        cells: unwrap(code.cells),
      }),
    };
    drafts.add(draft);
    batch(() => {
      s.setConnectFrom(null);
      s.setSelection([id]);
      setCodeDraft(draft);
      setCodeEditId(id);
    });
  }

  /** A table node from a pasted table's body, at the middle of the view, selected. */
  function addTable(body: string[]) {
    const code: CodeBlock = {
        ...codeFromBody(body, true),
        table: true,
        wrap: false,
        numbers: false,
        start: 1,
        maxWidth: CODE_MAX_WIDTH,
        sourceLine: 0,
      },
      laid = codeLayout(code, '', resolveAppearance(s.doc.appearance));
    let id = '';
    s.transact('Paste table', d => {
      id = edits.addNode(d, { style: { shape: 'code' }, w: laid.w, h: laid.h }, s.canvasCenter());
      const node = findNode(d, id)!;
      node.title = '';
      node.code = code;
    });
    s.setSelection([id]);
    return id;
  }

  /**
   * Close the code editor whose draft is `token`; with `next`, save its caption, table setting
   * and, when it changed, its body, as one undo step. The save is a command the file session runs
   * once the latest revision is drawn: it writes only the fields the draft changed, onto the node
   * as the latest source has it, and is refused when a field it writes or read changed since the
   * editor opened. The node is read from the new body as the compiler reads a file, so it draws
   * the same before and after the file is saved.
   */
  function finishCodeEdit(
    token: number,
    next?: { body?: string[]; table: boolean; title: string; grid?: boolean },
  ) {
    const draft = codeDraft();
    if (!draft || draft.token !== token) return;
    batch(() => {
      setCodeDraft(null);
      setCodeEditId(null);
    });
    saveOpenCode = undefined;
    const base = draft.base;
    const patch = next && {
      title: next.title !== base.title ? next.title : undefined,
      table: next.table !== base.table ? next.table : undefined,
      body: next.body,
    };
    if (!patch || (patch.title === undefined && patch.table === undefined && !patch.body))
      return void drafts.delete(draft);
    // Each field the patch writes, and what it was read with: a body from grid cells also
    // depends on the tab width and table setting it read them with.
    const reads: (keyof CodeFields)[] = [
      ...(patch.title !== undefined ? (['title'] as const) : []),
      ...(patch.table !== undefined ? (['table'] as const) : []),
      ...(patch.body ? (['body'] as const) : []),
      ...(patch.body && next.grid ? (['cells'] as const) : []),
    ];
    s.whenDrawn(() => {
      drafts.delete(draft);
      applyCodePatch(draft, patch, reads);
    });
  }

  /** Apply a code editor's patch to the node as the latest drawn source has it. */
  function applyCodePatch(
    draft: CodeDraft,
    patch: { title?: string; table?: boolean; body?: string[] },
    reads: (keyof CodeFields)[],
  ) {
    if (draft.file !== s.fileSession() || s.shownFile() !== s.fileSession())
      return toast('Another file is open now, so your code edit was not saved.');
    const id = draft.id,
      now = draft.gone ? undefined : codeFields(id);
    if (!now) return toast('This code was removed or renamed, so your edit was not saved.');
    if (reads.some(k => now[k] !== draft.base[k]))
      return toast('This code changed while you edited it, so your edit was not saved.');
    const table = patch.table ?? now.table;
    s.transact(table ? 'Edit table' : 'Edit code', d => {
      const node = findNode(d, id);
      if (!node?.code || node.code.src) return;
      if (patch.title !== undefined) node.title = patch.title;
      // A caption edit leaves the code block as it is.
      if (!patch.body && patch.table === undefined) return;
      const toggled = table !== !!node.code.table;
      const { table: _, cells: __, ...rest } = node.code;
      node.code = {
        ...rest,
        ...(table ? { table: true } : {}),
        // `table=` sets the wrap default, unless the file sets `wrap=`.
        ...(toggled && !rest.wrapSet ? { wrap: !table } : {}),
        ...codeFromBody(patch.body ?? rest.body ?? rest.lines, table, rest.tab),
      };
    });
  }

  function startInlineEdit(id: string) {
    const text = parseTextId(id) && textValue(s.doc, id);
    if (text !== undefined) {
      finishInlineEdit(true);
      return openInline(id, text);
    }
    const entity = findNode(s.doc, id) ?? findGroup(s.doc, id) ?? findEdge(s.doc, id);
    if (!entity) return;
    // A code node's body opens in the code editor: a cell grid for a table.
    if ('code' in entity && entity.code) return startCodeEdit(id);
    finishInlineEdit(true);
    openInline(id, 'label' in entity ? entity.label : entity.title);
  }

  function finishInlineEdit(save = true) {
    const id = s.inlineEditId();
    if (!id) return;
    s.setInlineEditId(null);
    const opened = inlineOpen;
    inlineOpen = null;
    if (!opened) return;
    if (!save) return void drafts.delete(opened);
    const value = inlineDraft().trim();
    // Like a code save, a label save runs against the latest drawn source: while a revision is
    // laid out it waits, then checks that the file did not change the label meanwhile.
    s.whenDrawn(() => {
      drafts.delete(opened);
      saveInline(opened, value);
    });
  }

  /** Save a finished label edit onto the object as the drawn source has it now. */
  function saveInline(opened: InlineDraft, value: string) {
    if (opened.file !== s.fileSession() || s.shownFile() !== s.fileSession())
      return toast('Another file is open now, so your label edit was not saved.');
    const id = opened.id,
      text = parseTextId(id);
    const changed = () =>
      toast('This label changed while you edited it, so your edit was not saved.');
    if (text) {
      // A row removed or added above this one, or this row removed, moves the index.
      if (rowMoved(opened.rows, textRows(s.doc, id))) return changed();
      const now = textValue(s.doc, id);
      if (now !== undefined && now !== value) {
        if (now !== opened.value) return changed();
        s.transact(`Edit ${TEXT_NAMES[text.kind]}`, d => setTextValue(d, id, value));
      }
      // An emptied note or legend row is gone, and later ones move up an index: a selected one
      // of them no longer names what it did.
      if (!value && s.selectedText() && parseTextId(s.selectedText()!)?.kind === text.kind)
        s.clearSelection();
      return;
    }
    // Its object left a drawn revision: one that reuses the id is another object.
    if (opened.gone) return void (findEntity(s.doc, id) && changed());
    const edge = findEdge(s.doc, id);
    if (edge) {
      if (edge.label === value) return;
      if (edge.label !== opened.value) return changed();
      s.transact('Edit label', d => edits.setEdgeLabel(d, id, value));
      return;
    }
    const object = findNode(s.doc, id) ?? findGroup(s.doc, id);
    if (!object || object.title === (value || 'Untitled')) return;
    if (object.title !== opened.value) return changed();
    s.transact('Edit label', d => edits.setTitle(d, id, value));
  }

  // A registered handler, not a reactive read.
  // eslint-disable-next-line solid/reactivity
  s.onBeforeEdit(() => {
    // Commit a pending label before any other edit so it lands in its own undo step.
    if (s.inlineEditId()) finishInlineEdit(true);
  });

  // --- Creating objects ------------------------------------------------------------------------

  function addNode(partial: edits.NewNode = {}, at: Point = s.canvasCenter(), edit = false) {
    // A timeline or one of its bands has no room for an undated box; a row is a dated source line.
    const parent = partial.parentId ?? 'root';
    if (
      s.doc.layout.timelines?.some(t => t.scope === parent) ||
      (parent !== 'root' && onTimeline(s.doc, parent))
    ) {
      toast('Timelines place rows by their dates. Add a row as a dated line in the source.');
      return '';
    }
    let id = '';
    s.transact('Add shape', d => {
      id = edits.addNode(d, partial, at);
    });
    s.setSelection([id]);
    if (edit) startInlineEdit(id);
    return id;
  }

  function addEdge(partial: edits.NewEdge) {
    let id = '';
    s.transact('Add connection', d => {
      id = edits.addEdge(d, partial);
    });
    s.setSelection([id]);
    return id;
  }

  /** Finish a connection started with the Connect tool or a port drag. */
  function completeConnection(targetId: string, side: Side | 'auto' = 'auto') {
    const from = s.connectFrom();
    if (!from || !findNode(s.doc, targetId)) return;
    s.setConnectFrom(null);
    const id = addEdge({ from: from.id, to: targetId, fromSide: from.side, toSide: side });
    // Connect stays active. The new line is selected with its label open, so typing names it.
    startInlineEdit(id);
  }

  /**
   * Add a connected shape next to the selection (Tab, Alt+arrow, a click or Enter on a port).
   * With a connection selected, split it instead.
   */
  function quickExtend({
    side = null,
    sibling = false,
    at = null,
    from = null,
  }: { side?: Side | null; sibling?: boolean; at?: Point | null; from?: string | null } = {}) {
    s.prepareForEdit();
    const ids = s.selectedIds();
    if (ids[0] && isEdge(s.doc, ids[0]) && !from && !sibling && !at) return insertStep(ids[0]);
    const source = from || ids.find(id => findNode(s.doc, id)) || null,
      container = ids.find(id => findGroup(s.doc, id));
    // A timeline places rows by their dates, so a box can't be added beside or inside one; a
    // new row is a dated line in the source.
    const dated = (id: string | null | undefined) =>
      !!id && (onTimeline(s.doc, id) || !!s.doc.layout.timelines?.some(t => t.scope === id));
    if (dated(source) || (!source && dated(container))) {
      toast('Timelines place rows by their dates. Add a row as a dated line in the source.');
      return;
    }
    let parentId: string | null | undefined;
    let target = at;
    if (target) {
      parentId =
        edits.dropTarget(s.doc, '', { x: target.x - 82, y: target.y - 28, w: 164, h: 56 })?.id ||
        null;
    } else if (!source && container) {
      parentId = container;
      const p = s.doc.layout.nodes[container],
        pad = edits.containerPadding(s.doc, container);
      target = { x: p.x + pad + 82, y: p.y + pad + 56 };
    }
    // With nothing to grow from, the new shape lands in its drop target or the root: never in a
    // timeline or a band.
    if (!source && dated(parentId ?? 'root')) {
      toast('Timelines place rows by their dates. Add a row as a dated line in the source.');
      return;
    }
    let id = '';
    s.transact(sibling ? 'Add sibling branch' : 'Add connected shape', d => {
      id = edits.addConnectedNode(
        d,
        {
          from: sibling ? null : source,
          siblingOf: sibling ? source : null,
          side,
          at: target,
          parentId,
          title: sibling ? 'Another branch' : 'Next step',
        },
        s.canvasCenter(),
      );
    });
    batch(() => {
      s.setSelection([id]);
      s.setConnectFrom(null);
    });
    s.revealObject(id);
    startInlineEdit(id);
    return id;
  }

  /** Insert a new shape in the middle of a connection. */
  function insertStep(edgeId: string, at: Point | null = null) {
    if (!findEdge(s.doc, edgeId)) return;
    let id: string | undefined;
    s.transact('Insert connected step', d => {
      id = edits.insertStep(d, edgeId, s.routesById().get(edgeId)?.points, at);
    });
    if (!id) return;
    s.setSelection([id]);
    s.revealObject(id);
    startInlineEdit(id);
    return id;
  }

  function buildFromList(
    lines: string[],
    options: {
      mode?: edits.BuildMode;
      title?: string;
      source?: string | null;
      parentId?: string | null;
    } = {},
  ) {
    let ids: string[] = [];
    const columns = Math.max(2, Math.min(5, Math.floor((s.stageSize().width - 100) / 212)));
    s.transact('Build ' + lines.length + ' shapes', d => {
      ids = edits.buildFromList(d, lines, { ...options, origin: s.canvasCenter(), columns });
    });
    s.setSelection(ids);
    s.fitView();
    const mode = options.mode ?? 'chain';
    toast(
      `${lines.length} shapes created · ${mode === 'none' ? 'no connections' : mode === 'chain' ? 'connected flow' : 'branches'} · one undo`,
    );
    return ids;
  }

  function wrapSelection() {
    let id = '';
    s.transact('Create container', d => {
      id = edits.wrapInContainer(d, selectionRoots(d, s.selection()), s.canvasCenter());
    });
    s.setSelection([id]);
    startInlineEdit(id);
    return id;
  }

  function drawContainer(rect: { x: number; y: number; w: number; h: number }) {
    let id = '';
    s.transact('Create container', d => {
      id = edits.drawContainer(d, rect);
    });
    s.setSelection([id]);
    startInlineEdit(id);
  }

  // --- Changing the selection ------------------------------------------------------------------

  function deleteSelection(deep = false) {
    if (!s.selection().size) return;
    const ids = s.selectedIds();
    s.transact(deep ? 'Delete with contents' : 'Delete selection', d =>
      edits.deleteObjects(d, ids, deep),
    );
    batch(() => {
      s.clearSelection();
      s.setConnectFrom(null);
    });
  }

  function ungroupSelection() {
    const ids = s.selectedIds().filter(id => isGroup(s.doc, id));
    if (!ids.length) return;
    s.transact('Ungroup', d => edits.ungroup(d, ids));
    s.clearSelection();
  }

  function togglePin() {
    const roots = selectionRoots(s.doc, s.selection());
    if (!roots.length) return;
    const value = !roots.every(id => s.doc.layout.nodes[id].pinned);
    s.transact(value ? 'Pin objects' : 'Unpin objects', d => {
      for (const id of roots) d.layout.nodes[id].pinned = value;
    });
  }

  function clearManualMarkers() {
    const roots = selectionRoots(s.doc, s.selection());
    s.transact('Clear manual markers', d => {
      for (const id of roots) d.layout.nodes[id].manual = false;
    });
  }

  function alignSelection(kind: edits.AlignKind) {
    const roots = selectionRoots(s.doc, s.selection());
    if (roots.length < 2) {
      toast('Select two or more objects.');
      return;
    }
    s.transact('Align objects', d => edits.alignObjects(d, roots, kind));
  }

  function nudgeSelection(dx: number, dy: number) {
    const roots = selectionRoots(s.doc, s.selection());
    if (roots.length) s.transact('Nudge', d => edits.nudge(d, roots, dx, dy));
    return roots.length > 0;
  }

  function setColor(color: Diagram['styles'][string]['color']) {
    const ids = s.selectedIds().filter(id => findNode(s.doc, id) || findGroup(s.doc, id));
    const look = resolveAppearance(s.doc.appearance);
    s.transact('Change color', d => {
      for (const id of ids) {
        edits.setStyle(d, id, { color });
        // A file-defined family may not have the current shade; use its closest one.
        const style = d.styles[id],
          shade = style.shade ?? (findGroup(d, id) ? groupShadeFor(look.theme) : NODE_SHADE),
          available = color === 'auto' ? [] : shadesOf(look, color);
        if (available.length && !available.includes(shade))
          style.shade = available.reduce((a, b) =>
            Math.abs(b - shade) < Math.abs(a - shade) ? b : a,
          );
      }
    });
  }

  /**
   * Switch the diagram to a preset theme in one undoable step. Overrides of the old preset are
   * cleared; the file's own color families stay, so objects that use them keep their colors.
   */
  function chooseTheme(theme: ThemeId) {
    s.transact('Change theme', d => {
      d.appearance = {
        ...d.appearance,
        theme,
        overrides: {},
        colors: d.appearance.colors.filter(c => !isBuiltInFamily(c.family)),
      };
    });
  }

  /** Change diagram-wide appearance values; `undefined` returns a value to the theme's default. */
  function setAppearanceOverrides(patch: Partial<AppearanceOverrides>, label = 'Change padding') {
    s.transact(label, d => {
      const next = { ...d.appearance.overrides, ...patch };
      for (const key of Object.keys(next) as Array<keyof AppearanceOverrides>)
        if (next[key] === undefined) delete next[key];
      d.appearance.overrides = next;
    });
  }

  /** Set the shade of the selection; `undefined` returns to the default shade. */
  function setShade(shade: Shade | undefined) {
    const ids = s.selectedIds().filter(id => findNode(s.doc, id) || findGroup(s.doc, id));
    s.transact('Change shade', d => {
      for (const id of ids) {
        const style = (d.styles[id] ||= { shape: 'box', color: 'auto', icon: '' });
        if (shade === undefined) delete style.shade;
        else style.shade = shade;
      }
    });
  }

  function fitSelectedContainer() {
    const id = selectionRoots(s.doc, s.selection()).find(id => isGroup(s.doc, id));
    if (id)
      s.transact('Fit container', d => {
        edits.fitContainer(d, id);
        d.layout.containers[id].manualSize = true;
      });
  }

  function toggleCollapse(
    id = selectionRoots(s.doc, s.selection()).find(id => isGroup(s.doc, id)),
  ) {
    if (!id || !isGroup(s.doc, id)) return;
    // A band's rows are drawn by its timeline, so a band never collapses on its own.
    if (onTimeline(s.doc, id)) return;
    const before = frameRect(s.doc, s.geometry, id);
    // A file never stores which containers are collapsed: there it is a view, like the camera,
    // and needs no translation, recompile or save.
    // The scene draws quick routes and has the worker route it in full.
    if (s.editsGoToFile()) s.mutate(d => edits.toggleCollapsed(d, id));
    else
      s.transact('Toggle container', d => {
        edits.toggleCollapsed(d, id);
        if (!isCollapsed(d, id)) edits.makeRoom(d, id);
      });
    animateToggle(id, before);
  }

  /** Grow or shrink the frame from its old size, and fade in what an expand reveals. */
  function animateToggle(id: string, before: Rect) {
    const svg = s.canvasElement();
    if (!svg || s.reducedMotion()) return;
    const after = frameRect(s.doc, s.geometry, id),
      expanded = !isCollapsed(s.doc, id),
      inside = new Set(descendants(s.doc, id));
    requestAnimationFrame(() => {
      const timing = { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
      svg.querySelector(`g.group[data-id="${CSS.escape(id)}"] > .group-bg`)?.animate(
        [
          { width: `${before.w}px`, height: `${before.h}px` },
          { width: `${after.w}px`, height: `${after.h}px` },
        ],
        timing,
      );
      if (!expanded) return;
      for (const el of svg.querySelectorAll<SVGGElement>('g[data-kind][data-id]')) {
        const edge = findEdge(s.doc, el.dataset.id!);
        const revealed = edge
          ? inside.has(edge.from) || inside.has(edge.to)
          : inside.has(el.dataset.id!);
        if (revealed) el.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, delay: 60 });
      }
    });
  }

  function reverseSelectedEdge() {
    const id = s.selectedIds().find(id => isEdge(s.doc, id));
    if (id) s.transact('Reverse connection', d => edits.reverseEdge(d, id));
  }

  /** The selected event of a sequence: a message or an action. */
  function selectedEvent() {
    const id = s.selectedIds().find(id => isEdge(s.doc, id));
    return id && s.doc.layout.edges[id]?.row !== undefined ? id : undefined;
  }

  /** Add a message, or an action beside an action, before or after the selected event. */
  function insertEvent(where: 'before' | 'after') {
    const id = selectedEvent();
    if (!id) return;
    let next: string | undefined;
    s.transact('Insert message', d => {
      next = edits.insertEvent(d, id, where);
    });
    // The new message is the one to name next, so it takes the selection.
    if (next) s.setSelection([next]);
    return next;
  }

  /** The one shape, container or message a note can sit beside: the only selected object. */
  function noteAnchor() {
    const [id] = s.selectedIds();
    const ok =
      s.selectedIds().length === 1 &&
      (findNode(s.doc, id) || findGroup(s.doc, id) || s.doc.layout.edges[id]?.row !== undefined);
    return ok ? id : undefined;
  }

  /** Add a text row to the file and open it for typing on the canvas. */
  function addText(label: string, make: (d: Diagram) => string) {
    let id = '';
    if (!s.transact(label, d => void (id = make(d)))) return;
    // The file refused it, so the row is gone again.
    if (textValue(s.doc, id) === undefined) return;
    s.selectText(id);
    s.whenDrawn(() => startInlineEdit(id));
  }

  const addNote = () => addText('Add note', d => pushNote(d, noteAnchor()));
  const addFootnoteRow = () => addText('Add footnote', addFootnote);

  /**
   * A swatch row for a family, at the shade most of the given nodes of that family draw (the
   * lowest on a tie), so the row draws what they draw. With no node of a built-in family, and at
   * the node default, it sets no shade and the file settles one.
   */
  function swatchFor(family: string, ids: string[]): { family: string; shade?: Shade } {
    const used = ids.filter(id => s.doc.styles[id]?.color === family),
      nodes = used.filter(id => findNode(s.doc, id));
    if (!nodes.length && isBuiltInFamily(family)) return { family };
    const counts = new Map<Shade, number>();
    for (const id of nodes.length ? nodes : used) {
      const shade = s.doc.styles[id].shade ?? NODE_SHADE;
      counts.set(shade, (counts.get(shade) ?? 0) + 1);
    }
    const [shade] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    return shade === NODE_SHADE ? { family } : { family, shade };
  }

  /**
   * The legend row to add for the selection: its color when one colored shape is selected, else
   * a line style, a dashed one first when a dashed connection is selected. A string says why not.
   */
  function legendRowFor():
    | { family: string; shade?: Shade }
    | { line: LegendLine; color?: string; shade?: Shade }
    | string {
    const legend = s.doc.appearance.legend ?? [],
      [id] = s.selectedIds(),
      one = s.selectedIds().length === 1,
      edge = one ? findEdge(s.doc, id) : undefined,
      color = one ? s.doc.styles[id]?.color : undefined;
    const named = (f: string) => legend.some(e => (e.family ?? e.color) === f);
    if (color && color !== 'auto') {
      return named(color) ? `The legend already has a row for ${color}.` : swatchFor(color, [id]);
    }
    // A colored line keeps its color on the line: its row is a line in that color.
    if (edge?.color) {
      return named(edge.color)
        ? `The legend already has a row for ${edge.color}.`
        : {
            line: edge.dashed ? 'dashed' : 'solid',
            color: edge.color,
            ...(edge.shade ? { shade: edge.shade } : {}),
          };
    }
    const dashed = !!edge?.dashed,
      free = (dashed ? ['dashed', 'solid'] : ['solid', 'dashed']).filter(
        line => !legend.some(e => e.line === line),
      );
    return free.length
      ? { line: free[0] as LegendLine }
      : 'The legend already has a row for dashed lines and for solid lines.';
  }

  const legendRowBlocked = () => {
    const row = legendRowFor();
    return typeof row === 'string' ? row : null;
  };

  function selectedIcon() {
    const [id] = s.selectedIds();
    if (!id || s.selectedIds().length !== 1) return;
    const node = findNode(s.doc, id);
    const u = node?.chart?.style;
    const icon = u?.icon ?? node?.icon ?? findGroup(s.doc, id)?.icon;
    if (!icon) return;
    const color = u?.icon ? (u.color ?? 'blue') : undefined;
    const shade = color ? (u?.shade ?? ICON_KEY_SHADE) : undefined;
    if (
      s.doc.appearance.legend?.some(
        e =>
          !e.family &&
          e.icon === icon &&
          e.color === color &&
          (!color || (e.shade ?? ICON_KEY_SHADE) === shade),
      )
    )
      return;
    return { icon, color, shade };
  }
  function addIconKey() {
    const key = selectedIcon();
    if (key) addText('Explain icon', d => pushLegendRow(d, key));
  }
  function addImageKey(image: string) {
    if (s.doc.appearance.legend?.some(e => e.image === image))
      return toast('That image is already in the legend.');
    addText('Explain image', d => pushLegendRow(d, { image }));
  }

  function addLegendRowForSelection() {
    const row = legendRowFor();
    if (typeof row !== 'string') addText('Add legend row', d => pushLegendRow(d, row));
  }

  /** Add rows for the line styles the legend lacks, and open the first for typing. */
  function addLegendLines() {
    const legend = s.doc.appearance.legend ?? [],
      lines = (['dashed', 'solid'] as const).filter(line => !legend.some(e => e.line === line));
    if (!lines.length) return;
    addText('Add legend rows', d => {
      const ids = lines.map(line => pushLegendRow(d, { line }));
      return ids[0];
    });
  }

  /**
   * Add a row for each color the given objects and lines use that the legend does not name: a
   * swatch for an object's color, a colored line for a line's.
   */
  function addLegendFamilies(ids: string[]) {
    const legend = s.doc.appearance.legend ?? [],
      named = (f: string) => legend.some(e => legendFamily(e) === f),
      families = [...new Set(ids.map(id => s.doc.styles[id]?.color))].filter(
        (f): f is string => !!f && f !== 'auto' && !named(f),
      ),
      lines = s.doc.graph.edges.filter(
        (e, i, all) =>
          ids.includes(e.id) &&
          e.color &&
          !named(e.color) &&
          !families.includes(e.color) &&
          all.findIndex(x => ids.includes(x.id) && x.color === e.color) === i,
      );
    if (!families.length && !lines.length) return;
    addText('Add legend rows', d => {
      const rows = [
        ...families.map(family => pushLegendRow(d, swatchFor(family, ids))),
        ...lines.map(e =>
          pushLegendRow(d, {
            line: e.dashed ? 'dashed' : 'solid',
            color: e.color,
            ...(e.shade ? { shade: e.shade } : {}),
          }),
        ),
      ];
      return rows[0];
    });
  }

  /**
   * The phase a moved event just left, while the order and phases are as that move left them.
   * A move back to that phase's edge returns the event there; any other edit forgets it.
   */
  let left: { id: string; home: string; sig: string } | undefined;
  const eventSig = (d: Diagram) =>
    d.graph.edges.map(e => e.id).join() +
    (d.layout.sequence?.phases ?? []).map(p => `|${p.id}:${[...p.ids].sort().join()}`).join('');
  const phaseOf = (d: Diagram, id: string) =>
    d.layout.sequence?.phases.find(p => p.ids.includes(id))?.id;

  function moveEventBy(label: string, id: string, run: (d: Diagram, home?: string) => unknown) {
    const was = phaseOf(s.doc, id),
      home = left && left.id === id && left.sig === eventSig(s.doc) ? left.home : undefined;
    s.transact(label, d => void run(d, home));
    const now = phaseOf(s.doc, id);
    left = was && now !== was ? { id, home: was, sig: eventSig(s.doc) } : undefined;
  }

  function eventPage() {
    const page = s.deckPage();
    return page && pageKey(page);
  }

  /** A shortcut after a drop belongs behind it, even while a new revision is drawing. */
  function moveEvent(by: -1 | 1) {
    const id = selectedEvent();
    if (!id) return;
    const page = eventPage(),
      file = s.shownFile();
    s.whenDrawn(() => {
      if (
        file !== s.fileSession() ||
        page !== eventPage() ||
        s.doc.layout.edges[id]?.row === undefined
      )
        return toast('The sequence changed. Move the message again.');
      moveEventBy(by < 0 ? 'Move message up' : 'Move message down', id, (d, home) =>
        edits.moveEvent(d, id, by, home),
      );
    });
    // The message is drawn again, so the canvas takes the keys for the next move.
    s.focusCanvas();
  }

  /** Move an event to place `to` among the events, as a drag drops it. */
  function moveEventTo(id: string, to: number) {
    moveEventBy('Move message', id, (d, home) => edits.moveEventTo(d, id, to, home));
  }

  const phaseBlocked = () => edits.phaseBlocked(s.doc, s.selectedIds());

  /** Group the selected events as a phase and open its label for typing. */
  function groupAsPhase() {
    const ids = s.selectedIds();
    if (!phaseBlocked()) addText('Group as phase', d => textId('phase', edits.addPhase(d, ids)));
  }

  function resetSelectedBends() {
    const id = s.selectedIds().find(id => isEdge(s.doc, id));
    if (id)
      s.transact('Reset connection bends', d =>
        edits.setEdgeLayout(d, id, { waypoints: undefined }),
      );
  }

  function setLayoutIntent(role: IntentRole, id: string | null, placement?: IntentPlacement) {
    try {
      s.transact('Set ' + role + ' preference', d => edits.setIntent(d, role, id, placement));
      toast(
        id
          ? 'Layout preference saved. Tidy or compare to arrange it.'
          : 'Cleared ' + role + ' preference',
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    }
  }

  function markSelectedAs(role: IntentRole) {
    // The shortcuts reach here too; the menu command is blocked in a file by the same rule.
    if (s.editsGoToFile())
      return toast(
        'Not available while editing a diagram file. Its results cannot be saved to the file.',
      );
    const id = s.selectedIds().find(id => findNode(s.doc, id));
    if (id) setLayoutIntent(role, id);
    else toast('Select a shape first.');
  }

  function addWaypointAt(edgeId: string, point?: Point) {
    const route = s.routesById().get(edgeId);
    if (!route) return;
    const current = s.doc.layout.edges[edgeId]?.waypoints || [];
    if (current.length >= 40) {
      toast('Use at most 40 waypoints per edge.');
      return;
    }
    const first = route.points[0],
      last = route.points.at(-1)!;
    const p = point || {
      x: route.label?.x ?? (first.x + last.x) / 2,
      y: (route.label?.y ?? (first.y + last.y) / 2) + 38,
    };
    if (edits.bendInsideShape(s.doc, p)) {
      toast('Place a waypoint outside a node.');
      return;
    }
    s.transact('Add waypoint', d => edits.addWaypoint(d, edgeId, p));
    s.setSelection([edgeId]);
  }

  function removeWaypoint(edgeId: string, index: number) {
    s.transact('Remove bend', d => edits.removeWaypoint(d, edgeId, index));
  }

  /** Recompute connections without moving shapes. With `auto`, release fixed port sides first. */
  function reroute({ auto = false } = {}) {
    finishInlineEdit(true);
    if (auto) {
      const edgesSelected = s.selectedIds().filter(id => isEdge(s.doc, id));
      const ids = edgesSelected.length
        ? edgesSelected
        : s.doc.graph.edges.filter(e => s.isSelected(e.from) || s.isSelected(e.to)).map(e => e.id);
      if (!ids.length) {
        toast('Select connections or shapes to release their fixed ports.');
        return;
      }
      s.transact('Use automatic ports', d => edits.useAutomaticPorts(d, ids));
    }
    s.resetRoutes();
    s.setAdoptedRoutes(null);
    // Reading the report forces the routes to be recomputed now.
    const r = s.routingReport();
    toast(
      `Routes refreshed · ${r.crossings} crossings · ${r.lanePairs} close lane pairs · ${r.blocked} obstructed · shapes unchanged`,
    );
  }

  function toggleTheme() {
    s.transact('Change theme', d => {
      d.theme = d.theme === 'light' ? 'dark' : 'light';
    });
  }

  // --- Clipboard -------------------------------------------------------------------------------

  let clipboard: edits.ClipboardFragment | null = null;

  function selectedFragment() {
    const part = edits.copyFragment(s.doc, s.selection());
    if (s.fileMode() && s.selection().size === 1) {
      const [id] = s.selection();
      // A dated row, or a whole timeline: only their source declarations have the dates.
      const dated =
        part.nodes.length === 1
          ? onTimeline(s.doc, part.nodes[0].id)
          : s.doc.layout.timelines?.some(t => t.scope === id);
      if (dated) part.timelineRow = copyTimelineRow(s.timelineSource(), id);
    }
    return part;
  }

  function copySelection() {
    if (!s.selection().size) return null;
    clipboard = selectedFragment();
    toast(
      `Copied ${clipboard.nodes.length + clipboard.groups.length + clipboard.edges.length} objects`,
    );
    return clipboard;
  }

  const hasClipboard = () => !!clipboard;

  function pasteFragment(
    part: edits.ClipboardFragment | null = clipboard,
    label = 'Paste objects',
  ) {
    if (!part || !edits.isClipboardFragment(part)) {
      toast('Copy some objects first, or import JSON.');
      return;
    }
    s.prepareForEdit();
    // A paste waits for the revision being drawn and lands on it, so another editor's change that
    // is still laying out is pasted onto, not over. Until then it has nothing to select: Delete
    // must not remove the previous selection.
    if (s.fileCompiling()) s.clearSelection();
    s.whenDrawn(() => {
      const blocked = s.fileMode() && s.fileBlocked();
      if (blocked) return toast(blocked);
      if (part.timelineRow && s.fileMode()) {
        try {
          const { id, source } = pasteTimelineRow(s.editSource(), part.timelineRow);
          const message = label === 'Duplicate selection' ? 'Duplicated selection' : 'Pasted row';
          void s.commitSource(source, label, message, [id]);
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error));
        }
        return;
      }
      let result;
      try {
        result = edits.pasteFragment(s.doc, part);
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error));
        return;
      }
      if (!s.transact(label, d => Object.assign(d, result.doc))) return;
      s.setSelection(result.selected);
      // A file announces the action when the save succeeds, or explains why it was refused.
      if (!s.editsGoToFile() && label === 'Duplicate selection') toast('Duplicated selection');
    });
  }

  function duplicateSelection() {
    if (!s.selection().size) return;
    pasteFragment(selectedFragment(), 'Duplicate selection');
  }

  // --- Whole documents -------------------------------------------------------------------------

  /** Replace the diagram as one undo step. */
  function openDocument(input: unknown, { fit = true, label = 'Open diagram' } = {}) {
    s.discardPreview();
    s.prepareForEdit();
    const valid = normalize(input);
    const camera = { ...s.doc.camera };
    s.transact(label, d => {
      Object.assign(d, valid);
      if (!fit) d.camera = camera;
    });
    batch(() => {
      s.clearSelection();
      s.setConnectFrom(null);
      s.setToolSignal('select');
      s.resetRoutes();
    });
    if (fit) requestAnimationFrame(() => s.fitView());
    return valid;
  }

  s.setDocumentOpener((d, label) => openDocument(d, { fit: false, label }));

  const confirm = (request: ConfirmRequest) =>
    s.options.confirm ? s.options.confirm(request) : request.onConfirm();

  /** The diagram kept in this browser holds work: it is not empty and not the first-visit sample. */
  function keepsWork() {
    const { title, graph } = s.doc;
    if (!graph.nodes.length && !graph.groups.length) return false;
    const sample = loadSample(DEFAULT_SAMPLE);
    return JSON.stringify([title, graph]) !== JSON.stringify([sample.title, sample.graph]);
  }

  function newDocument() {
    const open = () => openDocument(edits.emptyDiagram(), { label: 'New diagram' });
    if (!keepsWork()) return open();
    confirm({
      title: 'New diagram?',
      message:
        'The current diagram is saved in this browser. Starting a new diagram replaces it. Undo can restore it until you close this page.',
      confirmLabel: 'New diagram',
      onConfirm: open,
    });
  }

  function openSample(id: string) {
    const load = () => openDocument(loadSample(id), { label: 'Load example' });
    if (!keepsWork()) return load();
    confirm({
      title: 'Open example?',
      message:
        'This replaces the current diagram. Undo restores it. Save a copy first to keep both.',
      confirmLabel: 'Open example',
      onConfirm: load,
    });
  }
  return {
    inlineDraft,
    setInlineDraft,
    setToolInterceptor,
    setTool,
    keepsWork,
    startInlineEdit,
    finishInlineEdit,
    codeEditId,
    codeEditToken,
    codeDraft,
    startCodeEdit,
    finishCodeEdit,
    commitCodeEdit,
    onCodeSave,
    addTable,
    addNode,
    addEdge,
    completeConnection,
    quickExtend,
    insertStep,
    buildFromList,
    wrapSelection,
    drawContainer,
    deleteSelection,
    ungroupSelection,
    togglePin,
    clearManualMarkers,
    alignSelection,
    nudgeSelection,
    setColor,
    chooseTheme,
    setAppearanceOverrides,
    setShade,
    fitSelectedContainer,
    toggleCollapse,
    reverseSelectedEdge,
    insertEvent,
    noteAnchor,
    addNote,
    addFootnote: addFootnoteRow,
    selectedIcon,
    addIconKey,
    addImageKey,
    legendRowBlocked,
    addLegendRow: addLegendRowForSelection,
    addLegendLines,
    addLegendFamilies,
    eventPage,
    moveEvent,
    moveEventTo,
    phaseBlocked,
    groupAsPhase,
    resetSelectedBends,
    setLayoutIntent,
    markSelectedAs,
    addWaypointAt,
    removeWaypoint,
    reroute,
    toggleTheme,
    copySelection,
    hasClipboard,
    pasteFragment,
    duplicateSelection,
    openDocument,
    newDocument,
    openSample,
  };
}

export type ActionsPart = ReturnType<typeof createActions>;
