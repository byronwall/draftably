/**
 * Translate one committed editor edit into source statements.
 *
 * The editor works on a projected `Diagram`. When an edit is committed, the document before and
 * after it are compared and the supported differences become targeted source changes: model edits
 * become declarations, and moves become relative preferences. Geometry the translator does not
 * write snaps back when the source is reprojected, so nothing unsaved looks saved. Changes the
 * file cannot express are rejected outright.
 */
import {
  COLOR_KEYS,
  DEFAULT_THEME,
  type ColorDefinition,
  type DiagramAppearance,
} from '../model/appearance';
import { findNode, isCell, onTimeline, selectionRoots } from '../model/graph';
import { groupHeaderFor } from '../model/labels';
import { lineInsertion } from '../model/edits';
import { rectUnion } from '../model/geometry';
import { CODE_MAX_WIDTH, type CodeBlock } from '../model/code';
import type { Status } from '../model/status';
import type {
  ColorKey,
  Diagram,
  DiagramEdge,
  DiagramGroup,
  DiagramNode,
  Point,
  PortSide,
  Rect,
} from '../model/types';
import {
  contentOrigin,
  layoutFor,
  layoutView,
  MIN_GAP,
  type Scene,
  type SceneObject,
  governingLayout,
  scopeAxis,
} from './compile';
import {
  addRefinement,
  diagramLine,
  setFrameWidth,
  bare,
  clearPosition,
  declaration,
  edgeStatement,
  getAttr,
  insertAfter,
  layoutStatement,
  num,
  quoted,
  removeEdge,
  removeReferences,
  removeWhere,
  setAttr,
  statement,
  statements,
} from './source-edits';
import { authoredLabel } from './orgchart';
import {
  DSL_SHAPES,
  layoutParent,
  MARKS,
  POSITION_HINTS,
  THEME_ATTRS,
  type Mark,
  type NearSide,
  type SourceDoc,
  printStatement,
  type Statement,
  type Word,
} from './syntax';
import { ignoredPositions } from './stale';

export class UnsupportedEdit extends Error {}
/** A drop that saves nothing because the boxes go back to the places they have. */
export class KeptPlace extends UnsupportedEdit {}

/** A pasted or duplicated code node's options and body, as a new statement writes them. */
function writeCode(s: Statement, code: CodeBlock) {
  if (code.lang) setAttr(s, 'lang', bare(code.lang));
  // A table's lines run on by default; a plain listing wraps. A `wrap=` the file set stays.
  if (code.wrapSet || code.wrap === !!code.table)
    setAttr(s, 'wrap', bare(code.wrap ? 'on' : 'off'));
  // The body is written as typed, so its tabs keep the width they were read with.
  if (code.body && code.tab) setAttr(s, 'tab', bare(code.tab));
  if (code.numbers) setAttr(s, 'numbers', bare('on'));
  if (code.table) setAttr(s, 'table', bare('on'));
  if (code.labels) setAttr(s, 'labels', bare(code.labels));
  if (code.start !== 1) setAttr(s, 'start', bare(code.start));
  if (code.maxWidth !== CODE_MAX_WIDTH) setAttr(s, 'max-width', bare(code.maxWidth));
  writeBody(s, code.body ?? code.lines);
}

/** A code statement's heredoc body: its tag kept, unless a line of the code would close it. */
function writeBody(s: Statement, lines: string[]) {
  let tag = s.body?.tag ?? 'CODE';
  for (let n = 2; lines.some(l => l.trim() === tag); n++) tag = `CODE${n}`;
  s.body = { tag, lines, close: tag };
}

export interface EditInput {
  source: SourceDoc;
  scene: Scene;
  before: Diagram;
  after: Diagram;
  label: string;
  /** Selected ids when the edit was committed; moves and resizes apply to these. */
  selection: string[];
}

export interface EditResult {
  source: SourceDoc;
  /** Editor ids of new objects and connections, mapped to their ids in the source. */
  ids: Map<string, string>;
  /** Short descriptions of saved refinements, for the status message. */
  notes: string[];
  /** Objects a move placed `near` a neighbour, with where they were dropped. */
  drops: Drop[];
  /** Objects a move gave a place in a line, one list for each line. */
  lines: string[][];
}

/** A dropped object: where it was let go in the drawing, and that point in its parent. */
export interface Drop {
  id: string;
  x: number;
  y: number;
  local: { x: number; y: number };
}

