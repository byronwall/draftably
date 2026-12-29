import { createMemo, createSignal, For, Show } from 'solid-js';
import { Icon } from './Icon';
import { useDiagramSession } from './session-context';
import './hand-placements.css';

/**
 * The Arrange panel's list of boxes placed by hand in its scope, each with Release, and Release all
 * for everything set by hand there, sizes and line sides included. Pointing at a row outlines that
 * box on the canvas. After a release the section keeps its height until the
 * pointer leaves it, so the rows and controls under the pointer do not move.
 */
export function HandPlacements() {
  const s = useDiagramSession();
  const list = () => s.placedHere();
  const handSet = createMemo(() => s.handSet());
  const [held, setHeld] = createSignal<number | null>(null);
  let section: HTMLElement | undefined;

  const keepHeight = () => {
    if (section) setHeld(section.getBoundingClientRect().height);
  };
  const release = (ids: string[]) => {
    keepHeight();
    void s.releasePlacements(ids);
  };
  const leave = () => {
    setHeld(null);
    s.setPointedPlacement(null);
  };

  return (
    <Show when={handSet() || held()}>
      <section
        class="hand-placements"
        ref={section}
        style={{ 'min-height': held() ? `${held()}px` : undefined }}
        onPointerLeave={leave}
        aria-label="Set by hand"
      >
        <Show
          when={handSet()}
          fallback={<p class="hand-placements-why">Released. The layout places every box now.</p>}
        >
          <Show when={list().length}>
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
          </Show>
          <p class="hand-placements-why">Release all removes {handSet()}.</p>
          <button
            type="button"
            class="button small hand-placements-all"
            onClick={() => {
              keepHeight();
              void s.releaseAll();
            }}
          >
            Release all
          </button>
        </Show>
      </section>
    </Show>
  );
}
