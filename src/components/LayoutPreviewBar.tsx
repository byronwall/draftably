import { Show } from 'solid-js';
import { runCanvasCommand } from '../state/canvas-commands';
import { tip } from './controls';
import { useDiagramSession } from './session-context';

/** Shown while a layout preview waits to be kept or discarded. */
export function LayoutPreviewBar() {
  const s = useDiagramSession();
  const hold = (held: boolean) => () => s.holdPreviewBefore(held);
  return (
    <Show when={s.layoutPreview()}>
      {preview => (
        <div class="layout-preview floating-bar" role="region" aria-label="Layout preview">
          <div class="layout-preview-text">
            <strong>Not saved yet</strong>
            <Show
              when={preview().file}
              fallback={
                <span>
                  {preview().mode === 'rebuild' ? 'New arrangement' : `${preview().moved} moved`}
                </span>
              }
            >
              {file => (
                <span>
                  <Show when={file().line}>{line => <code>{line()}</code>}</Show>
                  <Show when={file().reset}> · releases everything set by hand</Show>
                  <Show when={file().removed}>
                    {' '}
                    · removes {file().removed} hand placement{file().removed === 1 ? '' : 's'}
                  </Show>
                </span>
              )}
            </Show>
          </div>
          <button
            type="button"
            class="button"
            {...tip('Hold to see the drawing before this preview')}
            aria-label="Hold to see previous layout"
            onPointerDown={e => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              s.holdPreviewBefore(true);
            }}
            onPointerUp={hold(false)}
            onPointerCancel={hold(false)}
            onLostPointerCapture={hold(false)}
            onKeyDown={e => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                s.holdPreviewBefore(true);
              }
            }}
            onKeyUp={hold(false)}
          >
            Hold to compare
          </button>
          <button type="button" class="button" onClick={() => runCanvasCommand('layout-discard')}>
            Discard <kbd>Esc</kbd>
          </button>
          <button
            type="button"
            class="button primary"
            onClick={() => runCanvasCommand('layout-accept')}
          >
            Keep <kbd>Enter</kbd>
          </button>
        </div>
      )}
    </Show>
  );
}
