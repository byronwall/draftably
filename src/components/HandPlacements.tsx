import { createSignal, For, Show } from 'solid-js';
import { Icon } from './Icon';
import { useDiagramSession } from './session-context';
import './hand-placements.css';

/**
 * The Arrange panel's list of boxes placed by hand in its scope, each with Release. Pointing at a
 * row outlines that box on the canvas. After a release the section keeps its height until the
 * pointer leaves it, so the rows and controls under the pointer do not move.
 */
export function HandPlacements() {
  const s = useDiagramSession();
  const list = () => s.placedHere();
  const [held, setHeld] = createSignal<number | null>(null);
  let section: HTMLElement | undefined;

  const release = (ids: string[]) => {
    if (section) setHeld(section.getBoundingClientRect().height);
    void s.releasePlacements(ids);
  };
  const leave = () => {
    setHeld(null);
    s.setPointedPlacement(null);
  };

  return (
    <Show when={list().length || held()}>
      <section
        class="hand-placements"
        ref={section}
        style={{ 'min-height': held() ? `${held()}px` : undefined }}
        onPointerLeave={leave}
        aria-label="Boxes placed by hand"
      >
        <Show
          when={list().length}
          fallback={<p class="hand-placements-why">Released. The layout places every box now.</p>}
        >
          <h3 class="hand-placements-head">
            <b>{list().length}</b> {list().length === 1 ? 'box' : 'boxes'} kept where you dragged{' '}
            {list().length === 1 ? 'it' : 'them'}
          </h3>
          <p class="hand-placements-why">
            Lay out again leaves these boxes where you put them. Release a box to let the layout
            move it.
          </p>
          <ul class="hand-placements-list">
            <For each={list()}>
              {box => (
                <li
                  data-row={box.id}
                  onPointerEnter={() => s.setPointedPlacement(box.id)}
                  onFocusIn={() => s.setPointedPlacement(box.id)}
                  onFocusOut={() => s.setPointedPlacement(null)}
                >
                  <span class="hand-placements-name">
                    <Icon name="pin" size={12} />
                    <span>{box.title}</span>
                  </span>
                  <button
                    type="button"
                    class="hand-placements-release"
                    aria-label={`Release ${box.title}`}
                    onClick={() => release([box.id])}
                  >
                    Release
                  </button>
                </li>
              )}
            </For>
          </ul>
          <button
            type="button"
            class="button small hand-placements-all"
            onClick={() => release(list().map(b => b.id))}
          >
            Release all
          </button>
        </Show>
      </section>
    </Show>
  );
}
