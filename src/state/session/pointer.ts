/**
 * Pointer gestures on the canvas: select, move, resize, draw, connect, bend, pan and zoom.
 * A drag edits the document directly and is committed as one undo step when it ends;
 * cancelling restores the snapshot taken when it began.
 */
import { batch } from 'solid-js';
import { produce } from 'solid-js/store';
import { wheelZoomFactor } from '../../model/camera';
import { normalize } from '../../model/document';
import * as edits from '../../model/edits';
import {
  center,
  clamp,
  clone,
  contains,
  overlaps,
  rectFromPoints,
  rounded,
} from '../../model/geometry';
import {
  descendants,
  findEdge,
  findObject,
  frameRect,
  isCell,
  isGroup,
  makeGeometry,
  objectRect,
  onTimeline,
  selectionRoots,
} from '../../model/graph';
import type { NodeLayout, Point, Rect, Side } from '../../model/types';
import {
  isDrawTool,
  MAX_ZOOM,
  MIN_ZOOM,
  type DragFeedback,
  type DrawTool,
  type Guide,
} from './editor';
import { noteAnchor, noteSide } from '../../model/note';
import { MIN_FRAME_WIDTH } from '../../model/frame';
import { layoutShape } from '../../dsl/layout-edits';
import { parseTextId } from './canvas-text';
import { rootOf } from '../dom-root';
import { toast } from '../toast';
import type { EditorPart } from './editor';
import type { DocumentPart } from './document';
import type { FileSessionInfo, FileSessionPart } from './file-session';
import type { ScenePart } from './scene';
import type { SculptPart } from './sculpt';
import type { ActionsPart } from './actions';
import type { LayoutPart } from './layout';

type DragKind =
  | 'pan'
  | 'zoom'
  | 'resize'
  | 'draw'
  | 'waypoint'
  | 'edge-label'
  | 'connect'
  | 'reconnect'
  | 'objects'
  | 'edge-click'
  | 'text'
  | 'marquee';

interface Gesture {
  kind: DragKind;
  start: Point;
  current: Point;
  startClient: Point;
  camera: { x: number; y: number; k: number };
  before: string;
  moved: boolean;
  pointerId: number;
  id?: string;
  /** For a reconnect: the end of the connection being moved. */
  end?: 'from' | 'to';
  /** Click on an object while panning selects it. */
  clickId?: string;
  handle?: edits.ResizeHandle;
  /** A port press: released without moving, it adds a connected shape on this side. */
  addSide?: Side;
  rect?: NodeLayout;
  /** A dragged note's box when the drag began. */
  noteRect?: Rect;
  shape?: DrawTool;
  index?: number;
  point?: Point;
  offset?: { labelDx?: number; labelDy?: number };
  roots?: string[];
  moving?: Set<string>;
  positions?: Record<string, NodeLayout>;
  frames?: Map<string, Rect>;
  refRect?: Rect;
  keepParent?: boolean;
  dropId?: string | null;
  /** The last slot a line drop showed, so the siblings' slide is not set again while it stands. */
  lastDrop?: { key: string; shift?: DragFeedback['shift'] };
  shapes?: Map<string, ReturnType<typeof layoutShape>>;
  doubleCandidate?: boolean;
  /** An edge click that started on the connection's label. */
  onLabel?: boolean;
  /** An edge click on a sequence event in a file: dragging it up or down reorders it. */
  reorder?: {
    file: FileSessionInfo | null;
    page: string | null;
    gap?: { before?: string; after?: string };
  };
  previousSelection?: ReadonlySet<string>;
  guides?: Guide[];
}

// --- Pointer down ----------------------------------------------------------------------------

const targetData = (t: Element, selector: string) =>
  (t.closest(selector) as SVGElement | null)?.dataset;

