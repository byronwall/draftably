/**
 * Canvas shortcuts and shape copy and paste for the active session. The app runs its own keys
 * around these in `keyboard.ts`; an embedded editor uses them as they are.
 */

import { findEdge, findNode } from '../model/graph';
import { isClipboardFragment } from '../model/edits';
import type { Side } from '../model/types';
import { runCanvasCommand, type CanvasCommandId } from './canvas-commands';
import { type Tool } from './session/editor';
import { parseTextId, removeText, TEXT_NAMES } from './session/canvas-text';
import { shortcutKey } from './keys';
import { toast } from './toast';
import { pastedTable, writeTable } from '../model/code-table';
import { activeSession } from './active-session';
import { eventTarget } from './dom-root';

export const isEditable = (el: EventTarget | null) =>
  el instanceof Element && el.matches('input,textarea,select,[contenteditable=true]');

/** Keyboard focus on a button keeps Space. A button a click left focused still lets Space pan. */
const keepsSpace = (el: EventTarget | null) =>
  el instanceof Element && el.matches('button:focus-visible,summary:focus-visible');

const ARROW_SIDES: Record<string, Side> = {
  ArrowRight: 'right',
  ArrowLeft: 'left',
  ArrowUp: 'top',
  ArrowDown: 'bottom',
};

const KEY_COMMANDS: Record<string, CanvasCommandId> = {
  n: 'add-node',
  p: 'pin',
  '1': 'fit',
  '0': 'reset-camera',
  '+': 'zoom-in',
  '=': 'zoom-in',
  '-': 'zoom-out',
};

const KEY_TOOLS: Record<string, Tool> = {
  v: 'select',
  h: 'pan',
  c: 'connect',
  r: 'box',
  d: 'diamond',
  o: 'circle',
  t: 'text',
  g: 'container',
};

/** The canvas object a key event targets: the focused shape, or the selection. */
function focusedObject(target: Element) {
  const el = target.closest?.('[data-id]') as HTMLElement | SVGElement | null;
  return el?.dataset.id;
}

/**
 * On a deck: PageDown and PageUp show the next and previous page, Home and End the first and last;
 * with Alt, PageDown and PageUp walk the build steps too. False when the key is not one of these.
 */
