import { Show } from 'solid-js';
import { useDiagramSession } from './session-context';

/**
 * Explains why a file-backed drawing is not following its source, and what to do about it. A
 * source error, an edit that needs the user and a dropped stream are separate concerns: each one
 * shows on its own, so none hides another's actions.
 */
export function FileBanner() {
  const s = useDiagramSession();
  const failed = () => s.fileStatus() === 'failed';
  const visible = () =>
    s.fileMode() &&
    (!!s.sourceError() || s.conflictProposal() !== null || s.fileOffline() || failed());
  return (
    <Show when={visible()}>
      <div class="file-banner" role="status">
        <strong>{s.fileSession()!.name}</strong>
        <Show when={s.sourceError()}>
          {error => (
            <>
              <span>{error().message}</span>
              <span class="file-banner-note">
                {s.fileUndrawn()
                  ? 'Nothing is drawn until the source is fixed.'
                  : 'Showing the last valid drawing. Edits are paused until the source is fixed.'}
              </span>
            </>
          )}
        </Show>
        <Show when={s.conflictProposal() !== null}>
          <span>The file changed on disk before your edit was saved.</span>
          <span class="file-banner-note">
            Showing the file. Your edit was kept aside; saving it replaces the newer file.
          </span>
          <span class="file-banner-actions">
            <button type="button" class="button small" onClick={s.keepDiskVersion}>
              Keep file
            </button>
            <button type="button" class="button ghost small" onClick={s.saveProposalOverDisk}>
              Save my edit over it
            </button>
          </span>
        </Show>
        <Show when={failed()}>
          <span>Your last edit was not saved.</span>
          <span class="file-banner-actions">
            <button type="button" class="button small" onClick={s.retrySave}>
              Try again
            </button>
          </span>
        </Show>
        <Show when={s.fileOffline()}>
          <span class={s.fileStatus() === 'offline' && !s.sourceError() ? '' : 'file-banner-note'}>
            Lost contact with the file server. Changes on disk will appear when it is back.
          </span>
        </Show>
      </div>
    </Show>
  );
}
