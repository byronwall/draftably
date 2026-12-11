import { Match, Switch } from 'solid-js';
import { useDiagramSession } from './session-context';
import {
  inspectorWidth,
  resetInspectorWidth,
  rightTab,
  setInspectorOpen,
  setInspectorWidth,
  setRightTab,
} from '../state/ui';
import { ArrangePanel } from './ArrangePanel';
import { IconButton, tip } from './controls';
import { Inspector } from './Inspector';
import { ResizeHandle } from './ResizeHandle';
import { SourcePanel } from './SourcePanel';

/** The right side: the selection's properties and the diagram's arrangement, one at a time. */
export function RightPanel() {
  const s = useDiagramSession();
  return (
    <aside class="panel inspector-panel" aria-label="Inspector">
      <header class="sidebar-head">
        <div class="sidebar-tabs" role="tablist" aria-label="Right panel">
          <button
            type="button"
            role="tab"
            aria-selected={rightTab() === 'properties'}
            {...tip('Properties', ']', 'Edit the selection.')}
            onClick={() => setRightTab('properties')}
          >
            Properties
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightTab() === 'arrange'}
            {...tip('Arrange', '⌥L', 'Lay out again, direction, format and connections.')}
            onClick={() => setRightTab('arrange')}
          >
            Arrange
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightTab() === 'source'}
            {...tip('Source', undefined, 'The .draft text, as your edits rewrite it.')}
            onClick={() => setRightTab('source')}
          >
            Source
          </button>
        </div>
        <IconButton
          icon="close"
          label="Close panel"
          keys="]"
          onClick={() => setInspectorOpen(false)}
        />
      </header>
      <Switch fallback={<Inspector />}>
        <Match when={rightTab() === 'arrange' && s.pageLocked()}>
          <p class="panel-scroll inspector-note">
            A print page places its panels from the file: <code>columns=</code> on the{' '}
            <code>page</code> line, and <code>span=</code> on a panel. Edit them in Source.
          </p>
        </Match>
        <Match when={rightTab() === 'arrange'}>
          <ArrangePanel />
        </Match>
        <Match when={rightTab() === 'source'}>
          <SourcePanel />
        </Match>
      </Switch>
      <ResizeHandle
        edge="left"
        label="Resize panel"
        width={inspectorWidth()}
        onResize={setInspectorWidth}
        onReset={resetInspectorWidth}
      />
    </aside>
  );
}
