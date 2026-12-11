import { Show } from 'solid-js';
import { runCommand } from '../state/commands';
import { workspace } from '../state/launch';
import {
  filesShown,
  resetSidebarWidth,
  setCreatingFile,
  setFilesOpen,
  setObjectsOpen,
  setSidebarWidth,
  setSlidesOpen,
  sidebarWidth,
  slidesShown,
} from '../state/ui';
import { IconButton, tip } from './controls';
import { FilesPanel } from './FilesPanel';
import { ObjectsPanel } from './ObjectsPanel';
import { ResizeHandle } from './ResizeHandle';
import { SlidesPanel } from './SlidesPanel';
import { useDiagramSession } from './session-context';

/**
 * The left side, one at a time: this folder's diagrams, the open deck's slides, and the objects of
 * the open diagram (on a deck, of the shown slide's diagram).
 */
export function Sidebar() {
  const s = useDiagramSession();
  const objects = () => s.doc.graph.nodes.length + s.doc.graph.groups.length;
  return (
    <aside class="panel sidebar" aria-label="Sidebar">
      <header class="sidebar-head">
        <div class="sidebar-tabs" role="tablist" aria-label="Sidebar">
          <Show when={workspace()}>
            <button
              type="button"
              role="tab"
              aria-selected={filesShown()}
              {...tip('Diagrams', 'F', 'The diagrams in this folder.')}
              onClick={() => setFilesOpen(true)}
            >
              Diagrams <span class="count">{workspace()?.files.length ?? 0}</span>
            </button>
          </Show>
          <Show when={s.deckView()}>
            {view => (
              <button
                type="button"
                role="tab"
                aria-selected={slidesShown()}
                {...tip(
                  'Slides',
                  undefined,
                  'The pages of this deck. PageDown and PageUp step through them.',
                )}
                onClick={() => setSlidesOpen(true)}
              >
                Slides <span class="count">{view().pages.length}</span>
              </button>
            )}
          </Show>
          <button
            type="button"
            role="tab"
            aria-selected={!filesShown() && !slidesShown()}
            {...tip('Objects', '[', 'Every shape and container in this diagram.')}
            onClick={() => setObjectsOpen(true)}
          >
            Objects <span class="count">{objects()}</span>
          </button>
        </div>
        <Show when={filesShown()}>
          <IconButton icon="plus" label="New diagram" onClick={() => setCreatingFile(true)} />
        </Show>
        <IconButton
          icon="close"
          label="Close sidebar"
          keys={slidesShown() ? undefined : filesShown() ? 'F' : '['}
          onClick={() =>
            runCommand(
              slidesShown() ? 'toggle-sidebar' : filesShown() ? 'toggle-files' : 'toggle-objects',
            )
          }
        />
      </header>
      <Show
        when={slidesShown()}
        fallback={
          <Show when={filesShown()} fallback={<ObjectsPanel />}>
            <FilesPanel />
          </Show>
        }
      >
        <SlidesPanel />
      </Show>
      <ResizeHandle
        edge="right"
        label="Resize sidebar"
        width={sidebarWidth()}
        onResize={setSidebarWidth}
        onReset={resetSidebarWidth}
      />
    </aside>
  );
}