function deckKey(e: KeyboardEvent) {
  const s = activeSession(),
    pages = s.deckView()?.pages;
  if (!pages || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  const by = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0,
    edge = e.altKey
      ? undefined
      : e.key === 'Home'
        ? pages[0]
        : e.key === 'End'
          ? pages.at(-1)
          : undefined;
  if (!by && !edge) return false;
  const next = edge ? { name: edge.name, step: 0 } : s.slideFrom(by, e.altKey);
  if (next) void s.showSlide(next.name, next.step).then(shown => shown && s.fitView());
  return true;
}

/**
 * Run the canvas shortcut for `e`. True when the key was used, or belongs to a field, so the host
 * should not act on it. `closeMenu` lets Escape close the host's open menu, before it clears the
 * selection; it returns true when it closed one.
 */
export function handleCanvasKey(e: KeyboardEvent, closeMenu?: () => boolean): boolean {
  if (e.isComposing || activeSession().sculptKey(e)) return true;
  const mod = e.ctrlKey || e.metaKey,
    key = shortcutKey(e),
    target = eventTarget(e) as Element;

  if (e.key === 'Escape') {
    if (activeSession().layoutBusy())
      return (e.preventDefault(), activeSession().cancelLayout(), true);
    if (activeSession().layoutPreview())
      return (e.preventDefault(), activeSession().discardPreview(), true);
    if (activeSession().inlineEditId() || activeSession().codeEditId()) return true;
    if (closeMenu?.()) return (e.preventDefault(), true);
    e.preventDefault();
    // Escape mid-drag only puts the drag back; the selection stays.
    if (activeSession().isDragging()) return (activeSession().cancelGesture(), true);
    activeSession().cancelGesture();
    activeSession().setConnectFrom(null);
    if (activeSession().tool() !== 'select') return (activeSession().setTool('select'), true);
    activeSession().clearSelection();
    // The author's own deselection: a save that keeps the picked block for its redraw (#1069)
    // must not keep it past Escape.
    activeSession().setSlideBlock(null);
    activeSession().focusCanvas();
    return true;
  }
  if (isEditable(target)) return true;

  if (e.code === 'Space' && keepsSpace(target)) return true;
  if (e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    activeSession().setSpaceHeld(true);
    return true;
  }

  if (mod) {
    const shortcuts: Record<string, () => void> = {
      z: () => runCanvasCommand(e.shiftKey ? 'redo' : 'undo'),
      y: () => runCanvasCommand('redo'),
      a: () =>
        activeSession().setSelection(
          activeSession()
            .visibleScene()
            .nodes.map(n => n.id),
        ),
      d: () => runCanvasCommand('duplicate'),
      g: () => runCanvasCommand(e.shiftKey ? 'ungroup' : 'group'),
    };
    if (!shortcuts[key]) return false;
    e.preventDefault();
    shortcuts[key]();
    return true;
  }

  const onCanvas = !!target.matches?.('.canvas') || !!target.closest?.('[data-id]');
  const focusedId = focusedObject(target);

  // Keep from anywhere, including the Arrange button that started the preview.
  if (
    e.key === 'Enter' &&
    activeSession().layoutPreview() &&
    !target.closest?.('.layout-preview')
  ) {
    e.preventDefault();
    activeSession().acceptPreview();
    return true;
  }

  const port = target.closest?.('[data-port]') as SVGElement | null;
  if (e.key === 'Enter' && port) {
    e.preventDefault();
    activeSession().setSelection([(port.closest('[data-kind]') as SVGElement).dataset.id!]);
    activeSession().quickExtend({ side: port.dataset.port as Side });
    return true;
  }

  if (e.key === 'Enter') {
    if (target.tagName === 'BUTTON') return true;
    e.preventDefault();
    if (activeSession().tool() === 'connect') {
      const id =
        focusedId && findNode(activeSession().doc, focusedId)
          ? focusedId
          : activeSession()
              .selectedIds()
              .find(id => findNode(activeSession().doc, id));
      if (!id) return true;
      if (activeSession().connectFrom()) activeSession().completeConnection(id);
      else activeSession().setConnectFrom({ id, side: 'auto' });
      return true;
    }
    if (e.shiftKey) return (runCanvasCommand('add-connected'), true);
    const id = focusedId || activeSession().selectedIds()[0] || activeSession().selectedText();
    if (id) activeSession().startInlineEdit(id);
    return true;
  }

  if (e.key === 'Tab' && onCanvas) {
    if (activeSession().tool() === 'connect') {
      // Tab moves between connection targets.
      const targets = activeSession()
          .visibleScene()
          .nodes.map(n => n.id),
        anchor =
          focusedId ||
          activeSession()
            .selectedIds()
            .find(id => findNode(activeSession().doc, id)),
        i = targets.indexOf(anchor ?? ''),
        next = targets[(i + (e.shiftKey ? -1 : 1) + targets.length) % targets.length];
      if (next) {
        e.preventDefault();
        activeSession().setSelection([next]);
        (
          target
            .closest?.('.canvas')
            ?.querySelector(`[data-id="${CSS.escape(next)}"]`) as SVGElement | null
        )?.focus({
          preventScroll: true,
        });
      }
      return true;
    }
    const only = activeSession().singleSelection();
    // In a sequence, Tab adds a message after the selected one, and Shift Tab before it.
    if (only && activeSession().doc.layout.edges[only]?.row !== undefined) {
      e.preventDefault();
      runCanvasCommand(e.shiftKey ? 'insert-event-before' : 'insert-event-after');
      return true;
    }
    if (only && (findNode(activeSession().doc, only) || findEdge(activeSession().doc, only))) {
      e.preventDefault();
      activeSession().quickExtend({ sibling: e.shiftKey });
    }
    return true;
  }

  if (e.altKey && ARROW_SIDES[e.key] && onCanvas) {
    e.preventDefault();
    // A sequence message moves up or down among the messages; it has no side to add on.
    const only = activeSession().singleSelection();
    if (only && activeSession().doc.layout.edges[only]?.row !== undefined) {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
        runCanvasCommand(e.key === 'ArrowUp' ? 'move-event-up' : 'move-event-down');
      return true;
    }
    activeSession().quickExtend({ side: ARROW_SIDES[e.key] });
    return true;
  }
  if (e.altKey && key === 's')
    return (e.preventDefault(), activeSession().markSelectedAs('start'), true);
  if (e.altKey && e.key === 'End')
    return (e.preventDefault(), activeSession().markSelectedAs('end'), true);
  if (e.altKey && key === 'r')
    return (e.preventDefault(), runCanvasCommand(e.shiftKey ? 'auto-ports' : 'reroute'), true);
  if (deckKey(e)) return (e.preventDefault(), true);
  if ((key === '[' || key === ']') && !e.altKey && activeSession().stepState(key === ']' ? 1 : -1))
    return (e.preventDefault(), true);
  if ((e.key === 'Delete' || e.key === 'Backspace') && activeSession().selectedText()) {
    const id = activeSession().selectedText()!;
    e.preventDefault();
    if (parseTextId(id)?.kind === 'phase')
      return (toast('A phase needs its label. Delete the phase in the Inspector.'), true);
    activeSession().transact(`Delete ${TEXT_NAMES[parseTextId(id)!.kind]}`, d => removeText(d, id));
    activeSession().clearSelection();
    return true;
  }
  if (e.key === 'Delete' || e.key === 'Backspace')
    return (e.preventDefault(), runCanvasCommand(e.shiftKey ? 'delete-deep' : 'delete'), true);

  if (ARROW_SIDES[e.key] && onCanvas) {
    e.preventDefault();
    if (focusedId && !activeSession().selection().has(focusedId))
      activeSession().setSelection([focusedId]);
    const amount = e.shiftKey ? 10 : 1,
      dx = e.key === 'ArrowLeft' ? -amount : e.key === 'ArrowRight' ? amount : 0,
      dy = e.key === 'ArrowUp' ? -amount : e.key === 'ArrowDown' ? amount : 0;
    // With nothing selected, arrows pan the canvas.
    if (!activeSession().nudgeSelection(dx, dy)) activeSession().panBy(-dx * 30, -dy * 30);
    return true;
  }

  if (key === 'l' && !e.altKey) {
    e.preventDefault();
    runCanvasCommand(e.shiftKey ? 'layout-rebuild' : 'layout');
    return true;
  }
  if (KEY_COMMANDS[key]) {
    e.preventDefault();
    runCanvasCommand(KEY_COMMANDS[key]);
    return true;
  }
  if (KEY_TOOLS[key]) {
    e.preventDefault();
    activeSession().setTool(KEY_TOOLS[key]);
    return true;
  }
  return false;
}

export function handleKeyUp(e: KeyboardEvent) {
  if (e.code === 'Space') activeSession().setSpaceHeld(false);
}

export function copyShapes(e: ClipboardEvent) {
  if (isEditable(eventTarget(e)) || !activeSession().selection().size) return;
  const part = activeSession().copySelection();
  e.clipboardData?.setData('text/plain', JSON.stringify(part));
  e.preventDefault();
}

/**
 * Cells copied from a spreadsheet, or a Markdown or psql table, as a new table node. Reads the
 * clipboard text untrimmed, so an empty cell at a row's end still counts.
 */
export function pasteTable(e: ClipboardEvent) {
  const table = pastedTable(e.clipboardData?.getData('text/plain') ?? '');
  if (!table) return false;
  e.preventDefault();
  activeSession().addTable(writeTable(table));
  return true;
}

/** Paste copied shapes: from the clipboard text, or the session's own copy when it is empty. */
export function pasteShapes(e: ClipboardEvent) {
  if (isEditable(eventTarget(e)) || !e.clipboardData) return;
  const text = e.clipboardData.getData('text/plain').trim();
  try {
    if (pasteTable(e)) return;
    if (text.startsWith('{')) {
      const data = JSON.parse(text);
      if (!isClipboardFragment(data)) return;
      e.preventDefault();
      activeSession().pasteFragment(data);
      return;
    }
    if (!text && activeSession().hasClipboard()) {
      e.preventDefault();
      activeSession().pasteFragment();
    }
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error));
  }
}