export function createPointer(
  s: EditorPart &
    DocumentPart &
    FileSessionPart &
    ScenePart &
    SculptPart &
    ActionsPart &
    LayoutPart,
) {
  let gesture: Gesture | null = null;
  /** A drag of the frame's right edge (see `beginFrameResize`). */
  let frameDrag: {
    /** The pointer's distance from the edge when it took hold. */
    grip: number;
    /** The frame's width when it took hold: a release there changes nothing. */
    start: number;
    /** The saved width the drag started from. */
    from: number | undefined;
    base: ReturnType<typeof s.sourceBase>;
  } | null = null;
  let lastClick: { id: string; index?: number; time: number; x: number; y: number } | null = null;
  let suppressDoubleClickUntil = 0;

  const isDragging = () => !!gesture || !!frameDrag;

  function begin(kind: DragKind, e: PointerEvent, canvas: Element, extra: Partial<Gesture> = {}) {
    const p = s.screenToWorld(e.clientX, e.clientY);
    gesture = {
      kind,
      start: p,
      current: p,
      startClient: { x: e.clientX, y: e.clientY },
      camera: { ...s.doc.camera },
      before: s.snapshot(),
      moved: false,
      pointerId: e.pointerId,
      ...extra,
    };
    s.setDrag({ kind });
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Capture is best effort.
    }
  }

  /** `keepQuick` leaves quick routes up for a file edit, which ends them once it is redrawn. */
  function end(keepQuick = false) {
    gesture = null;
    batch(() => {
      s.setDrag(null);
      if (!keepQuick) s.setQuickRouting(false);
    });
  }

  /** Restore the document from before the gesture. */
  function cancelGesture() {
    s.cancelStroke();
    cancelFrameResize();
    if (!gesture) return;
    const before = gesture.before;
    if (gesture.kind === 'reconnect') s.setConnectFrom(null);
    end();
    s.restoreDocument(normalize(JSON.parse(before)), { keepCamera: false });
  }

  // A keyboard edit during a drag first commits the drag as its own undo step.
  s.onBeforeEdit(() => {
    if (gesture && ['objects', 'resize', 'waypoint', 'edge-label'].includes(gesture.kind))
      onPointerUp(null);
  });

  // --- Touch zoom ------------------------------------------------------------------------------

  const touches = new Map<number, Point>();
  let pinch: {
    distance: number;
    world: Point;
    camera: { x: number; y: number; k: number };
  } | null = null;

  function beginTouch(e: PointerEvent, canvas: Element) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size < 2) return false;
    if (gesture) cancelGesture();
    const [a, b] = [...touches.values()],
      mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    pinch = {
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      world: s.screenToWorld(mid.x, mid.y),
      camera: { ...s.doc.camera },
    };
    for (const id of touches.keys())
      try {
        canvas.setPointerCapture(id);
      } catch {
        // Best effort.
      }
    return true;
  }

  function moveTouch(e: PointerEvent, canvas: Element) {
    if (!touches.has(e.pointerId)) return false;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch || touches.size < 2) return false;
    const [a, b] = [...touches.values()],
      r = canvas.getBoundingClientRect(),
      mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top },
      k = clamp(
        (pinch.camera.k * Math.hypot(b.x - a.x, b.y - a.y)) / pinch.distance,
        MIN_ZOOM,
        MAX_ZOOM,
      );
    s.setCamera({ x: mid.x - pinch.world.x * k, y: mid.y - pinch.world.y * k, k });
    return true;
  }

  function endTouch(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (!pinch) return false;
    if (touches.size < 2) {
      pinch = null;
      end();
      s.persist();
    }
    return true;
  }

  function resetModifiers() {
    touches.clear();
    pinch = null;
    if (gesture) cancelGesture();
  }

  // --- Wheel -----------------------------------------------------------------------------------

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    if (s.stroking()) return;
    s.finishInlineEdit(true);
    if (gesture || pinch) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? s.stageSize().height : 1;
    // Shift + wheel pans; the wheel and a pinch zoom around the pointer.
    if (e.shiftKey) {
      const c = s.doc.camera,
        // Browsers turn Shift + a vertical wheel into a horizontal delta.
        dx = e.deltaX || 0,
        dy = e.deltaX ? 0 : e.deltaY;
      s.setCamera({ ...c, x: c.x - dx * unit, y: c.y - dy * unit });
      return;
    }
    const canvas = e.currentTarget as Element,
      r = canvas.getBoundingClientRect(),
      c = s.doc.camera,
      x = e.clientX - r.left,
      y = e.clientY - r.top,
      k = clamp(c.k * wheelZoomFactor(e, unit), MIN_ZOOM, MAX_ZOOM);
    s.setCamera({ x: x - ((x - c.x) / c.k) * k, y: y - ((y - c.y) / c.k) * k, k });
  }

  function onPointerDown(e: PointerEvent) {
    s.forgetCanvasRect();
    const canvas = e.currentTarget as Element,
      t = e.target as Element;
    if (e.pointerType === 'touch' && beginTouch(e, canvas)) return e.preventDefault();
    if (s.timelineOpen() && e.button === 0 && !e.ctrlKey && !e.metaKey && !s.spaceHeld()) {
      // While previewing a timeline the canvas only pans.
      e.preventDefault();
      begin('pan', e, canvas);
      return;
    }
    if (!s.spaceHeld() && s.brushPointerDown(e, canvas)) return;
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      begin('zoom', e, canvas, { start: s.screenToWorld(e.clientX, e.clientY) });
      return;
    }
    if (e.button > 1) return;
    if (s.inlineEditId()) {
      s.finishInlineEdit(true);
      return;
    }
    // A press on the canvas saves the open code editor, as it saves a title.
    if (s.codeEditId()) {
      s.commitCodeEdit();
      return;
    }
    s.options.onInteract?.();
    const pos = s.screenToWorld(e.clientX, e.clientY);
    s.setPointer(pos);
    const object = targetData(t, '[data-kind]'),
      objectId = object?.id,
      kind = object?.kind,
      port = targetData(t, '[data-port]'),
      link = targetData(t, '[data-open-link]'),
      collapse = targetData(t, '[data-collapse]'),
      resize = targetData(t, '[data-resize]'),
      waypoint = targetData(t, '[data-waypoint]'),
      reconnect = targetData(t, '[data-reconnect]'),
      edgeLabel = t.closest('[data-edge-label]'),
      text = targetData(t, '[data-text]')?.text,
      special = collapse || resize || waypoint || reconnect;
    // Leaving the title field commits it before the canvas handles the click.
    if (
      rootOf(t).activeElement instanceof HTMLInputElement &&
      rootOf(t).activeElement!.classList.contains('title-input')
    ) {
      (rootOf(t).activeElement as HTMLInputElement).blur();
      s.focusCanvas();
    }
    if (e.button === 1 || s.spaceHeld()) {
      e.preventDefault();
      begin('pan', e, canvas);
      return;
    }
    if (link) {
      e.preventDefault();
      if (s.options.onLink?.({ href: link.openLink!, itemId: objectId })) return;
      if (s.options.openLink) s.options.openLink(link.openLink!);
      else if (/^[a-z][a-z0-9+.-]*:/i.test(link.openLink!))
        window.open(link.openLink!, '_blank', 'noopener');
      return;
    }
    if (s.tool() === 'pan' && !e.shiftKey && !special) {
      e.preventDefault();
      begin('pan', e, canvas, { clickId: objectId });
      return;
    }
    if (s.layoutPreview()) s.acceptPreview();
    if (text && !isDrawTool(s.tool()) && s.tool() !== 'connect') {
      e.preventDefault();
      s.selectText(text);
      const note = parseTextId(text)?.kind === 'note';
      begin('text', e, canvas, {
        id: text,
        noteRect: note ? s.viewerFrame().notes[Number(parseTextId(text)!.key)]?.rect : undefined,
        doubleCandidate:
          lastClick?.id === text &&
          performance.now() - lastClick.time < 380 &&
          Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 7,
      });
      return;
    }
    if (collapse) {
      e.preventDefault();
      s.toggleCollapse(objectId);
      return;
    }
    if (resize && objectId) {
      e.preventDefault();
      begin('resize', e, canvas, {
        id: objectId,
        handle: (resize.resize as edits.ResizeHandle) || 'se',
        rect: clone(s.doc.layout.nodes[objectId]),
      });
      s.setDrag({ kind: 'resize', resizingContainer: isGroup(s.doc, objectId) });
      return;
    }
    if (reconnect && objectId && canReconnect(objectId)) {
      e.preventDefault();
      const edge = findEdge(s.doc, objectId)!,
        end = reconnect.reconnect as 'from' | 'to';
      // The connect gesture's dashed preview runs from the end that stays.
      s.setConnectFrom({ id: end === 'from' ? edge.to : edge.from, side: 'auto' });
      begin('reconnect', e, canvas, { id: objectId, end });
      return;
    }
    const current = s.tool();
    if (isDrawTool(current)) {
      e.preventDefault();
      begin('draw', e, canvas, { shape: current });
      return;
    }
    // A diagram file cannot store bends or label offsets, so those gestures never start there.
    if (waypoint && objectId && !s.editsGoToFile()) {
      e.preventDefault();
      const index = Number(waypoint.waypoint);
      begin('waypoint', e, canvas, {
        id: objectId,
        index,
        point: clone(s.doc.layout.edges[objectId].waypoints![index]),
        doubleCandidate:
          lastClick?.id === objectId &&
          lastClick.index === index &&
          performance.now() - lastClick.time < 350,
      });
      return;
    }
    if (edgeLabel && e.altKey && objectId && !s.editsGoToFile()) {
      e.preventDefault();
      begin('edge-label', e, canvas, {
        id: objectId,
        offset: clone(s.doc.layout.edges[objectId] || {}),
      });
      return;
    }
    const sideFromPort = () => (e.altKey ? ((port?.port as Side) ?? 'auto') : 'auto');
    if (kind === 'node' && objectId && (current === 'connect' || s.connectFrom())) {
      e.preventDefault();
      if (s.connectFrom()) return s.completeConnection(objectId, sideFromPort());
      batch(() => {
        s.setConnectFrom({ id: objectId, side: sideFromPort() });
        s.setSelection([objectId]);
      });
      begin('connect', e, canvas);
      return;
    }
    if (port && objectId) {
      e.preventDefault();
      batch(() => {
        s.setConnectFrom({ id: objectId, side: e.altKey ? (port.port as Side) : 'auto' });
        s.setSelection([objectId]);
      });
      begin('connect', e, canvas, { addSide: port.port as Side });
      return;
    }
    if ((kind === 'node' || kind === 'group') && objectId) {
      e.preventDefault();
      const doubleCandidate =
        !e.shiftKey &&
        lastClick?.id === objectId &&
        performance.now() - lastClick.time < 380 &&
        Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 7;
      if (e.shiftKey) s.selectItems([objectId], { add: true, toggle: true });
      else if (!s.isSelected(objectId)) s.setSelection([objectId]);
      if (!s.isSelected(objectId)) return;
      // A timeline places rows by their dates, so a row selects but never drags.
      if (onTimeline(s.doc, objectId)) {
        s.focusCanvas();
        return;
      }
      startObjectDrag(e, canvas, objectId, doubleCandidate);
      return;
    }
    if (kind === 'edge' && objectId) {
      e.preventDefault();
      begin('edge-click', e, canvas, {
        id: objectId,
        doubleCandidate: lastClick?.id === objectId && performance.now() - lastClick.time < 350,
        onLabel: !!edgeLabel,
        reorder:
          !e.shiftKey && s.editsGoToFile() && s.doc.layout.edges[objectId]?.row !== undefined
            ? { file: s.shownFile(), page: s.eventPage() }
            : undefined,
      });
      s.selectItems([objectId], { add: e.shiftKey, toggle: e.shiftKey });
      // The canvas takes the keys, as after a click on a shape, so Tab and Alt arrows act on it.
      s.focusCanvas();
      return;
    }
    e.preventDefault();
    if (current === 'connect') {
      const from = s.connectFrom();
      if (from) s.quickExtend({ from: from.id, at: pos });
      else s.setConnectFrom(null);
      return;
    }
    if (!e.shiftKey) {
      begin('pan', e, canvas);
      return;
    }
    begin('marquee', e, canvas, { previousSelection: new Set(s.selection()) });
    s.focusCanvas();
  }

  function startObjectDrag(e: PointerEvent, canvas: Element, id: string, doubleCandidate: boolean) {
    // Timeline rows and bands in a mixed selection stay put; their timeline group carries them.
    const roots = selectionRoots(s.doc, s.selection()).filter(r => !onTimeline(s.doc, r)),
      moving = new Set(roots);
    for (const root of roots)
      if (isGroup(s.doc, root)) descendants(s.doc, root).forEach(n => moving.add(n));
    const positions = Object.fromEntries([...moving].map(m => [m, clone(s.doc.layout.nodes[m])]));
    const lookup = makeGeometry(s.doc);
    // Container frames are captured once so drop targets do not shift during the drag.
    const frames = new Map(
      s.doc.graph.groups.map(g => [g.id, clone(frameRect(s.doc, lookup, g.id))]),
    );
    begin('objects', e, canvas, {
      id,
      roots,
      moving,
      positions,
      frames,
      refRect: clone(objectRect(s.doc, lookup, id)),
      // A dragged cell stays in its group, and a participant in its band: the drop reorders them.
      keepParent: e.altKey || !!s.doc.layout.sequence || roots.some(r => isCell(s.doc, r)),
      doubleCandidate,
    });
  }

  // --- Pointer move ----------------------------------------------------------------------------

  function onPointerMove(e: PointerEvent) {
    const canvas = e.currentTarget as Element;
    if (e.pointerType === 'touch' && moveTouch(e, canvas)) return e.preventDefault();
    if (!gesture && s.brushPointerMove(e)) return;
    const pos = s.screenToWorld(e.clientX, e.clientY);
    s.setPointer(pos);
    const g = gesture;
    if (!g) return;
    g.current = pos;
    const dx = pos.x - g.start.x,
      dy = pos.y - g.start.y;
    if (!g.moved && Math.hypot(e.clientX - g.startClient.x, e.clientY - g.startClient.y) > 3) {
      g.moved = true;
      // Quick routes only once something really moves: a click alone must not redraw every line.
      if (g.kind === 'objects' || g.kind === 'resize') s.setQuickRouting(true);
    }

    if (g.kind === 'zoom') {
      const k = clamp(
          g.camera.k * Math.exp((g.startClient.y - e.clientY) * 0.008),
          MIN_ZOOM,
          MAX_ZOOM,
        ),
        r = canvas.getBoundingClientRect();
      s.setCamera({
        x: g.startClient.x - r.left - g.start.x * k,
        y: g.startClient.y - r.top - g.start.y * k,
        k,
      });
      return;
    }
    if (g.kind === 'pan') {
      s.setCamera({
        ...g.camera,
        x: g.camera.x + e.clientX - g.startClient.x,
        y: g.camera.y + e.clientY - g.startClient.y,
      });
      return;
    }
    // A connect and a reconnect ring the shape under the pointer the same way.
    if (g.kind === 'connect' || g.kind === 'reconnect') {
      if (!g.moved) return;
      const over = nodeAt(e)?.dataset.id;
      if (s.drag()?.dropTargetId !== over) s.setDrag({ kind: g.kind, dropTargetId: over });
      return;
    }
    if (g.kind === 'draw') {
      s.setDrag({ kind: 'draw', draw: rectFromPoints(g.start, g.current) });
      return;
    }
    if (g.kind === 'marquee') {
      const r = rectFromPoints(g.start, g.current),
        next = new Set(g.previousSelection);
      if (g.moved) {
        const vg = s.visibleScene();
        for (const n of vg.nodes) if (overlaps(s.geometry(n.id), r)) next.add(n.id);
        for (const group of vg.groups)
          if (contains(r, frameRect(s.doc, s.geometry, group.id))) {
            next.add(group.id);
            descendants(s.doc, group.id).forEach(id => next.delete(id));
          }
      }
      batch(() => {
        s.setSelection(next);
        s.setDrag({ kind: 'marquee', marquee: r });
      });
      return;
    }
    if (!g.moved) return;
    if (g.kind === 'objects') moveObjects(g, dx, dy, e);
    else if (g.kind === 'resize') {
      const next = edits.resizedRect(s.doc, g.id!, g.rect!, dx, dy, g.handle!, e.shiftKey);
      s.setDoc('layout', 'nodes', g.id!, next);
      if (isGroup(s.doc, g.id!)) s.setDoc('layout', 'containers', g.id!, 'manualSize', true);
    } else if (g.kind === 'waypoint') {
      s.setDoc('layout', 'edges', g.id!, 'waypoints', g.index!, {
        x: rounded(g.point!.x + dx),
        y: rounded(g.point!.y + dy),
      });
    } else if (g.kind === 'edge-click') {
      if (g.reorder) {
        const drop = eventDrop(g);
        g.reorder.gap = drop?.gap;
        s.setDrag({ kind: 'edge-click', insertion: drop?.mark, refused: drop?.refused });
      }
    } else if (g.kind === 'text') {
      if (g.noteRect) moveNote(g, dx, dy);
    } else if (g.kind === 'edge-label') {
      s.setDoc('layout', 'edges', g.id!, cfg => ({
        ...cfg,
        labelDx: rounded((g.offset!.labelDx || 0) + dx),
        labelDy: rounded((g.offset!.labelDy || 0) + dy),
      }));
    }
  }

  /** Move the dragged objects, snapping the dragged one's center to other shapes' centers. */
  function moveObjects(g: Gesture, dx: number, dy: number, e: PointerEvent) {
    let xDelta = dx,
      yDelta = dy;
    const guides: Guide[] = [];
    if (s.doc.settings.snap && !e.ctrlKey && !e.metaKey) {
      const r = g.refRect!,
        c = center({ ...r, x: r.x + dx, y: r.y + dy }),
        tolerance = 5 / s.doc.camera.k;
      for (const n of s.visibleScene().nodes) {
        if (g.moving!.has(n.id)) continue;
        const p = s.geometry(n.id),
          o = center(p);
        if (Math.abs(c.x - o.x) < tolerance && !guides.some(q => q.axis === 'x')) {
          xDelta += o.x - c.x;
          guides.push({
            axis: 'x',
            value: o.x,
            from: Math.min(p.y, r.y + dy) - 30,
            to: Math.max(p.y + p.h, r.y + dy + r.h) + 30,
          });
        }
        if (Math.abs(c.y - o.y) < tolerance && !guides.some(q => q.axis === 'y')) {
          yDelta += o.y - c.y;
          guides.push({
            axis: 'y',
            value: o.y,
            from: Math.min(p.x, r.x + dx) - 30,
            to: Math.max(p.x + p.w, r.x + dx + r.w) + 30,
          });
        }
      }
    }
    const frames = g.frames!;
    for (const id of g.moving!)
      if (isGroup(s.doc, id)) {
        const start = g.positions![id];
        frames.set(id, { ...frames.get(id)!, x: start.x + xDelta, y: start.y + yDelta });
      }
    g.keepParent = e.altKey;
    s.setDoc(
      produce(d => {
        for (const [id, p] of Object.entries(g.positions!))
          d.layout.nodes[id] = { ...p, x: rounded(p.x + xDelta), y: rounded(p.y + yDelta) };
      }),
    );
    g.dropId =
      g.roots!.length === 1
        ? edits.dropTarget(s.doc, g.id!, s.doc.layout.nodes[g.id!], frames)?.id
        : null;
    const drop = lineDrop(g),
      // The slide only changes with the slot, so the siblings do not redraw on every move.
      same = drop && g.lastDrop?.key === drop.key;
    g.lastDrop = same ? g.lastDrop : drop;
    s.setDrag({
      kind: 'objects',
      guides,
      dropTargetId: g.keepParent ? null : g.dropId,
      insertion: drop?.mark,
      slot: drop?.slot,
      shift: g.lastDrop?.shift,
      lifted: g.roots,
      refused: refusal(g),
    });
  }

  /**
   * Where the dragged boxes would land when the scope under them keeps its children in one line
   * (a `row`, a `column`, or the lanes of a swim-lane diagram): the slot they take, the mark in it,
   * and how far each sibling slides to open that slot. A block of boxes lands as one, at the slot of
   * its bounding box, as `reorderLine` saves it. The slot is the one `lineInsertion` returns.
   */
  /** A scope's layout line, read once per drag: the source does not change under the pointer. */
  function shapeOf(g: Gesture, scope: string) {
    g.shapes ??= new Map();
    if (!g.shapes.has(scope)) g.shapes.set(scope, layoutShape(s.editSource(), scope));
    return g.shapes.get(scope)!;
  }

  /** Why a drop here would be refused, as the file would refuse it: a step dragged inside its lane. */
  function refusal(g: Gesture): string | undefined {
    if (!s.editsGoToFile() || g.roots!.length !== 1 || g.keepParent) return undefined;
    const object = findObject(s.doc, g.id!)!;
    if (
      isGroup(s.doc, g.id!) ||
      !object.parentId ||
      g.dropId !== object.parentId ||
      shapeOf(g, 'root').recipe !== 'lanes'
    )
      return undefined;
    return 'a lane places each step by its links.';
  }

  function lineDrop(g: Gesture) {
    if (!s.editsGoToFile() || s.doc.layout.sequence) return undefined;
    const roots = g.roots!;
    if (roots.some(r => isCell(s.doc, r))) return undefined;
    const rect = (o: string): Rect =>
        isGroup(s.doc, o) ? g.frames!.get(o)! : s.doc.layout.nodes[o],
      scopes = new Set(
        roots.map(
          r =>
            (g.keepParent
              ? findObject(s.doc, r)!.parentId
              : edits.dropTarget(s.doc, r, rect(r), g.frames)?.id) ?? 'root',
        ),
      );
    if (scopes.size !== 1) return undefined;
    const scope = [...scopes][0];
    if (s.doc.graph.groups.find(x => x.id === scope)?.frame) return undefined;
    const root = shapeOf(g, 'root'),
      recipe = shapeOf(g, scope).recipe,
      along =
        root.recipe === 'lanes'
          ? scope === 'root'
            ? root.direction === 'down'
              ? 'x'
              : 'y'
            : null
          : recipe === 'row'
            ? 'x'
            : recipe === 'column'
              ? 'y'
              : null;
    if (!along) return undefined;
    const across = along === 'x' ? 'y' : 'x',
      size = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.w : r.h),
      kids = [...s.doc.graph.groups, ...s.doc.graph.nodes]
        .filter(o => (o.parentId ?? 'root') === scope && !g.moving!.has(o.id))
        .flatMap(o => (rect(o.id) ? [{ ...rect(o.id), id: o.id }] : [])),
      rects = roots.map(rect),
      x = Math.min(...rects.map(r => r.x)),
      y = Math.min(...rects.map(r => r.y)),
      block: Rect = {
        x,
        y,
        w: Math.max(...rects.map(r => r.x + r.w)) - x,
        h: Math.max(...rects.map(r => r.y + r.h)) - y,
      },
      place = edits.lineInsertion(kids, block, along);
    if (!place) return undefined;
    const { line, index, band } = place,
      before = line[index - 1],
      after = line[index],
      // Midway between the two neighbours, or just past the line's end.
      at =
        before && after
          ? (before[along] + size(before, along) + after[along]) / 2
          : before
            ? before[along] + size(before, along) + 12
            : after[along] - 12,
      mark =
        along === 'x'
          ? { x1: at, y1: band.lo, x2: at, y2: band.hi }
          : { x1: band.lo, y1: at, x2: band.hi, y2: at };
    // The siblings stand as they would without the dragged boxes, the line's own gap apart, with
    // room for the block at its slot. The line starts where it started, the block's old place included.
    const gaps = line
        .slice(1)
        .map((k, i) => k[along] - line[i][along] - size(line[i], along))
        .sort((p, q) => p - q),
      gap = gaps.length ? Math.max(0, gaps[Math.floor(gaps.length / 2)]) : 24,
      room = size(block, along) + gap,
      home =
        scope === (findObject(s.doc, g.id!)!.parentId ?? 'root') ? g.refRect![along] : Infinity;
    let cursor = Math.min(line[0][along], home);
    const shift: Record<string, { dx: number; dy: number }> = {};
    let slotAt = cursor;
    line.forEach((k, i) => {
      if (i === index) {
        slotAt = cursor;
        cursor += room;
      }
      const d = cursor - k[along];
      cursor += size(k, along) + gap;
      if (Math.abs(d) < 0.5) return;
      const move = along === 'x' ? { dx: d, dy: 0 } : { dx: 0, dy: d };
      shift[k.id] = move;
      if (isGroup(s.doc, k.id)) for (const c of descendants(s.doc, k.id)) shift[c] = move;
    });
    if (index === line.length) slotAt = cursor;
    const cross = band.lo + (band.hi - band.lo - size(block, across)) / 2,
      slot: Rect =
        along === 'x'
          ? { x: slotAt, y: cross, w: block.w, h: block.h }
          : { x: cross, y: slotAt, w: block.w, h: block.h };
    return {
      mark,
      slot,
      shift: Object.keys(shift).length ? shift : undefined,
      key: `${scope}:${index}`,
    };
  }

  /**
   * Where a dragged sequence event would land: its new neighbours, and a mark
   * across the lifelines between the two rows it would go between. Undefined at its own place.
   */
  function eventDrop(g: Gesture) {
    const edges = s.doc.graph.edges,
      rows = edges.map(e => s.doc.layout.edges[e.id]?.row ?? 0),
      at = edges.findIndex(e => e.id === g.id),
      gap = rows.filter(r => r < g.current.y).length,
      to = gap > at ? gap - 1 : gap;
    if (at < 0 || to === at) return undefined;
    const order = edges.map(e => e.id);
    order.splice(to, 0, ...order.splice(at, 1));
    const broken = edges.find(e => e.replyTo && order.indexOf(e.replyTo) > order.indexOf(e.id)),
      name = (id: string) => `“${edges.find(e => e.id === id)?.label || id}”`,
      refused = broken
        ? `${name(broken.id)} answers ${name(broken.replyTo!)}, so it stays below it.`
        : undefined;
    const lanes = s.doc.graph.nodes.flatMap(n => s.doc.layout.nodes[n.id] ?? []),
      y =
        gap === 0
          ? rows[0] - 16
          : gap === rows.length
            ? rows[gap - 1] + 16
            : (rows[gap - 1] + rows[gap]) / 2;
    return {
      gap: { before: edges[gap - 1]?.id, after: edges[gap]?.id },
      refused,
      mark: {
        x1: Math.min(...lanes.map(r => r.x)),
        y1: y,
        x2: Math.max(...lanes.map(r => r.x + r.w)),
        y2: y,
      },
    };
  }

  /** A redraw can move the rows. Keep the gap the mark showed, or cancel if it closed. */
  function finishEventMove(id: string, reorder: NonNullable<Gesture['reorder']>) {
    const { file, page, gap } = reorder;
    if (!gap) return;
    s.whenDrawn(() => {
      const rest = s.doc.graph.edges.filter(e => e.id !== id),
        to = gap.after === undefined ? rest.length : rest.findIndex(e => e.id === gap.after);
      if (
        file !== s.fileSession() ||
        page !== s.eventPage() ||
        s.doc.layout.edges[id]?.row === undefined ||
        to < 0 ||
        rest[to - 1]?.id !== gap.before
      )
        return toast('The sequence changed. Drag the message again.');
      s.moveEventTo(id, to);
    });
  }

  /** Where a dragged note would go: its box under the pointer and the object it would sit by. */
  function noteTarget(g: Gesture) {
    return noteAnchor(
      g.current,
      s.sceneRects(),
      s.doc.layout.sequence
        ? s.routes().filter(r => s.doc.layout.edges[r.id]?.row !== undefined)
        : [],
    );
  }

  function moveNote(g: Gesture, dx: number, dy: number) {
    const r = g.noteRect!;
    s.setDrag({
      kind: 'text',
      text: { rect: { ...r, x: r.x + dx, y: r.y + dy }, near: noteTarget(g)?.near },
    });
  }

  /** A dropped note sits beside the object it was dropped by, on that side: `near=` and `side=`. */
  function finishNoteMove(g: Gesture) {
    const i = Number(parseTextId(g.id)!.key),
      note = s.doc.appearance.notes?.[i],
      target = noteTarget(g);
    if (!note) return;
    if (!target) return toast('Drop a note beside a shape, container or message.');
    if (note.near === target.near && noteSide(s.doc, note) === target.side) return;
    s.transact('Move note', d => {
      Object.assign(d.appearance.notes![i], target);
    });
  }

  // --- Frame edge ------------------------------------------------------------------------------

  /**
   * A drag of the frame's right edge. It previews a width and saves it on release, against the
   * width and file version it started from: a width another editor saved meanwhile is kept.
   */
  function beginFrameResize(clientX: number) {
    const f = s.viewerFrame();
    frameDrag = {
      grip: s.screenToWorld(clientX, 0).x - (f.x + f.w),
      start: f.w,
      from: s.doc.appearance.heading?.width,
      base: s.sourceBase(),
    };
    s.setDragWidth(f.w);
  }

  function moveFrameResize(clientX: number) {
    if (!frameDrag) return;
    const f = s.viewerFrame(),
      right = s.screenToWorld(clientX, 0).x - frameDrag.grip,
      next = Math.max(MIN_FRAME_WIDTH, Math.round(right - f.x));
    // Preview the same snap to the drawing's own width that release will save.
    s.setDragWidth(next - f.natural < 4 ? f.natural : next);
  }

  function endFrameResize() {
    const g = frameDrag;
    frameDrag = null;
    if (!g) return;
    const width = s.resizedWidth(),
      moved = s.dragWidth() !== g.start;
    s.setDragWidth(undefined);
    // A click, or a drag back to where it started: the saved width stays as it is, even one under
    // the drawing's own width that the frame does not show.
    if (!moved) return;
    s.whenDrawn(() => {
      const base = s.sourceBase(),
        now = s.doc.appearance.heading?.width;
      if (base.file !== g.base.file) return;
      // The file changed on disk during the drag and its width with it: that width stays.
      if (base.version !== g.base.version && now !== g.from)
        return toast('The frame width changed on disk. Drag the edge again.');
      if (width === now) return;
      s.transact('Resize frame', d => {
        const heading = (d.appearance.heading ??= {});
        if (width) heading.width = width;
        else delete heading.width;
      });
    });
  }

  /** Escape or a lost pointer: put the frame back at its saved width. */
  function cancelFrameResize() {
    if (!frameDrag) return;
    frameDrag = null;
    s.setDragWidth(undefined);
  }

  // --- Pointer up ------------------------------------------------------------------------------

  function onPointerUp(e: PointerEvent | null) {
    if (e?.pointerType === 'touch' && endTouch(e)) return;
    if (s.brushPointerUp(e ?? undefined)) return;
    const g = gesture;
    if (!g) return;
    end(g.moved && (g.kind === 'objects' || g.kind === 'resize') && s.editsGoToFile());
    if (g.kind === 'connect') return finishConnect(g, e);
    if (g.kind === 'reconnect') return finishReconnect(g, e);
    if (g.kind === 'zoom') return s.persist();
    if (g.kind === 'pan') {
      if (g.moved) s.persist();
      else if (g.clickId) s.setSelection([g.clickId]);
      else s.clearSelection();
      return;
    }
    if (g.kind === 'marquee') return;
    if (g.kind === 'draw') return finishDraw(g);
    if (!g.moved) {
      if (g.doubleCandidate) {
        suppressDoubleClickUntil = performance.now() + 450;
        lastClick = null;
        if (g.kind === 'waypoint') s.removeWaypoint(g.id!, g.index!);
        else if (g.kind === 'edge-click' && !g.onLabel && !s.editsGoToFile())
          s.addWaypointAt(g.id!, g.start);
        else s.startInlineEdit(g.id!);
        return;
      }
      if (g.id && e)
        lastClick = {
          id: g.id,
          index: g.index,
          time: performance.now(),
          x: e.clientX,
          y: e.clientY,
        };
      return;
    }
    lastClick = null;
    if (g.kind === 'text') return finishNoteMove(g);
    if (g.kind === 'edge-click') {
      if (g.reorder) finishEventMove(g.id!, g.reorder);
      return;
    }
    if (g.kind === 'objects') {
      // Moving a container does not mark its children as manually placed.
      s.setDoc(
        produce(d => {
          for (const id of g.roots!) {
            d.layout.nodes[id].manual = true;
            if (!g.keepParent) {
              const target = edits.dropTarget(d, id, d.layout.nodes[id], g.frames),
                object = findObject(d, id)!;
              if (target) object.parentId = target.id;
              else delete object.parentId;
            }
            edits.ensureParentsFit(d, id);
          }
        }),
      );
    }
    if (g.kind === 'resize') s.setDoc(produce(d => edits.ensureParentsFit(d, g.id!)));
    if (g.kind === 'waypoint') {
      const p = s.doc.layout.edges[g.id!]?.waypoints?.[g.index!];
      if (p && edits.bendInsideShape(s.doc, p)) {
        s.restoreDocument(normalize(JSON.parse(g.before)), { keepCamera: true });
        toast('A bend must stay outside shapes.');
        return;
      }
    }
    const labels: Partial<Record<DragKind, string>> = {
      objects: 'Move objects',
      resize: isGroup(s.doc, g.id!) ? 'Resize container' : 'Resize shape',
      waypoint: 'Move bend',
      'edge-label': 'Move connection label',
    };
    s.commit(g.before, labels[g.kind] || 'Edit');
  }

  /** The shape under the pointer, if any. */
  const nodeAt = (e: PointerEvent | null) =>
    e
      ? (rootOf(e.target as Node)
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest('[data-kind="node"]') as SVGElement | null)
      : null;

  /** The selected connection shows end handles unless a layout preview or timeline owns the canvas. */
  function canReconnect(id: string) {
    const e = findEdge(s.doc, id);
    return (
      !!e &&
      s.singleSelection() === id &&
      !s.layoutPreview() &&
      !s.timelineOpen() &&
      s.doc.layout.edges[id]?.row === undefined &&
      !onTimeline(s.doc, e.from) &&
      !onTimeline(s.doc, e.to)
    );
  }

  function finishReconnect(g: Gesture, e: PointerEvent | null) {
    s.setConnectFrom(null);
    const to = g.moved ? nodeAt(e)?.dataset.id : undefined;
    if (to && to !== findEdge(s.doc, g.id!)?.[g.end!])
      s.transact('Reconnect', d => edits.reconnectEdge(d, g.id!, g.end!, to));
  }

  function finishConnect(g: Gesture, e: PointerEvent | null) {
    const target = e ? rootOf(e.target as Node).elementFromPoint(e.clientX, e.clientY) : null,
      node = target?.closest('[data-kind="node"]') as SVGElement | null,
      port = (target?.closest('[data-port]') as SVGElement | null)?.dataset.port as
        Side | undefined;
    if (!g.moved && g.addSide) {
      s.setConnectFrom(null);
      s.quickExtend({ side: g.addSide });
    } else if (g.moved && node)
      s.completeConnection(node.dataset.id!, e?.altKey ? (port ?? 'auto') : 'auto');
    else if (g.moved && e && target?.closest('.canvas') && s.connectFrom())
      s.quickExtend({ from: s.connectFrom()!.id, at: s.screenToWorld(e.clientX, e.clientY) });
    else if (g.moved) s.setConnectFrom(null);
  }

  function finishDraw(g: Gesture) {
    const r: Rect = g.moved
      ? {
          ...rectFromPoints(g.start, g.current),
          w: Math.max(40, Math.abs(g.current.x - g.start.x)),
          h: Math.max(28, Math.abs(g.current.y - g.start.y)),
        }
      : { x: g.start.x - 82, y: g.start.y - 28, w: 164, h: 56 };
    s.setToolSignal('select');
    if (g.shape === 'container') {
      const frame = g.moved
        ? { ...r, w: Math.max(180, r.w), h: Math.max(120, r.h) }
        : { x: g.start.x - 170, y: g.start.y - 120, w: 340, h: 240 };
      s.drawContainer(frame);
      return;
    }
    const target = edits.dropTarget(s.doc, '', r);
    s.addNode(
      {
        title: g.shape === 'text' ? 'Text' : 'New box',
        style: { shape: g.shape, icon: '', color: g.shape === 'text' ? 'slate' : 'blue' },
        position: { x: r.x, y: r.y },
        w: r.w,
        h: r.h,
        ...(target ? { parentId: target.id } : {}),
      },
      center(r),
      true,
    );
  }

  // --- Double click ----------------------------------------------------------------------------

  function onDoubleClick(e: MouseEvent) {
    if (s.timelineOpen() || s.stroking()) return e.preventDefault();
    if (s.inlineEditId() || s.codeEditId() || performance.now() < suppressDoubleClickUntil) return;
    const t = e.target as Element,
      // The canvas holds the pointer during a background gesture, so the heading is found by position.
      under = rootOf(t).elementFromPoint(e.clientX, e.clientY) ?? t,
      text = targetData(under, '[data-text]')?.text,
      hint = targetData(under, '[data-text-hint]')?.textHint,
      waypoint = targetData(t, '[data-waypoint]'),
      object = targetData(t, '[data-kind]') ?? targetData(under, '[data-kind]');
    if (text) return s.startInlineEdit(text);
    if (hint) return toast(hint);
    if (under.closest('[data-frame-edge]')) return;
    if (waypoint && object?.id) return s.removeWaypoint(object.id, Number(waypoint.waypoint));
    if (object?.kind === 'node') return s.startInlineEdit(object.id!);
    if (object?.kind === 'group' && under.closest('[data-group-header],.group-title'))
      return s.startInlineEdit(object.id!);
    // A band edits its title wherever it is clicked; it has no inside to add a box to.
    if (object?.kind === 'group' && onTimeline(s.doc, object.id!))
      return s.startInlineEdit(object.id!);
    if (object?.kind === 'edge') {
      if (under.closest('[data-edge-label]') || s.editsGoToFile()) s.startInlineEdit(object.id!);
      else s.addWaypointAt(object.id!, s.screenToWorld(e.clientX, e.clientY));
      return;
    }
    const p = s.screenToWorld(e.clientX, e.clientY),
      target = edits.dropTarget(s.doc, '', { x: p.x, y: p.y, w: 0, h: 0 });
    // Inside a timeline a new row needs dates, which only the source can give.
    if (s.doc.layout.timelines?.some(t => t.scope === (target?.id ?? 'root')))
      return toast('Timelines place rows by their dates. Add a row as a dated line in the source.');
    s.addNode(target ? { parentId: target.id } : {}, p, true);
  }

  /** Right-click selects the object under the pointer before the edit menu opens. */
  function selectForContextMenu(e: MouseEvent) {
    const object = targetData(e.target as Element, '[data-kind]');
    if (object?.id && !s.isSelected(object.id)) s.setSelection([object.id]);
  }

  const dragKind = () => s.drag()?.kind;
  return {
    isDragging,
    cancelGesture,
    beginFrameResize,
    moveFrameResize,
    endFrameResize,
    cancelFrameResize,
    resetModifiers,
    onWheel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onDoubleClick,
    selectForContextMenu,
    dragKind,
    canReconnect,
  };
}

export type PointerPart = ReturnType<typeof createPointer>;
