import { For, Show } from 'solid-js';
import { findNode } from '../model/graph';
import { FileNotes } from './FileNotes';
import { type Tool } from '../state/session/editor';
import { ancestors } from '../model/graph';
import { useDiagramSession } from './session-context';

/** Each tool's gestures, one phrase per gesture. */
const HINTS: Record<Tool, string[]> = {
  brush: [
    'Hover to preview',
    'Drag to paint',
    '[ or ] for radius',
    'Alt to restore',
    'Space to pan',
  ],
  select: ['Drag a shape to move it', 'Drag the background to pan', 'Shift-drag to select'],
  pan: ['Drag to pan', 'Scroll to zoom', 'V to edit'],
  connect: ['Choose a shape, then its target', 'Esc to stop'],
  container: ['Drag to draw a container around shapes'],
  box: ['Click or drag to add a rectangle'],
  diamond: ['Click or drag to add a diamond'],
  circle: ['Click or drag to add an ellipse'],
  text: ['Click to add text'],
};

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

export function StatusBar() {
  const s = useDiagramSession();
  const hint = () => {
    if (s.drag()?.resizingContainer)
      return ['Resizing the container', 'Its contents stay in place'];
    const from = s.connectFrom();
    if (s.tool() === 'connect' && from)
      return [
        `Choose what ${findNode(s.doc, from.id)?.title || 'the shape'} connects to, or an empty space`,
        'Esc to stop',
      ];
    return HINTS[s.tool()];
  };
  const pinnedCount = () =>
    s.doc.graph.nodes.filter(
      n =>
        s.doc.layout.nodes[n.id]?.pinned ||
        ancestors(s.doc, n.id).some(a => s.doc.layout.nodes[a]?.pinned),
    ).length + s.doc.graph.groups.filter(g => s.doc.layout.nodes[g.id]?.pinned).length;
  const engine = () => {
    if (s.layoutBusy()) return 'Arranging…';
    const blocked = s.blockedRouteIds().length;
    if (blocked) return count(blocked, 'obstructed route');
    if (pinnedCount()) return `${pinnedCount()} pinned, P to toggle`;
    const r = s.layoutReport();
    if (r)
      return `${r.mode === 'journey' ? 'Timeline step ' + r.selectedStep : r.mode === 'rebuild' ? 'Rebuild' : 'Pass'}: ${r.name}, ${r.maxDisplacement}px max move`;
    return 'L to tidy';
  };
  return (
    <footer class="statusbar">
      <span class="status-hint">
        <Show when={s.selection().size}>
          <span>{s.selection().size} selected</span>
        </Show>
        <For each={hint()}>{phrase => <span>{phrase}</span>}</For>
      </span>
      <Show
        when={s.fileMode()}
        fallback={
          <span class="status-engine" classList={{ warning: s.blockedRouteIds().length > 0 }}>
            {engine()}
          </span>
        }
      >
        <FileNotes />
      </Show>
    </footer>
  );
}