/** Replace the `near` of each dropped object with a `stay` at the exact point it was dropped. */
export function keepDropped(source: SourceDoc, drops: Drop[]) {
  for (const d of drops) {
    const saved = statements(source).find(s => isSoftPosition(s) && s.args[0]?.value === d.id),
      axis = saved && getAttr(saved, 'when');
    clearPosition(source, d.id);
    addRefinement(
      source,
      statement(
        'stay',
        [bare(d.id)],
        [
          ['x', num(Math.max(0, d.local.x))],
          ['y', num(Math.max(0, d.local.y))],
          ...(axis ? [['when', axis] as [string, Word]] : []),
        ],
      ),
    );
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const objectsOf = (d: Diagram) => [...d.graph.groups, ...d.graph.nodes];

type Obj = DiagramNode & DiagramGroup;
/**
 * The attributes of a `node` or `group` line that the Diagram carries as plain fields, and the
 * word each writes (undefined: the attribute is absent). One list serves a changed declaration
 * and a new one, so an attribute added here is written by both.
 */
const OBJECT_ATTRS: Array<
  [key: string, on: 'node' | 'group' | 'both', word: (o: Obj) => Word | undefined]
> = [
  ['was', 'both', o => (o.was !== undefined ? quoted(o.was) : undefined)],
  ['was-shape', 'node', o => (o.wasShape ? bare(o.wasShape) : undefined)],
  ['was-count', 'node', o => (o.wasCount !== undefined ? bare(o.wasCount) : undefined)],
  ['href', 'both', o => (o.href !== undefined ? quoted(o.href) : undefined)],
  ['on', 'node', o => (o.on ? bare(o.on) : undefined)],
  ['overflow-of', 'node', o => (o.overflowOf ? bare(o.overflowOf) : undefined)],
  ['free-of', 'node', o => (o.freeOf ? bare(o.freeOf) : undefined)],
  ['count', 'node', o => (o.count !== undefined ? bare(o.count) : undefined)],
  ['span', 'node', o => (o.span === 'var' || (o.span && o.span > 1) ? bare(o.span) : undefined)],
  ['frame', 'group', o => (o.frame ? bare(o.frame) : undefined)],
  ['fold', 'group', o => (o.fold ? bare(o.fold) : undefined)],
  ['icon', 'both', o => (o.icon ? bare(o.icon) : undefined)],
  ['icon-pos', 'node', o => (o.iconPos === 'top' ? bare('top') : undefined)],
  ['size', 'node', o => (o.size ? bare(o.size) : undefined)],
  // A QR code writes back the way the file wrote it: `qr=href`, a Wi-Fi network, a contact card
  // or the text itself.
  [
    'qr',
    'node',
    o =>
      !o.qr || o.qr.wifi || o.qr.contact !== undefined
        ? undefined
        : o.qr.href
          ? bare('href')
          : quoted(o.qr.text),
  ],
  ['qr-wifi', 'node', o => (o.qr?.wifi ? quoted(o.qr.wifi.ssid) : undefined)],
  ['qr-password', 'node', o => (o.qr?.wifi?.password ? quoted(o.qr.wifi.password) : undefined)],
  ['qr-contact', 'node', o => (o.qr?.contact !== undefined ? quoted(o.qr.contact) : undefined)],
  ['qr-ecc', 'node', o => (o.qr?.ecc ? bare(o.qr.ecc) : undefined)],
  ['qr-size', 'node', o => (o.qr?.size ? bare(o.qr.size) : undefined)],
  ['qr-style', 'node', o => (o.qr?.style ? bare(o.qr.style) : undefined)],
  ['qr-icon', 'node', o => (o.qr?.icon ? bare(o.qr.icon) : undefined)],
];
const attrsFor = (command: string) =>
  OBJECT_ATTRS.filter(([, on]) => on === 'both' || on === command);

/** The mark that writes a change status before a command; none for `same`. */
const markOf = (status?: Status) =>
  Object.entries(MARKS).find(([, v]) => v === status)?.[0] as Mark | undefined;
const setMark = (s: Statement, status?: Status) => {
  const mark = markOf(status);
  if (mark) s.mark = mark;
  else delete s.mark;
};

function slug(text: string, fallback: string) {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s && /^[a-z_]/.test(s) ? s : s ? fallback + '-' + s : fallback;
}

function rejectUnsupported(before: Diagram, after: Diagram) {
  for (const e of after.graph.edges) {
    const a = before.layout.edges[e.id] ?? {},
      b = after.layout.edges[e.id] ?? {};
    if (!same(a.waypoints?.length ? a.waypoints : null, b.waypoints?.length ? b.waypoints : null))
      throw new UnsupportedEdit('Connection bends are not saved to diagram files yet.');
    if ((a.labelDx ?? 0) !== (b.labelDx ?? 0) || (a.labelDy ?? 0) !== (b.labelDy ?? 0))
      throw new UnsupportedEdit('Connection label positions are not saved to diagram files yet.');
    const old = before.graph.edges.find(x => x.id === e.id);
    if (e.emphasis || (old && old.emphasis !== e.emphasis))
      throw new UnsupportedEdit('Emphasized connections are not supported yet.');
  }
  // The compiler puts a marker's label above the seam. A new marker gets that for free.
  const labels = Object.fromEntries(
    Object.entries(after.layout.labels).filter(
      ([id, label]) =>
        before.layout.nodes[id] ||
        after.styles[id]?.shape !== 'marker' ||
        !same(label, { mode: 'top' }),
    ),
  );
  if (!same(before.layout.labels, labels))
    throw new UnsupportedEdit('Label positions are not saved to diagram files yet.');
  if (!same(before.layout.intent, after.layout.intent))
    throw new UnsupportedEdit('Start and end preferences are not saved to diagram files yet.');
  // A table's rows and the lines their `->` draws live in its body: the Editor leaves them be,
  // unless the whole table goes.
  const groupsAfter = new Set(after.graph.groups.map(g => g.id)),
    goneWith = (row: string) => {
      const p = before.graph.nodes.find(n => n.id === row)?.parentId;
      return !!p && !groupsAfter.has(p);
    },
    body = (what: string, row: string) =>
      new UnsupportedEdit(
        `${what} comes from the body of ${before.graph.nodes.find(n => n.id === row)?.parentId}; edit the body in the source.`,
      );
  for (const n of before.graph.nodes) {
    if (!n.row) continue;
    const now = after.graph.nodes.find(x => x.id === n.id);
    // A row may move among its table's rows, which writes an `order` line, but keeps its size.
    const [a, b] = [before.layout.nodes[n.id], after.layout.nodes[n.id]];
    if (
      !now
        ? !goneWith(n.id)
        : !same(n, now) ||
          !same(before.styles[n.id], after.styles[n.id]) ||
          a?.w !== b?.w ||
          a?.h !== b?.h ||
          !!a?.pinned !== !!b?.pinned
    )
      throw body(`Row ${n.id}`, n.id);
  }
  // A copied table would lose its body, so tables are copied in the source.
  const rowsBefore = new Set(before.graph.nodes.map(n => n.id));
  const edgesBefore = new Set(before.graph.edges.map(e => e.id));
  if (
    after.graph.nodes.some(n => n.row && !rowsBefore.has(n.id)) ||
    after.graph.edges.some(e => e.inferred && !edgesBefore.has(e.id))
  )
    throw new UnsupportedEdit('A table is copied in the source: copy its group and body there.');
  for (const e of before.graph.edges) {
    if (!e.inferred) continue;
    const now = after.graph.edges.find(x => x.id === e.id);
    if (
      !now
        ? !goneWith(e.from)
        : !same(e, now) || !same(before.layout.edges[e.id], after.layout.edges[e.id])
    )
      throw body(`The line from ${e.from} to ${e.to}`, e.from);
  }
  for (const n of after.graph.nodes) {
    const style = after.styles[n.id];
    if (n.image || style?.shape === 'image' || style?.shape === 'icon' || style?.icon)
      throw new UnsupportedEdit('Images and icons are not saved to diagram files yet.');
    if (style && !DSL_SHAPES.includes(style.shape as never))
      throw new UnsupportedEdit(`The ${style.shape} shape is not supported in diagram files.`);
  }
}

export function translateEdit(input: EditInput): EditResult {
  const { source, scene, before, after } = input;
  rejectUnsupported(before, after);
  const ids = new Map<string, string>(),
    notes: string[] = [],
    taken = new Set([...scene.objects.map(o => o.id), ...scene.edges.map(e => e.id), 'root']);
  const fresh = (text: string, fallback: string, ranges?: CodeBlock['ranges']) => {
    const base = slug(text, fallback);
    let id = base;
    for (let i = 2; taken.has(id) || ranges?.some(r => taken.has(`${id}.${r.name}`)); i++)
      id = `${base}-${i}`;
    taken.add(id);
    return id;
  };
  /**
   * The next id in the file's own numbering, such as `m8` after `m1` to `m7`, for a new event
   * of a sequence. Undefined when the lines of that kind are not numbered that way.
   */
  const nextNumbered = (command: 'edge' | 'action') => {
    const numbered = (id: string) => /^([A-Za-z_]+)(\d+)$/.exec(id),
      // An action in a file with no numbered action follows the messages' numbering.
      own = statements(source).filter(s => s.command === command),
      lines = own.some(s => numbered(s.args[0].value))
        ? own
        : statements(source).filter(s => s.command === 'edge'),
      prefixes = lines.flatMap(s => numbered(s.args[0].value)?.[1] ?? []),
      prefix = prefixes
        .sort((a, b) => prefixes.filter(p => p === b).length - prefixes.filter(p => p === a).length)
        .at(0);
    if (prefix === undefined) return undefined;
    let n = Math.max(
      0,
      ...[...taken].map(id => (numbered(id)?.[1] === prefix ? +numbered(id)![2] : 0)),
    );
    while (taken.has(`${prefix}${++n}`));
    taken.add(`${prefix}${n}`);
    return `${prefix}${n}`;
  };
  /** Source id for an editor id. */
  const sid = (id: string) => ids.get(id) ?? id;
  const parentOf = (d: Diagram, id: string) =>
    objectsOf(d).find(o => o.id === id)?.parentId ?? null;

  // Explicit colors decide what `color=auto` resolves to.
  const explicit = new Map<string, ColorKey>();
  for (const o of scene.model.objects) if (o.color !== 'auto') explicit.set(o.id, o.color);
  const autoColor = (editorParent: string | null): ColorKey => {
    for (let p = editorParent; p; p = parentOf(after, p)) {
      const c = explicit.get(sid(p));
      if (c) return c;
    }
    return 'auto';
  };
  const writeColor = (s: Statement, id: string, editorParent: string | null) => {
    const color = after.styles[id]?.color;
    if (!color) return;
    // A mind-map topic draws its branch's color, not its frame's, so the frame's is written out.
    const topic = !!scene.byId.get(sid(id))?.branch;
    if (color === 'auto' || (!topic && color === autoColor(editorParent))) {
      setAttr(s, 'color', undefined);
      explicit.delete(sid(id));
    } else {
      setAttr(s, 'color', bare(color));
      explicit.set(sid(id), color);
    }
  };

  // The heading, notes and key have their own lines; the rest of the appearance is the `theme` line.
  const look = (d: Diagram) => ({
    ...d.appearance,
    heading: undefined,
    notes: undefined,
    footnotes: undefined,
    legend: undefined,
  });
  if (!same(look(before), look(after))) writeAppearance(source, after.appearance);
  // A new row goes with the rows of its kind, or else after `anchor`, or else at the end.
  const addRow = (st: Statement, anchor?: Statement) => {
    const kin = statements(source).some(x => x.command === st.command);
    insertAfter(source, st, x => (kin ? x.command === st.command : x === anchor));
  };
  writeRows(
    source,
    'note',
    before.appearance.notes,
    after.appearance.notes,
    (st, n) => {
      st.args[0] = quoted(n.text);
      setAttr(st, 'near', n.near ? bare(sid(n.near)) : undefined);
      setAttr(st, 'side', n.near && n.side ? bare(n.side) : undefined);
    },
    n => {
      const st = statement('note', [quoted(n.text)]),
        near = n.near && sid(n.near);
      if (near) setAttr(st, 'near', bare(near));
      if (near && n.side) setAttr(st, 'side', bare(n.side));
      if (n.width) setAttr(st, 'width', bare(n.width));
      addRow(st, near ? (declaration(source, near) ?? edgeStatement(source, near)) : undefined);
    },
  );
  writeRows(
    source,
    'footnote',
    before.appearance.footnotes,
    after.appearance.footnotes,
    (st, n) => {
      st.args = [...(n.mark ? [bare(n.mark)] : []), quoted(n.text)];
    },
    n => addRow(statement('footnote', [...(n.mark ? [bare(n.mark)] : []), quoted(n.text)])),
  );
  writeRows(
    source,
    'legend',
    before.appearance.legend,
    after.appearance.legend,
    (st, e) => {
      st.args[st.args.length - 1] = quoted(e.label);
    },
    e => {
      const st = e.line
        ? statement('legend', [bare('line'), bare(e.line), quoted(e.label)])
        : e.image
          ? statement('legend', [bare('image'), quoted(e.image), quoted(e.label)])
          : e.icon && !e.family
            ? statement('legend', [bare('icon'), bare(e.icon), quoted(e.label)])
            : statement('legend', [bare(e.family!), quoted(e.label)]);
      if (e.family && e.icon) setAttr(st, 'icon', bare(e.icon));
      if (e.line && e.head) setAttr(st, 'head', bare(e.head));
      if (e.line && e.tail) setAttr(st, 'tail', bare(e.tail));
      if (e.color) setAttr(st, 'color', bare(e.color));
      if (e.shade !== undefined && (!e.line || e.color)) setAttr(st, 'shade', bare(e.shade));
      addRow(st);
    },
  );
  // A sequence's activation bars are a word on its layout line.
  const bars = !!after.layout.sequence?.bars;
  if (bars !== !!before.layout.sequence?.bars) {
    const line = layoutStatement(source, 'root');
    if (line) setAttr(line, 'activations', bars ? bare('on') : undefined);
  }

  // Title, frame width and subtitle.
  const head = before.appearance.heading ?? {},
    next = after.appearance.heading ?? {};
  // A file without a `diagram` line has no title, whatever name the editor shows for it.
  if (after.title !== before.title) diagramLine(source).args[0] = quoted(after.title);
  if (next.width !== head.width) setFrameWidth(source, next.width);
  if (next.subtitle !== head.subtitle) {
    const s = statements(source).find(x => x.command === 'subtitle');
    if (!next.subtitle) removeWhere(source, x => x === s);
    else if (s) s.args[0] = quoted(next.subtitle);
    else {
      const d = diagramLine(source, head.title);
      insertAfter(source, statement('subtitle', [quoted(next.subtitle)]), x => x === d);
    }
  }

  // Removed objects and connections.
  const afterIds = new Set(objectsOf(after).map(o => o.id));
  for (const o of objectsOf(before))
    if (!afterIds.has(o.id)) {
      removeWhere(source, s => s === declaration(source, o.id));
      removeReferences(source, o.id);
    }
  const afterEdges = new Set(after.graph.edges.map(e => e.id));
  for (const e of before.graph.edges) if (!afterEdges.has(e.id)) removeEdge(source, e.id);

  // New containers (outermost first), then new shapes.
  const beforeIds = new Set(objectsOf(before).map(o => o.id));
  const depth = (id: string) => {
    let n = 0;
    for (let p = parentOf(after, id); p; p = parentOf(after, p)) n++;
    return n;
  };
  const added = [
    ...after.graph.groups
      .filter(g => !beforeIds.has(g.id))
      .sort((a, b) => depth(a.id) - depth(b.id)),
    ...after.graph.nodes.filter(n => !beforeIds.has(n.id)),
  ];
  for (const o of added) {
    const type = after.graph.groups.includes(o as never) ? 'group' : 'node';
    // A copy of an assistant or a vacant role keeps its role, and the label as written.
    const role = after.styles[o.id]?.role,
      title = authoredLabel(o.title, role === 'vacant');
    const code = (o as DiagramNode).code,
      id = fresh(title, code ? (code.table ? 'table' : 'code') : type, code?.ranges);
    ids.set(o.id, id);
    const s = statement(type, [bare(id), ...(code && !title ? [] : [quoted(title)])]);
    if (type === 'node' && role) setAttr(s, 'role', bare(role));
    if (o.parentId) setAttr(s, 'in', bare(sid(o.parentId)));
    const shape = after.styles[o.id]?.shape;
    if (type === 'node' && shape && shape !== 'box') setAttr(s, 'shape', bare(shape));
    if (code) writeCode(s, code);
    writeColor(s, o.id, o.parentId ?? null);
    writeShade(s, after.styles[o.id]?.shade);
    // A copy keeps every attribute and the change mark of the object it came from.
    // A `span` belongs to a cell: a copy of a cells container is a plain container, so its
    // children leave theirs behind.
    const layout = o.parentId && layoutStatement(source, sid(o.parentId)),
      cells = layout && layout.args[1]?.value === 'cells';
    if (cells && shape === 'marker') placeMarker(source, layout, id);
    for (const [key, , word] of attrsFor(type))
      if (key !== 'span' || cells) setAttr(s, key, word(o as Obj));
    setMark(s, after.styles[o.id]?.status);
    insertAfter(source, s, isDeclaration);
    // A callout can name the copy's range only if the new listing declares it too.
    if (code)
      for (const r of code.ranges ?? []) {
        const range = statement('range', [bare(`${id}.${r.name}`)]);
        if (r.label) range.args.push(quoted(r.label));
        // An unreadable src= copies as one placeholder line with no code to match.
        if (r.match && !code.src?.placeholder) {
          setAttr(range, 'match', quoted(r.match));
          if (r.span && r.span > 1) setAttr(range, 'span', bare(r.span));
        } else setAttr(range, 'lines', bare(`${code.start + r.from}-${code.start + r.to}`));
        setAttr(range, 'color', bare(r.color));
        setMark(range, r.status);
        addRow(range, s);
      }
  }

  // All copies now have source IDs, even when a queue precedes its resource.
  for (const n of after.graph.nodes) {
    const old = findNode(before, n.id);
    const id = sid(n.id);
    if (!old && n.units) {
      const decl = declaration(source, id)!;
      for (const key of ['on', 'overflow-of', 'free-of']) {
        const ref = getAttr(decl, key);
        if (ref) setAttr(decl, key, bare(sid(ref.value)));
      }
    }
    if (same(old?.units, n.units)) continue;
    const st = statements(source).find(x => x.command === 'units' && x.args[0]?.value === id);
    if (!n.units) {
      removeWhere(source, x => x === st);
      continue;
    }
    const line = st ?? statement('units', [bare(id)]);
    for (const key of [
      'shape',
      'icon',
      'color',
      'shade',
      'size',
      'gap',
      'extent',
      'columns',
      'caption',
    ] as const) {
      const v = n.units[key];
      setAttr(line, key, v === undefined ? undefined : bare(v));
    }
    if (!st) insertAfter(source, line, x => x === declaration(source, id));
  }

  // Changed objects.
  for (const o of objectsOf(after)) {
    if (!beforeIds.has(o.id)) continue;
    const old = objectsOf(before).find(x => x.id === o.id)!,
      s = declaration(source, o.id);
    if (!s) continue;
    if (o.title !== old.title)
      s.args[1] = quoted(authoredLabel(o.title, after.styles[o.id]?.role === 'vacant'));
    for (const [key, , word] of attrsFor(s.command))
      if (word(o as Obj)?.value !== word(old as Obj)?.value) setAttr(s, key, word(o as Obj));
    if ((o.parentId ?? null) !== (old.parentId ?? null)) {
      setAttr(s, 'in', o.parentId ? bare(sid(o.parentId)) : undefined);
      // Relative preferences are between siblings; the old ones no longer apply.
      removeWhere(
        source,
        x => x.command === 'near' && (x.args[0]?.value === o.id || x.args[1]?.value === o.id),
      );
      removeWhere(
        source,
        x => (x.command === 'align' || x.command === 'order') && x.args.some(w => w.value === o.id),
      );
    }
    const a = before.styles[o.id],
      b = after.styles[o.id];
    if (a?.color !== b?.color) writeColor(s, o.id, o.parentId ?? null);
    if (a?.shade !== b?.shade) writeShade(s, b?.shade);
    if (
      s.command === 'node' &&
      a?.shape !== b?.shape &&
      (a?.shape === 'code' || b?.shape === 'code')
    )
      throw new UnsupportedEdit('A code node keeps its shape; edit its body in the source.');
    if (s.command === 'node' && a?.shape !== b?.shape)
      setAttr(s, 'shape', b.shape === 'box' ? undefined : bare(b.shape));
    const code = (o as DiagramNode).code,
      was = (old as DiagramNode).code;
    // An Editor edit carries the body it wrote. It is written only when the edit changed it, so
    // a caption edit never writes an older body over a file that changed since.
    const body =
      code?.body && code.body.join('\n') !== (was?.body ?? was?.lines ?? []).join('\n')
        ? code.body
        : undefined;
    if (s.command === 'node' && code && was && (code.table !== was.table || body)) {
      if (getAttr(s, 'src'))
        throw new UnsupportedEdit('This code node reads its lines from a file; edit that file.');
      if (code.table !== was.table) setAttr(s, 'table', code.table ? bare('on') : undefined);
      // The file's heredoc must still be the one the edit started from: a body edited elsewhere
      // in the meantime is not written over.
      if (body && was.body && (s.body?.lines ?? []).join('\n') !== was.body.join('\n'))
        throw new UnsupportedEdit(
          'This code changed in the file while you edited it, so your edit was not saved.',
        );
      if (body) writeBody(s, body);
    }
    if (a?.status !== b?.status) setMark(s, b?.status);
  }

  // Connections.
  const ports = (cfg: { fromSide?: PortSide; toSide?: PortSide } | undefined, s: Statement) => {
    setAttr(s, 'from', cfg?.fromSide && cfg.fromSide !== 'auto' ? bare(cfg.fromSide) : undefined);
    setAttr(s, 'to', cfg?.toSide && cfg.toSide !== 'auto' ? bare(cfg.toSide) : undefined);
  };
  // Both ends topics of one mind map or people of one org chart: a line there with no written
  // end is a branch or a reporting line.
  const objects = new Map(scene.model.objects.map(o => [o.id, o])),
    maps = scene.model.layouts.filter(l => l.mindmap || l.orgchart).map(l => l.scope),
    inMap = (e: DiagramEdge) =>
      maps.some(
        m => layoutParent(objects, sid(e.from)) === m && layoutParent(objects, sid(e.to)) === m,
      );
  const beforeEdges = new Map(before.graph.edges.map(e => [e.id, e]));
  const writeEdge = (e: DiagramEdge, s: Statement, old?: DiagramEdge) => {
    // An action has its own line: its participant and its label. A self-message turns into one,
    // and back, when its kind changes.
    if (e.message === 'action') {
      const label = e.label || s.args.find(w => w.quoted)?.value || e.id;
      s.command = 'action';
      s.attrs = [];
      s.args = [s.args[0], bare(sid(e.from)), quoted(label)];
      return;
    }
    s.command = 'edge';
    if (!old || old.status !== e.status) setMark(s, e.status);
    if (!old || old.was !== e.was)
      setAttr(s, 'was', e.was !== undefined ? quoted(e.was) : undefined);
    // A new line, or a line moved onto a topic (#927), to a topic that keeps its parent line is a
    // cross-link. Plain, it would be a tree line too, and the first one in reading order would
    // take the topic from its parent.
    const parented =
      (!old || old.to !== e.to) &&
      inMap(e) &&
      after.graph.edges.some(
        x => x.id !== e.id && x.branch && x.to === e.to && beforeEdges.get(x.id)?.to === e.to,
      );
    if (!old || old.constraint !== e.constraint || parented)
      setAttr(s, 'constraint', e.constraint === false || parented ? bare('false') : undefined);
    // An end on a code range keeps its range name, while that node still has the range.
    const has = (id: string, range: string) =>
        after.graph.nodes.some(n => n.id === id && n.code?.ranges?.some(r => r.name === range)),
      end = (id: string, range?: string) =>
        bare(sid(id) + (range && has(id, range) ? '.' + range : ''));
    s.args = [s.args[0], end(e.from, e.fromRange), bare('->'), end(e.to, e.toRange)];
    if (e.label) s.args.push(quoted(e.label));
    // An end the edit left alone keeps what the line says: in a mind map a written `head=arrow`
    // or `directed=true` is what keeps the line out of the tree. An undirected line or a message
    // has no ends to mark, so it drops them.
    const ends = e.directed !== false && !e.message;
    if (!old || old.directed !== e.directed || e.message)
      setAttr(s, 'directed', e.directed === false && !e.message ? bare('false') : undefined);
    // In a mind map a plain line is a branch, drawn with no head, so a chosen arrow is written out.
    if (!ends || !old || old.head !== e.head)
      setAttr(
        s,
        'head',
        !ends
          ? undefined
          : // A copied branch or reporting line draws headless as a plain line again.
            e.head && !(e.branch && e.head === 'none')
            ? bare(e.head)
            : old && inMap(e)
              ? bare('arrow')
              : undefined,
      );
    if (!ends || !old || old.tail !== e.tail)
      setAttr(s, 'tail', ends && e.tail ? bare(e.tail) : undefined);
    const kind = getAttr(s, 'kind')?.value;
    // A kind of message draws its own dashes, so it never takes `kind=` beside it.
    if (e.message) setAttr(s, 'kind', undefined);
    else if (e.dashed) setAttr(s, 'kind', bare('async'));
    else if (kind === 'async') setAttr(s, 'kind', undefined);
    // A reply that names its message needs only `answers=`.
    setAttr(
      s,
      'message',
      e.message && !(e.message === 'reply' && e.replyTo) ? bare(e.message) : undefined,
    );
    setAttr(s, 'answers', e.replyTo ? bare(sid(e.replyTo)) : undefined);
    // A new or pasted line keeps its color; an edit that leaves the color alone keeps the line's.
    if (!old || old.color !== e.color || old.shade !== e.shade) {
      setAttr(s, 'color', e.color ? bare(e.color) : undefined);
      setAttr(s, 'shade', e.color && e.shade ? bare(String(e.shade)) : undefined);
    }
    if (!old || old.icon !== e.icon || !e.label)
      setAttr(s, 'icon', e.icon && e.label ? bare(e.icon) : undefined);
    ports(after.layout.edges[e.id], s);
  };
  for (const e of after.graph.edges) {
    if (e.unitTie) continue;
    const old = beforeEdges.get(e.id);
    if (!old) {
      const id =
        (after.layout.sequence && nextNumbered(e.message === 'action' ? 'action' : 'edge')) ||
        fresh(`${sid(e.from)}-${sid(e.to)}`, 'edge');
      ids.set(e.id, id);
      const s = statement('edge', [bare(id)]);
      writeEdge(e, s);
      // A sequence reads its events in file order, so a new one goes where it was put: after
      // the event above it, in that event's phase, or before the one below it.
      const order = after.graph.edges,
        at = order.indexOf(e),
        above =
          after.layout.sequence && at > 0
            ? edgeStatement(source, sid(order[at - 1].id))
            : undefined,
        below = after.layout.sequence
          ? edgeStatement(source, sid(order[at + 1]?.id ?? ''))
          : undefined;
      if (above) {
        source.lines.splice(source.lines.indexOf(above) + 1, 0, s);
        for (const p of statements(source))
          if (p.command === 'phase') {
            const i = p.args.findIndex((w, k) => k > 1 && w.value === above.args[0].value);
            if (i > 0) p.args.splice(i + 1, 0, bare(id));
          }
      } else if (below) source.lines.splice(source.lines.indexOf(below), 0, s);
      else if (statements(source).some(x => x.command === 'edge'))
        insertAfter(source, s, x => x.command === 'edge');
      else insertAfter(source, s, isDeclaration);
    } else if (!same(old, e) || !same(before.layout.edges[e.id], after.layout.edges[e.id])) {
      const s = edgeStatement(source, e.id);
      if (s) writeEdge(e, s, old);
    }
  }

  // An edit that adds a tree line or moves one's end can make a branch longer, and a plain
  // cross-link into a topic would then win the tree's breadth-first race for it (#928). Each
  // drawn cross-link the edit left alone is written out as one.
  const treeEdit = after.graph.edges.some(e => {
    const old = beforeEdges.get(e.id);
    return inMap(e) && (!old || old.from !== e.from || old.to !== e.to);
  });
  if (treeEdit)
    for (const x of after.graph.edges) {
      const old = beforeEdges.get(x.id),
        kept = old && same(old, x) && !x.branch && inMap(x),
        line = kept ? edgeStatement(source, x.id) : undefined;
      if (
        line &&
        !getAttr(line, 'constraint') &&
        !getAttr(line, 'head') &&
        !getAttr(line, 'directed') &&
        before.graph.edges.some(y => y.branch && y.to === x.to)
      )
        setAttr(line, 'constraint', bare('false'));
    }

  writePhases(source, before, after, sid);
  moveEvents(source, before, after);
  const drops: Drop[] = [],
    lines = placeSelection(input, sid, notes, drops);
  describeEdit(input, notes);
  return { source, ids, notes, drops, lines };
}

/**
 * A sequence's `phase` lines: a new phase is added after the last one, a removed one goes with
 * its line, and a phase whose label or events changed is written again. A rewritten list of
 * events follows the file order.
 */
function writePhases(
  source: SourceDoc,
  before: Diagram,
  after: Diagram,
  sid: (id: string) => string,
) {
  const was = new Map(before.layout.sequence?.phases.map(p => [p.id, p])),
    now = after.layout.sequence?.phases ?? [],
    lineOf = (id: string) =>
      statements(source).find(x => x.command === 'phase' && x.args[0]?.value === id);
  for (const [id] of was)
    if (!now.some(p => p.id === id)) {
      const line = lineOf(id);
      source.lines = source.lines.flatMap(l =>
        l !== line ? [l] : line.comment ? [{ kind: 'comment' as const, text: line.comment }] : [],
      );
    }
  const order = after.graph.edges.map(e => e.id);
  for (const p of now) {
    const old = was.get(p.id);
    let line = lineOf(p.id);
    // A phase whose events were all deleted lost its line with the last of them.
    if (old && !line) continue;
    if (!line) {
      line = statement('phase', [bare(p.id), quoted(p.label)]);
      if (statements(source).some(x => x.command === 'phase'))
        insertAfter(source, line, x => x.command === 'phase');
      else insertAfter(source, line, x => x.command === 'edge' || x.command === 'action');
    } else if (old!.label !== p.label) line.args[1] = quoted(p.label);
    const gone = old?.ids.filter(id => !p.ids.includes(id)) ?? [],
      added = p.ids.filter(id => !old?.ids.includes(id));
    if (old && line.args.length > 2 && !gone.length && !added.length) continue;
    // The line already holds events the edit inserted beside its own, so they stay.
    const ids = [
      ...line.args
        .slice(2)
        .map(w => w.value)
        .filter(id => !gone.map(sid).includes(id)),
      ...added.map(sid),
    ];
    const rank = (id: string) => order.findIndex(x => sid(x) === id);
    line.args = [line.args[0], line.args[1], ...ids.sort((a, b) => rank(a) - rank(b)).map(bare)];
  }
}

/**
 * A sequence's events in a new order: their lines trade places, each with its own comment. A
 * move that would put a reply above the message it answers, or split a phase, is refused with
 * the reason, since neither the reply nor the phase can follow without the author's word.
 * `moveEventTo` already moved an event into or out of a phase, so a split here is the only
 * event of one phase dropped inside another.
 */
function moveEvents(source: SourceDoc, before: Diagram, after: Diagram) {
  if (!after.layout.sequence) return;
  const kept = new Set(after.graph.edges.map(e => e.id)),
    was = before.graph.edges.filter(e => kept.has(e.id)).map(e => e.id),
    now = after.graph.edges.filter(e => was.includes(e.id)).map(e => e.id);
  if (was.join('\0') === now.join('\0')) return;
  const all = after.graph.edges.map(e => e.id);
  for (const e of after.graph.edges)
    if (e.replyTo && all.indexOf(e.replyTo) > all.indexOf(e.id))
      throw new UnsupportedEdit(
        `${e.id} answers ${e.replyTo}, so it stays below it. Move ${e.replyTo} first, or clear the reply's "Reply to".`,
      );
  for (const p of after.layout.sequence.phases) {
    const at = p.ids.map(id => all.indexOf(id)).filter(i => i >= 0);
    if (at.length && Math.max(...at) - Math.min(...at) + 1 !== at.length)
      throw new UnsupportedEdit(
        `That move would split the phase "${p.label}". Change the phase's messages in the source first.`,
      );
  }
  // An event's line and the comment lines right above it move as one block.
  const blockOf = (id: string) => {
    const end = source.lines.indexOf(edgeStatement(source, id)!);
    let start = end;
    while (start > 0 && source.lines[start - 1].kind === 'comment') start--;
    return { start, end };
  };
  const blocks = was.map(blockOf),
    text = new Map(
      was.map((id, i) => [id, source.lines.slice(blocks[i].start, blocks[i].end + 1)]),
    ),
    out: typeof source.lines = [];
  let at = 0;
  blocks.forEach((b, i) => {
    out.push(...source.lines.slice(at, b.start), ...text.get(now[i])!);
    at = b.end + 1;
  });
  source.lines = [...out, ...source.lines.slice(at)];
}

function writeShade(s: Statement, shade: number | undefined) {
  setAttr(s, 'shade', shade === undefined ? undefined : bare(shade));
}

/**
 * Rewrite the `command` statements (`note`, `legend`) whose rows changed, matched by order. Rows
 * an edit removes are taken from where the lists first differ. Rows an edit adds come last in
 * `after`, and `add` writes each one.
 */
function writeRows<T>(
  source: SourceDoc,
  command: string,
  before: readonly T[] = [],
  after: readonly T[] = [],
  write: (s: Statement, row: T) => void,
  add: (row: T) => void,
) {
  const rows = statements(source).filter(s => s.command === command);
  let old = [...before];
  if (after.length < old.length) {
    let i = 0;
    while (i < after.length && same(old[i], after[i])) i++;
    const gone = rows.splice(i, old.length - after.length);
    removeWhere(source, x => gone.includes(x));
    old = [...old.slice(0, i), ...old.slice(i + gone.length)];
  }
  after.forEach((row, i) => {
    if (rows[i] && !same(old[i], row)) write(rows[i], row);
  });
  after.slice(old.length).forEach(add);
}

const colorKey = (s: Statement) => `${s.args[0]?.value}:${getAttr(s, 'shade')?.value ?? 500}`;

/**
 * Write a diagram appearance as the file's `theme` line and `theme-color` statements. Statements
 * for colors that are no longer defined are removed; the rest are updated in place, so comments
 * next to them stay.
 */
export function writeAppearance(source: SourceDoc, appearance: DiagramAppearance) {
  let theme = statements(source).find(s => s.command === 'theme');
  // The default theme with no overrides needs no line, so the editor adds none.
  const follows =
    appearance.theme === DEFAULT_THEME &&
    Object.values(appearance.overrides).every(v => v === undefined);
  if (!theme && !follows) {
    theme = statement('theme', [bare(appearance.theme)]);
    const diagram = statements(source).find(s => s.command === 'diagram');
    const at = diagram ? source.lines.indexOf(diagram) + 1 : 0;
    source.lines.splice(at, 0, theme, ...(diagram ? [] : [{ kind: 'blank' as const }]));
  }
  if (theme) {
    theme.args = [bare(appearance.theme)];
    for (const [attr, key] of Object.entries(THEME_ATTRS)) {
      const value = appearance.overrides[key];
      setAttr(
        theme,
        attr,
        value === undefined
          ? undefined
          : COLOR_KEYS.some(k => k === key)
            ? quoted(String(value))
            : bare(value),
      );
    }
  }
  const wanted = new Map<string, ColorDefinition>(
    appearance.colors.map(c => [`${c.family}:${c.shade}`, c]),
  );
  removeWhere(source, s => s.command === 'theme-color' && !wanted.has(colorKey(s)));
  for (const [key, c] of wanted) {
    let s = statements(source).find(x => x.command === 'theme-color' && colorKey(x) === key);
    if (!s) {
      s = statement('theme-color', [bare(c.family)], [['shade', bare(c.shade)]]);
      insertAfter(source, s, x => x.command === 'theme' || x.command === 'theme-color');
    }
    for (const field of ['fill', 'stroke', 'ink'] as const)
      setAttr(s, field, c[field] ? quoted(c[field]) : undefined);
  }
}

/**
 * The direction the layout around an object reads along: its parent's `layout` line, or the
 * nearest ancestor's that names one. Diagrams read down unless told otherwise.
 */
function readsAlong(source: SourceDoc, parentOf: (id: string) => string) {
  return (id: string): 'right' | 'down' => {
    for (let p = parentOf(id); ; p = parentOf(p)) {
      const s = layoutStatement(source, p),
        algorithm = s?.args[1]?.value,
        direction = s && getAttr(s, 'direction')?.value;
      if (algorithm === 'row' || direction === 'right') return 'right';
      if (algorithm === 'column' || direction === 'down') return 'down';
      if (p === 'root') return 'down';
    }
  };
}

/** Local rectangle of an object relative to its parent's content origin in the compiled scene. */
function localRect(scene: Scene, parent: string, r: Rect): Rect | null {
  if (parent === 'root') return { ...r };
  const p = scene.byId.get(parent);
  if (!p) return null;
  const o = contentOrigin(p, groupHeaderFor(scene.look, p.titleLines), scene.look.groupInset);
  return { x: r.x - o.x, y: r.y - o.y, w: r.w, h: r.h };
}

interface Candidate {
  ref: string;
  side: NearSide;
  gap: number;
  offset: number;
  score: number;
}

/**
 * The sibling an object reads next to: the nearest one it lines up with, beside it or stacked on
 * it, without overlapping it. A box beside another must share some of its height, and a box
 * stacked on another some of its width. Stacking along the reading direction wins unless a side
 * neighbour is less than half as far: a node dropped under another in a column that reads down is
 * below it, not beside the node across the gap.
 */
function nearestSibling(
  me: Rect,
  siblings: Array<{ id: string; r: Rect }>,
  reads: 'right' | 'down',
): Candidate | null {
  let best: Candidate | null = null;
  for (const { id, r } of siblings) {
    const dx = me.x + me.w / 2 - (r.x + r.w / 2),
      dy = me.y + me.h / 2 - (r.y + r.h / 2);
    const options: Candidate[] = [];
    const horizontal = dx >= 0 ? me.x - (r.x + r.w) : r.x - (me.x + me.w),
      vertical = dy >= 0 ? me.y - (r.y + r.h) : r.y - (me.y + me.h),
      sharesHeight = me.y < r.y + r.h && r.y < me.y + me.h,
      sharesWidth = me.x < r.x + r.w && r.x < me.x + me.w;
    if (horizontal >= 0 && sharesHeight)
      options.push({
        ref: id,
        side: dx >= 0 ? 'right' : 'left',
        gap: horizontal,
        offset: dy,
        score: 0,
      });
    if (vertical >= 0 && sharesWidth)
      options.push({
        ref: id,
        side: dy >= 0 ? 'below' : 'above',
        gap: vertical,
        offset: dx,
        score: 0,
      });
    for (const c of options) {
      c.gap = Math.round(c.gap);
      c.offset = Math.round(c.offset);
      c.score = c.gap + Math.abs(c.offset) * 0.6;
      if ((c.side === 'above' || c.side === 'below') !== (reads === 'down')) c.score *= 2;
      if (!best || c.score < best.score) best = c;
    }
  }
  return best && best.gap <= 2000 ? best : null;
}

/** A new marker normally follows the last cell. If that seam is taken, use the last free one. */
function placeMarker(source: SourceDoc, layout: Statement, id: string) {
  const group = layout.args[0].value,
    lines = statements(source),
    written = lines.find(s => s.command === 'order' && s.args[0]?.value === group),
    members = lines.filter(s => s.command === 'node' && getAttr(s, 'in')?.value === group),
    markers = new Set(
      members.filter(s => getAttr(s, 'shape')?.value === 'marker').map(s => s.args[0].value),
    ),
    listed = written?.args.slice(1).map(a => a.value) ?? [],
    order = [...new Set([...listed, ...members.map(s => s.args[0].value)])];
  if (!markers.has(order.at(-1)!)) return;
  // With an explicit single column and vertical bars, every cell starts at the same x.
  const shared =
      Number(getAttr(layout, 'columns')?.value) === 1 &&
      getAttr(layout, 'direction')?.value !== 'down',
    at = order.findLastIndex(
      (cell, i) => !markers.has(cell) && (i === 0 || !markers.has(order[i - 1])),
    );
  if (at < 0 || (shared && markers.size > 1))
    throw new UnsupportedEdit(
      'Every seam already has a marker. This copy would cover another marker.',
    );
  order.splice(at, 0, id);
  const args = [bare(group), ...order.map(c => bare(c))];
  if (written) written.args = args;
  else addRefinement(source, statement('order', args));
}

/**
 * Write the order a dragged cell's group reads in after the drop: the cell goes before the first
 * other cell it now reads before, row by row. Markers stay before the cell they preceded. Returns
 * whether the order changed.
 */
function reorderCells(input: EditInput, sid: (id: string) => string, id: string) {
  const { source, scene, after } = input,
    group = sid(findNode(after, id)!.parentId!),
    kids = scene.objects.filter(o => o.parent === group),
    markers = kids.filter(o => o.shape === 'marker');
  // The compiled order: cells row by row, each marker before the cell on its seam.
  const parts = kids
    .filter(o => o.shape !== 'marker')
    .sort((a, b) => a.localY - b.localY || a.localX - b.localX);
  const following = new Map(
    markers.map(m => {
      const across = m.h > m.w,
        seam = across ? m.localX + m.w / 2 : m.localY + m.h / 2;
      return [m.id, parts.find(p => (across ? p.localX : p.localY) >= seam - 0.5)?.id];
    }),
  );
  const withMarkers = (list: string[]) => {
    const out = [...list];
    for (const m of markers) {
      const next = following.get(m.id);
      out.splice(next ? out.indexOf(next) : out.length, 0, m.id);
    }
    return out;
  };
  const current = withMarkers(parts.map(p => p.id));
  // Where the dragged cell now reads: before the first other cell it precedes.
  const at = after.layout.nodes[id],
    me = { x: at.x + at.w / 2, y: at.y + at.h / 2 };
  const others = parts.map(p => p.id).filter(p => p !== id),
    precedes = (o: string) => {
      const r = after.layout.nodes[o],
        c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
      return Math.abs(c.y - me.y) < Math.min(r.h, at.h) / 2 ? me.x < c.x : me.y < c.y;
    };
  const next = others.findIndex(precedes);
  others.splice(next < 0 ? others.length : next, 0, id);
  const order = withMarkers(others);
  if (order.every((c, i) => c === current[i])) return false;
  removeWhere(source, s => s.command === 'order' && s.args[0]?.value === group);
  addRefinement(source, statement('order', [bare(group), ...order.map(c => bare(c))]));
  return true;
}

/**
 * Write the lane order a drop leaves a scope in: its participants and bands left to right as they
 * now stand. Returns whether the order changed.
 */
function reorderLanes(input: EditInput, scope: string) {
  const { source, scene, after } = input,
    lanes = scene.objects
      .filter(o => o.parent === scope && after.layout.nodes[o.id])
      .sort((a, b) => a.x - b.x)
      .map(o => o.id),
    mid = (id: string) => after.layout.nodes[id].x + after.layout.nodes[id].w / 2,
    order = [...lanes].sort((a, b) => mid(a) - mid(b));
  if (order.every((id, i) => id === lanes[i])) return false;
  removeWhere(source, s => s.command === 'order' && s.args[0]?.value === scope);
  addRefinement(source, statement('order', [bare(scope), ...order.map(id => bare(id))]));
  return true;
}

/** The built-in recipe that arranges a scope's children, or `engine` when its line names one. */
function recipeOf(source: SourceDoc, scope: string) {
  const s = layoutStatement(source, scope);
  if (s && getAttr(s, 'engine')) return 'engine';
  return s?.args[1]?.value ?? (scope === 'root' ? 'flow' : 'column');
}

/**
 * A drop in a scope that places its children in one line (a `row`, a `column`, or the lanes of a
 * swim-lane diagram) is a new order, not a position. The dropped objects go before the first
 * sibling whose middle they now precede along the line, and the scope's `order` line says so.
 * The automatic line places its children again. If a pin interrupts that line, the free boxes
 * need soft positions too, so they stay on the side of the pin where they were dropped.
 *
 * Returns null when the drop left the line (it sits beside the siblings, not among them) or the
 * siblings do not stand in one line, so the caller saves a position as before; otherwise whether
 * the order changed.
 */
function reorderLine(
  source: SourceDoc,
  scene: Scene,
  scope: string,
  moved: Map<string, Rect>,
  along: 'x' | 'y',
  lineDrop: { place?: string; stays: Map<string, Point> },
): boolean | null {
  const siblings = scene.objects.filter(o => o.parent === scope),
    kids = siblings.filter(o => !moved.has(o.id)),
    // Swim lanes are placed by their order alone: a pin on one has no effect.
    lanes = scope === 'root' && recipeOf(source, scope) === 'lanes',
    pins = new Map(
      scene.model.hints.flatMap(h => (h.type === 'pin' && !lanes ? [[h.id, h] as const] : [])),
    );
  if (!kids.length) return false;
  // A pin goes where it was dropped, not to a slot, and the boxes moved with it keep their
  // distance (#1183).
  if ([...moved.keys()].some(id => pins.has(id))) return null;
  const place = lineInsertion(kids, rectUnion([...moved.values()]), along);
  if (!place) return null;
  const { line, index } = place,
    // The line puts the dragged boxes side by side, whatever stood between them (#1213).
    dropped = [...moved].sort((p, q) => p[1][along] - q[1][along]).map(([id, r]) => ({ ...r, id })),
    slots = [...line.slice(0, index), ...dropped, ...line.slice(index)],
    order = slots.map(k => k.id),
    fixed = line.find(k => pins.has(k.id)),
    // With pins the drawing may read in a different order from the declarations or the order line.
    written = statements(source).find(s => s.command === 'order' && s.args[0]?.value === scope),
    listed = written?.args.slice(1).map(a => a.value) ?? [],
    declared = statements(source).flatMap(s => (isDeclaration(s) ? [s.args[0].value] : [])),
    // As the layout reads it: the listed boxes, then the others as declared.
    current = fixed
      ? [...siblings].sort((p, q) => p[along] - q[along]).map(o => o.id)
      : [...new Set([...listed, ...declared])].filter(id => order.includes(id)),
    changed = !same(current, order);
  // A box that stays in its place needs no room.
  if (fixed && (changed || !dropped.every(({ id }) => siblings.some(o => o.id === id)))) {
    const spots = aroundPins(scene, scope, siblings, slots, line, pins, fixed, along);
    // Reordering alone would put the unpinned boxes back in their automatic slots.
    if (changed) for (const [id, at] of spots) if (!pins.has(id)) lineDrop.stays.set(id, at);
  }
  const title = (id: string) => scene.byId.get(id)?.label || id,
    names = dropped.map(k => title(k.id)).join(', '),
    prev = order[index - 1],
    next = order[index + moved.size];
  lineDrop.place = prev
    ? `Moved ${names} after ${title(prev)}`
    : next
      ? `Moved ${names} before ${title(next)}`
      : `Moved ${names}`;
  if (changed) {
    removeWhere(source, s => s.command === 'order' && s.args[0]?.value === scope);
    addRefinement(source, statement('order', [bare(scope), ...order.map(o => bare(o))]));
  }
  return changed;
}

/**
 * Where a line with a pin in it puts its boxes, relative to the scope's content: they keep the
 * scope's gap, and pack back from the next pin where they lack room. Never moves a pin or crosses
 * a group wall; throws when the boxes do not fit.
 */
function aroundPins(
  scene: Scene,
  scope: string,
  siblings: SceneObject[],
  slots: Array<Rect & { id: string }>,
  line: SceneObject[],
  pins: Map<string, Point>,
  fixed: SceneObject,
  along: 'x' | 'y',
) {
  const across = along === 'x' ? 'y' : 'x',
    size = along === 'x' ? 'w' : 'h',
    // A theme can shift all content inside a frame. Measure stays relative to the pin itself.
    origin = { x: fixed.x - pins.get(fixed.id)!.x, y: fixed.y - pins.get(fixed.id)!.y },
    // A pin may be far from the automatic line. Its distance says nothing about the line's gap.
    gap = Math.max(MIN_GAP, layoutFor(scene.model, scope).gap),
    pinned = (k: { id: string }) => pins.has(k.id);
  let cursor = Math.min(...siblings.map(k => k[along]));
  // Moving the leading box past a pin can leave the start of the line empty.
  // Use that room on the return drag before squeezing a gap down to MIN_GAP.
  if (slots[0] !== line[0] && cursor === fixed[along]) cursor = Math.min(cursor, origin[along]);
  const spaced = slots.map(k => {
    if (pinned(k)) cursor = k[along];
    const start = cursor;
    cursor += k[size] + gap;
    return start;
  });
  const pack = (space: number) => {
    const starts = [...spaced];
    let refused: string | undefined;
    for (let i = slots.length - 2; i >= 0; i--) {
      if (pinned(slots[i]) && pinned(slots[i + 1])) continue;
      const end = starts[i + 1] - space - slots[i][size];
      if (starts[i] <= end + 0.5) continue;
      if (pinned(slots[i])) refused = 'The boxes do not fit between the pins.';
      else starts[i] = end;
    }
    return { starts, refused };
  };
  // Keep the line's own gap while the free room before the pin allows it (X9).
  const wide = pack(gap),
    { starts, refused } =
      !wide.refused && wide.starts[0] >= origin[along] - 0.5 ? wide : pack(MIN_GAP);
  if (scope !== 'root' && starts[0] < origin[along] - 0.5)
    throw new UnsupportedEdit('The boxes do not fit before the pin.');
  if (refused) throw new UnsupportedEdit(refused);
  // A row lines its boxes up by their tops, and a column by their left sides.
  let side = Math.min(...line.map(k => k[across]));
  if (scope !== 'root') side = Math.max(origin[across], side);
  const own = new Map(line.map(k => [k.id, k[across]]));
  return slots.map((k, i): [string, Point] => {
    const at = { x: starts[i], y: starts[i], [across]: own.get(k.id) ?? side };
    return [k.id, { x: at.x - origin.x, y: at.y - origin.y }];
  });
}

function placeSelection(
  input: EditInput,
  sid: (id: string) => string,
  notes: string[],
  drops: Drop[],
): string[][] {
  const { source, before, after, label } = input,
    // A sequence places everything in lanes, so no position would change the drawing.
    lanes = layoutStatement(source, 'root')?.args[1]?.value === 'sequence',
    // Swim lanes rank every step by its connections, so a step has a lane and no position.
    swim = recipeOf(source, 'root') === 'lanes',
    laneAxis = layoutStatement(source, 'root')
      ? getAttr(layoutStatement(source, 'root')!, 'direction')?.value === 'down'
        ? 'x'
        : 'y'
      : 'y';
  // The words for an object in a message: its label, or its id when it has none.
  const titleOf = (id: string) =>
    [...after.graph.nodes, ...after.graph.groups].find(o => o.id === id)?.title || id;
  let keptLane = false,
    keptStep = false,
    keptSwim = false;
  // Objects whose drop was saved as structure (an order or a container), which need no anchors.
  const structural = new Set<string>(),
    // Whether a row or column's order was rewritten by this drop (null: the drop left the line).
    reordered = new Map<string, boolean | null>(),
    lineDrop: { place?: string; stays: Map<string, Point> } = { stays: new Map() },
    // The objects each line took in, by scope.
    lines = new Map<string, string[]>(),
    // Containers an object was moved out of: their other children close the gap it left.
    left = new Set<string>();
  // Positions are written in the containers that lay objects out, so soft groups drop out: a
  // moved soft group places each of its members instead, with a `stay` at its new position.
  const scene = layoutView(input.scene),
    // A frame the edit itself changes still lays out as it did until the file draws again.
    framed = new Map(before.graph.groups.map(g => [g.id, g.frame])),
    soft = new Set(
      after.graph.groups
        .filter(g => (framed.has(g.id) ? framed.get(g.id) : g.frame))
        .map(g => g.id),
    ),
    declared = (id: string) =>
      [...after.graph.groups, ...after.graph.nodes].find(o => o.id === id)?.parentId ?? 'root';
  const parentOf = (id: string) => {
    let p = declared(id);
    while (soft.has(p)) p = declared(p);
    return p;
  };
  const roots = new Set<string>(),
    carried = new Set<string>();
  for (const id of selectionRoots(after, input.selection)) {
    // A new marker already has its seam. New fields follow the listed cells.
    if (isCell(after, id)) {
      if (
        scene.byId.has(id) &&
        !same(before.layout.nodes[id], after.layout.nodes[id]) &&
        reorderCells(input, sid, id)
      )
        notes.push(`Reordered ${titleOf(findNode(after, id)!.parentId!)}`);
      continue;
    }
    if (!soft.has(id)) {
      roots.add(id);
      continue;
    }
    for (const o of scene.objects)
      for (let p = declared(o.id); p !== 'root'; p = declared(p))
        if (p === id) {
          roots.add(o.id);
          carried.add(o.id);
          break;
        }
  }
  for (const n of after.graph.nodes)
    if (!scene.byId.has(n.id) && !isCell(after, n.id)) roots.add(n.id);

  // Positions after the edit, relative to each parent's compiled content origin.
  const local = new Map<string, Rect>();
  for (const id of roots) {
    const r = after.layout.nodes[id],
      l = r && localRect(scene, sid(parentOf(id)), r);
    if (l) local.set(id, l);
  }
  const nearOf = () =>
    new Map(
      statements(source)
        .filter(s => s.command === 'near')
        .map(s => [s.args[0].value, s.args[1].value]),
    );

  // A pinned box goes where it is dropped, so all boxes dropped with it do too: a slot in another
  // row or column would split them (#1214). Swim lanes keep their order, pinned or not.
  const held = [...roots].some(
    id =>
      scene.byId.has(id) &&
      after.layout.nodes[id]?.pinned &&
      !(swim && sid(parentOf(id)) === 'root'),
  );

  const placed: string[] = [],
    was = positionLines(source);
  for (const id of roots) {
    // A timeline row, band or milestone is placed and sized by its dates; a rename or other edit
    // to it writes no position or size.
    if (onTimeline(after, id)) continue;
    const noted = notes.length;
    const sourceId = sid(id),
      compiled = scene.byId.get(id),
      now = local.get(id),
      was = before.layout.nodes[id],
      is = after.layout.nodes[id];
    if (!is) continue;
    const parentChanged = !compiled || compiled.parent !== sid(parentOf(id));
    if (compiled && parentChanged) left.add(compiled.parent);
    // Resizing can snap a frame's corner to the grid; that is not a request to move it.
    const moved =
      !lanes &&
      !!now &&
      !label.startsWith('Resize') &&
      (parentChanged ||
        Math.abs(now.x - compiled!.localX) > 0.5 ||
        Math.abs(now.y - compiled!.localY) > 0.5);
    const resized =
      !!compiled && (Math.abs(is.w - compiled.w) > 0.5 || Math.abs(is.h - compiled.h) > 0.5);

    if (
      lanes &&
      compiled &&
      was &&
      !label.startsWith('Resize') &&
      (Math.abs(is.x - was.x) > 0.5 || Math.abs(is.y - was.y) > 0.5)
    ) {
      if (!reorderLanes(input, compiled.parent)) keptLane = true;
      else notes.push('Reordered the lanes');
    }
    if (label === 'Clear manual markers' && compiled) {
      removeWhere(
        source,
        s => ['near', 'nudge', 'stay'].includes(s.command) && s.args[0]?.value === sourceId,
      );
      notes.push(`Released ${titleOf(id)}`);
      continue;
    }
    // A refused step drop must leave its pin or stay intact, even in a mixed selection.
    // Only a top-level lane places its steps. An ordinary container inside it does not.
    const step = swim && scene.byId.get(sid(parentOf(id)))?.parent === 'root',
      // The root order alone places a swim lane: a drop never writes or removes its position.
      lane = swim && sid(parentOf(id)) === 'root';
    if (moved && step && !parentChanged) {
      keptStep = true;
      continue;
    }
    // Alone in its line, a soft group's members are saved where they are dropped. Beside another
    // box they take room in the line, as the drag shows.
    const asDropped =
      carried.has(id) &&
      (step || [...local.keys()].every(o => carried.has(o) || parentOf(o) !== parentOf(id)));
    /** Save the drop as a place in the scope's line. False when it is a position. */
    const intoLine = () => {
      const scope = sid(parentOf(id)),
        recipe = recipeOf(source, scope),
        along = lane
          ? (laneAxis as 'x' | 'y')
          : held
            ? null
            : recipe === 'row'
              ? 'x'
              : recipe === 'column'
                ? 'y'
                : null,
        // The boxes dropped in this scope with this one, at their new places.
        dropped = new Map(
          [...local]
            .filter(([o]) => sid(parentOf(o)) === scope && !soft.has(o))
            .map(([o]) => [sid(o), after.layout.nodes[o]]),
        ),
        // One answer for the block: the first of its boxes writes the line for all of them.
        changed = !along
          ? null
          : reordered.has(scope)
            ? reordered.get(scope)!
            : reorderLine(source, scene, scope, dropped, along, lineDrop);
      reordered.set(scope, changed);
      if (changed === null && !lane) return false;
      // An unchanged place in the same line falls through, so a small move is still saved.
      if (!changed && !parentChanged) {
        // A swim lane has no other place to go: nothing is saved.
        if (lane) keptSwim = true;
        return lane;
      }
      // The line places the scope's children again, so their soft positions go.
      // A lane's have no effect, and stay in the file.
      if (!lane) {
        const members = new Set(scene.objects.filter(o => o.parent === scope).map(o => o.id));
        members.add(sourceId);
        removeWhere(
          source,
          s => ['near', 'nudge', 'stay'].includes(s.command) && members.has(s.args[0]?.value),
        );
        clearPosition(source, sourceId);
      }
      notes.push(
        changed
          ? (lineDrop.place ?? `reordered ${titleOf(scope)}`)
          : `moved ${titleOf(sourceId)} to ${titleOf(scope)}`,
      );
      structural.add(sourceId);
      lines.set(scope, [...dropped.keys()]);
      return true;
    };
    if (!lanes && !!was?.pinned !== !!is.pinned) {
      const at = now && moved ? now : compiled ? { x: compiled.localX, y: compiled.localY } : now;
      if (!at) continue;
      clearPosition(source, sourceId);
      const xy: Array<[string, ReturnType<typeof num>]> = [
        ['x', num(Math.max(0, at.x))],
        ['y', num(Math.max(0, at.y))],
      ];
      addRefinement(source, statement(is.pinned ? 'pin' : 'stay', [bare(sourceId)], xy));
      notes.push(is.pinned ? `Pinned ${titleOf(id)}` : `Released the pin on ${titleOf(id)}`);
    } else if (moved && now) {
      if (!lane) clearPosition(source, sourceId);
      // A lane's pin has no effect and does not hold it (X6).
      if (is.pinned && !lane) {
        addRefinement(
          source,
          statement(
            'pin',
            [bare(sourceId)],
            [
              ['x', num(Math.max(0, now.x))],
              ['y', num(Math.max(0, now.y))],
            ],
          ),
        );
        notes.push(`Moved the pin on ${titleOf(id)}`);
      } else if (step && !carried.has(id)) {
        // The step's `in=` is already written; inside a lane its rank comes from its connections.
        notes.push(`Moved ${titleOf(id)} to ${titleOf(parentOf(id) ?? 'root')}`);
        structural.add(sourceId);
      } else if (!asDropped && intoLine()) {
        // Saved as the scope's order.
      } else if (carried.has(id)) {
        addRefinement(
          source,
          statement(
            'stay',
            [bare(sourceId)],
            [
              ['x', num(now.x)],
              ['y', num(now.y)],
            ],
          ),
        );
        notes.push(`Placed ${titleOf(id)}`);
      } else {
        const near = nearOf();
        const createsCycle = (ref: string) => {
          for (let x: string | undefined = ref, n = 0; x && n < 500; x = near.get(x), n++)
            if (x === sourceId) return true;
          return false;
        };
        const siblings = [...after.graph.groups, ...after.graph.nodes]
          .filter(o => o.id !== id && !soft.has(o.id) && parentOf(o.id) === parentOf(id))
          .flatMap(o => {
            const c = scene.byId.get(o.id),
              r = local.get(o.id) ?? (c ? { x: c.localX, y: c.localY, w: c.w, h: c.h } : null);
            return r && !createsCycle(sid(o.id))
              ? [{ id: sid(o.id), r, moved: local.has(o.id) }]
              : [];
          });
        // Prefer siblings that stayed put as references.
        const reads = readsAlong(source, parentOf),
          pick =
            nearestSibling(
              now,
              siblings.filter(s => !s.moved),
              reads(id),
            ) ?? nearestSibling(now, siblings, reads(id));
        if (pick) {
          addRefinement(
            source,
            statement(
              'near',
              [bare(sourceId), bare(pick.ref)],
              [
                ['side', bare(pick.side)],
                ['gap', num(pick.gap)],
                ...(pick.offset ? [['offset', num(pick.offset)] as [string, Word]] : []),
              ],
            ),
          );
          drops.push({ id: sourceId, x: is.x, y: is.y, local: { x: now.x, y: now.y } });
          notes.push(
            `Placed ${titleOf(id)} ${pick.side === 'above' || pick.side === 'below' ? pick.side : pick.side + ' of'} ${titleOf(pick.ref)}`,
          );
        } else if (compiled && !parentChanged) {
          addRefinement(
            source,
            statement(
              'nudge',
              [bare(sourceId)],
              [
                ['dx', num(now.x - compiled.baseX)],
                ['dy', num(now.y - compiled.baseY)],
              ],
            ),
          );
          notes.push(`Nudged ${titleOf(id)}`);
        } else {
          addRefinement(
            source,
            statement(
              'stay',
              [bare(sourceId)],
              [
                ['x', num(Math.max(0, now.x))],
                ['y', num(Math.max(0, now.y))],
              ],
            ),
          );
          notes.push(`Placed ${titleOf(id)}`);
        }
      }
    }

    if (resized && compiled && !(lanes && compiled.type === 'group')) {
      const width = num(Math.min(1200, Math.max(40, is.w))),
        auto = statements(source).find(
          s =>
            s.command === 'size' &&
            s.args[0]?.value === sourceId &&
            getAttr(s, 'height')?.value === 'auto',
        );
      if (compiled.type === 'node' && auto && Math.abs(is.h - compiled.h) <= 0.5) {
        // A width-only resize keeps `height=auto` and its `min-height` floor.
        setAttr(auto, 'width', width);
      } else if (compiled.type === 'node') {
        removeWhere(source, s => s.command === 'size' && s.args[0]?.value === sourceId);
        addRefinement(
          source,
          statement(
            'size',
            [bare(sourceId)],
            [
              ['width', width],
              ['height', num(Math.min(1200, Math.max(24, is.h)))],
            ],
          ),
        );
      } else {
        let s = layoutStatement(source, sourceId);
        if (!s) {
          s = statement('layout', [bare(sourceId), bare('column')], [['gap', bare(24)]]);
          if (statements(source).some(x => x.command === 'layout'))
            insertAfter(source, s, x => x.command === 'layout');
          else addRefinement(source, s);
        }
        setAttr(s, 'min-width', num(Math.min(10_000, is.w)));
        setAttr(s, 'min-height', num(Math.min(10_000, is.h)));
      }
      notes.push(`Resized ${titleOf(id)} to ${Math.round(is.w)}×${Math.round(is.h)}`);
    }
    if (notes.length > noted && !structural.has(sourceId)) placed.push(sourceId);
  }
  // A block clears all of its old positions before any of its new positions are written.
  for (const [id, r] of lineDrop.stays)
    addRefinement(
      source,
      statement(
        'stay',
        [bare(id)],
        [
          ['x', num(r.x)],
          ['y', num(r.y)],
        ],
      ),
    );
  notes.splice(0, notes.length, ...new Set(notes));
  if (keptStep && !notes.length)
    throw new UnsupportedEdit(
      'Lanes place each step by its connections. Drop it in another lane to move it there.',
    );
  if (keptSwim && !notes.length)
    throw new KeptPlace('A lane keeps its place. Drag it past a neighbor to reorder.');
  if (keptLane && !notes.length)
    throw new UnsupportedEdit(
      'A participant stays in its lane. Drag it past a neighbor to reorder.',
    );
  // A resize lets the layout move the neighbours: anchors at their old places would only give way.
  const anchored =
    lanes || label.startsWith('Resize') ? [] : anchorSurroundings(source, scene, placed, left);
  if (anchored.length) notes.push(`anchored ${anchored.length} nearby`);
  tagDirection(source, scene, was);
  return [...lines.values()];
}

/** The soft position lines of a file, as text: what `tagDirection` compares with. */
export const positionLines = (source: SourceDoc) =>
  new Set(statements(source).filter(isSoftPosition).map(printStatement));

const isSoftPosition = (s: Statement) => ['near', 'nudge', 'stay'].includes(s.command);

/**
 * Write `when=` on each soft position line that is not in `was`: the direction its scope reads in
 * now. The line then lets go when that direction changes, and holds again when it changes back.
 * Where the root's `fit=` picks the direction, the drawing may turn by itself, so no `when=` goes in.
 */
export function tagDirection(source: SourceDoc, scene: Scene, was: Set<string>) {
  const parent = new Map(
    statements(source).flatMap(s =>
      isDeclaration(s) ? [[s.args[0].value, getAttr(s, 'in')?.value ?? 'root'] as const] : [],
    ),
  );
  // The compiled model holds the direction `fit=` picked, so the file says whether it is free.
  const root = layoutStatement(source, 'root'),
    fitPicks = !root || !getAttr(root, 'direction');
  const soft = new Set(scene.model.objects.filter(o => o.frame).map(o => o.id));
  for (const s of statements(source)) {
    if (!isSoftPosition(s) || was.has(printStatement(s))) continue;
    let scope = parent.get(s.args[0].value) ?? 'root';
    // A soft group places nothing: the layout around it does.
    while (soft.has(scope)) scope = parent.get(scope) ?? 'root';
    const layout = governingLayout(scene.model, scope) ?? layoutFor(scene.model, scope),
      axis = layout.fit && fitPicks ? undefined : scopeAxis(scene.model, scope);
    setAttr(s, 'when', axis && bare(axis));
  }
}

/**
 * Write soft `stay` anchors at their current positions for objects around an accepted refinement:
 * every top-level object, and the siblings of each edited object and of its containers. Later
 * additions then move nearby objects instead of rearranging distant ones. Objects that already
 * have a position refinement keep it. Returns the anchored ids.
 */
export function anchorSurroundings(
  source: SourceDoc,
  drawn: Scene,
  edited: string[],
  /** Containers an edited object left; an anchor on their children would hold its gap open. */
  left = new Set<string>(),
): string[] {
  if (!edited.length) return [];
  const scene = layoutView(drawn);
  // A saved position the layout ignores holds nothing, so the box gets a new one.
  const ignored = ignoredPositions(drawn),
    dropped = (s: Statement) => ignored(s.command, s.args[0]?.value, !!getAttr(s, 'when'));
  const hinted = new Set(
    statements(source)
      .filter(s => POSITION_HINTS.includes(s.command as never) && !dropped(s))
      .map(s => s.args[0]?.value),
  );
  const scopes = new Set(['root']);
  for (const id of edited)
    for (let o = scene.byId.get(id); o; o = scene.byId.get(o.parent)) scopes.add(o.parent);
  const editedSet = new Set(edited),
    exists = new Set(statements(source).flatMap(s => (isDeclaration(s) ? [s.args[0].value] : [])));
  const anchored: string[] = [];
  for (const o of scene.objects) {
    if (!scopes.has(o.parent) || editedSet.has(o.id) || hinted.has(o.id) || !exists.has(o.id))
      continue;
    if (o.parent !== 'root' && left.has(o.parent)) continue;
    removeWhere(source, s => s.args[0]?.value === o.id && dropped(s));
    addRefinement(
      source,
      statement(
        'stay',
        [bare(o.id)],
        [
          ['x', num(Math.max(0, o.localX))],
          ['y', num(Math.max(0, o.localY))],
        ],
      ),
    );
    anchored.push(o.id);
  }
  return anchored;
}

const isDeclaration = (s: Statement) => s.command === 'node' || s.command === 'group';

/**
 * Let the automatic recipe rearrange a group again: remove soft refinements for everything inside
 * it (pins and sizes stay), and anchor what is around it so the rest of the drawing holds.
 */
export function reflowGroup(source: SourceDoc, scene: Scene, groupId: string) {
  const was = positionLines(source);
  const inside = new Set(
    scene.objects
      .filter(o => {
        for (let p = scene.byId.get(o.parent); p; p = scene.byId.get(p.parent))
          if (p.id === groupId) return true;
        return false;
      })
      .map(o => o.id),
  );
  removeWhere(source, s => {
    if (['near', 'nudge', 'stay'].includes(s.command)) return inside.has(s.args[0]?.value);
    if (s.command === 'align')
      return getAttr(s, 'strength')?.value !== 'required' && inside.has(s.args[1]?.value);
    if (s.command === 'order') return inside.has(s.args[1]?.value);
    return false;
  });
  anchorSurroundings(source, scene, [groupId]);
  tagDirection(source, scene, was);
  return inside.size;
}

/**
 * Objects that moved between two compiled versions although no changed statement mentions them
 * (or a container of theirs). Only the outermost moved object of a subtree is listed.
 */
export function movedOutsideEdit(
  previous: Scene,
  next: Scene,
  previousSource: SourceDoc,
  nextSource: SourceDoc,
): string[] {
  const print = (doc: SourceDoc) =>
    new Set(statements(doc).map(s => JSON.stringify([s.command, s.args, s.attrs])));
  const a = print(previousSource),
    b = print(nextSource),
    mentioned = new Set<string>();
  for (const line of [...a].filter(x => !b.has(x)).concat([...b].filter(x => !a.has(x)))) {
    const [, args, attrs] = JSON.parse(line) as [
      string,
      Array<{ value: string }>,
      Array<[string, { value: string }]>,
    ];
    for (const w of [...args, ...attrs.map(([, v]) => v)]) mentioned.add(w.value);
  }
  // Every object whose world position changed, mentioned or not.
  const moved = new Set<string>();
  for (const o of next.objects) {
    const p = previous.byId.get(o.id);
    if (p && (Math.abs(p.x - o.x) > 1 || Math.abs(p.y - o.y) > 1)) moved.add(o.id);
  }
  // Report unmentioned objects that moved on their own, not because a container carried them.
  return [...moved].filter(id => !mentioned.has(id) && !moved.has(next.byId.get(id)!.parent));
}

/**
 * Words for the toast of an edit whose placement notes would say little: a copy, a reconnect or a
 * moved message. The notes name objects by their labels, as the diagram shows them.
 */
function describeEdit({ before, after, label }: EditInput, notes: string[]) {
  const title = (id: string) =>
    [...after.graph.nodes, ...after.graph.groups].find(o => o.id === id)?.title || id;
  if (label === 'Duplicate selection') {
    notes.splice(0, notes.length, 'Duplicated selection');
  } else if (label === 'Paste objects') {
    const old = new Set([...before.graph.nodes, ...before.graph.groups].map(o => o.id)),
      made = [...after.graph.nodes, ...after.graph.groups].filter(o => !old.has(o.id));
    if (made.length)
      notes.splice(
        0,
        notes.length,
        made.length > 3
          ? `Added ${made.length} copies`
          : `Added ${made.map(o => o.title || o.id).join(', ')}`,
      );
  } else if (label === 'Reconnect') {
    const e = after.graph.edges.find(x => {
      const b = before.graph.edges.find(y => y.id === x.id);
      return b && (b.from !== x.from || b.to !== x.to);
    });
    if (e) notes.splice(0, notes.length, `Reconnected ${title(e.from)} → ${title(e.to)}`);
  } else if (label.startsWith('Move message')) {
    const edges = after.graph.edges,
      was = before.graph.edges.map(e => e.id),
      // The message that, taken out of both orders, leaves them the same.
      at = edges.findIndex(x => {
        const a = edges.filter(e => e !== x).map(e => e.id),
          b = was.filter(id => id !== x.id);
        return a.length === b.length && a.every((id, i) => id === b[i]);
      });
    if (at >= 0) {
      const e = edges[at],
        prev = edges[at - 1],
        name = (x: typeof e) => `“${x.label || x.id}”`;
      notes.splice(
        0,
        notes.length,
        `Moved ${name(e)} ${prev ? `after ${name(prev)}` : 'to the top'}`,
      );
    }
  }
}
