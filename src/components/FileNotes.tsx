import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { findConflicts } from '../dsl/conflicts';
import { useDiagramSession } from './session-context';

/**
 * Status bar entry for a diagram file: preferences that gave way, unsatisfied pins, drawing
 * conflicts as `check` reports them, and objects an outside change moved. Each note names the
 * source line it came from.
 */
export function FileNotes() {
  const s = useDiagramSession();
  const [open, setOpen] = createSignal(false);
  const conflicts = createMemo(() => {
    const scene = s.fileScene();
    return scene ? findConflicts(scene, s.doc, s.sceneRects(), s.routes()) : [];
  });
  // A note may carry a button for the edit it asks for.
  const fix = (d: { code: string; message: string; ids?: string[] }) =>
    d.code === 'legend-lines'
      ? { label: 'Add legend rows', run: s.addLegendLines }
      : d.code === 'legend-missing'
        ? { label: 'Add legend rows', run: () => s.addLegendFamilies(d.ids ?? []) }
        : d.message.includes('format --drop-stale')
          ? { label: 'Remove stale lines', run: s.removeStaleLines }
          : undefined;
  const notes = (): Array<{ level: string; text: string; fix?: ReturnType<typeof fix> }> => [
    ...[...s.fileDiagnostics(), ...conflicts()].map(d => ({
      level: d.level,
      text: (d.line ? `Line ${d.line} · ` : '') + d.message,
      fix: fix(d),
    })),
    ...(s.movedByChange().length
      ? [
          {
            level: 'info',
            text: `The last change on disk also moved ${s.movedByChange().join(', ')}.`,
          },
        ]
      : []),
  ];
  createEffect(() => {
    if (!open()) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', close);
    onCleanup(() => document.removeEventListener('keydown', close));
  });
  const errors = () => notes().filter(n => n.level !== 'info').length;
  return (
    <span class="file-notes">
      <Show when={notes().length} fallback={<span>Layout follows the file</span>}>
        <button
          type="button"
          class="button ghost small"
          classList={{ warning: errors() > 0 }}
          aria-expanded={open()}
          onClick={() => setOpen(!open())}
        >
          {notes().length} layout note{notes().length === 1 ? '' : 's'}
        </button>
      </Show>
      <Show when={open() && notes().length}>
        <div class="file-notes-panel floating-panel" role="dialog" aria-label="Layout notes">
          <For each={notes()}>
            {note => (
              <p classList={{ 'file-note': true, warning: note.level !== 'info' }}>
                {note.text}
                <Show when={note.fix}>
                  {fix => (
                    <button
                      type="button"
                      class="button small"
                      onClick={() => {
                        setOpen(false);
                        fix().run();
                      }}
                    >
                      {fix().label}
                    </button>
                  )}
                </Show>
              </p>
            )}
          </For>
        </div>
      </Show>
    </span>
  );
}
