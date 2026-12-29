import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js';
import type { Rect } from '../../model/types';
import { useDiagramSession } from '../session-context';
import { tip } from '../controls';
import '../hand-placements.css';

/** How long the bar and ghosts stay after Lay out again, and after the pointer leaves them. */
const SHOWN_MS = 6000;
const AFTER_LEAVE_MS = 2500;
const FADE_MS = 240;

/**
 * After Lay out again keeps boxes placed by hand: a bar that says so, and for each kept box a
 * dashed ghost where the layout alone would put it, joined to the box by a dotted leader. Clicking
 * a ghost releases that box. Also outlines the box the Arrange panel's list points at.
 */
export function KeptPlacements() {
  const s = useDiagramSession();
  const [hovered, setHovered] = createSignal(false);
  const [fading, setFading] = createSignal(false);
  let layer: HTMLDivElement | undefined;

  const screen = (r: Rect) => {
    const c = s.doc.camera;
    return { x: r.x * c.k + c.x, y: r.y * c.k + c.y, w: r.w * c.k, h: r.h * c.k };
  };
  const boxOf = (id: string) => {
    const r = s.sceneRects().get(id);
    return r ? screen(r) : null;
  };
  const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

  // Fade out after a while, unless the pointer is on the bar or a ghost. Ghosts arriving do not
  // restart the wait; a release from the bar does.
  const shown = createMemo(() => {
    const kept = s.keptPlacements();
    return kept && `${kept.revision}:${kept.released}`;
  });
  let touched = false;
  createEffect(
    on(shown, () => {
      touched = false;
    }),
  );
  createEffect(() => {
    setFading(false);
    if (!shown() || hovered()) return;
    let gone: number | undefined;
    const fade = window.setTimeout(
      () => {
        setFading(true);
        gone = window.setTimeout(() => s.dismissKept(), FADE_MS);
      },
      touched ? AFTER_LEAVE_MS : SHOWN_MS,
    );
    onCleanup(() => {
      clearTimeout(fade);
      clearTimeout(gone);
    });
  });

  // A click anywhere else ends them, as an edit does.
  const away = (e: PointerEvent) => {
    if (!s.keptPlacements()) return;
    if (layer && e.target instanceof Node && layer.contains(e.target)) return;
    s.dismissKept();
  };
  window.addEventListener('pointerdown', away, true);
  onCleanup(() => window.removeEventListener('pointerdown', away, true));

  // The canvas under the layer must not also take the press: it would select the box beneath.
  const hold = {
    onPointerDown: (e: PointerEvent) => e.stopPropagation(),
    onPointerEnter: () => setHovered(true),
    onPointerLeave: () => {
      touched = true;
      setHovered(false);
    },
    onFocusIn: () => setHovered(true),
    onFocusOut: () => setHovered(false),
  };

  return (
    <div class="kept-layer" ref={layer}>
      <Show when={s.pointedPlacement()}>
        {id => (
          <Show when={boxOf(id())}>
            {r => (
              <span
                class="kept-outline"
                style={{
                  left: `${r().x - 3}px`,
                  top: `${r().y - 3}px`,
                  width: `${r().w + 6}px`,
                  height: `${r().h + 6}px`,
                }}
              />
            )}
          </Show>
        )}
      </Show>
      <Show when={s.keptPlacements()}>
        {kept => (
          <div class="kept" classList={{ fading: fading() }}>
            <svg class="kept-leaders" width="100%" height="100%" aria-hidden="true">
              <For each={kept().ids}>
                {id => (
                  <Show when={kept().ghosts[id] && boxOf(id)}>
                    {box => {
                      const a = () => centre(screen(kept().ghosts[id])),
                        b = () => centre(box());
                      return <line x1={a().x} y1={a().y} x2={b().x} y2={b().y} />;
                    }}
                  </Show>
                )}
              </For>
            </svg>
            <For each={kept().ids}>
              {id => (
                <Show when={kept().ghosts[id]}>
                  {ghost => {
                    const r = () => screen(ghost());
                    const title = () => s.placementTitle(id);
                    return (
                      <button
                        type="button"
                        class="kept-ghost"
                        data-ghost={id}
                        aria-label={`Release ${title()}: move it here`}
                        style={{
                          left: `${r().x}px`,
                          top: `${r().y}px`,
                          width: `${r().w}px`,
                          height: `${r().h}px`,
                        }}
                        {...hold}
                        onClick={() => void s.releasePlacements([id], true)}
                      >
                        <span class="kept-ghost-name">{title()}</span>
                        <span class="kept-ghost-tip" role="tooltip">
                          Release: move it here
                        </span>
                      </button>
                    );
                  }}
                </Show>
              )}
            </For>
            <div class="kept-bar floating-bar" role="status" {...hold}>
              <span class="kept-bar-text">
                Kept <b>{kept().ids.length}</b> {kept().ids.length === 1 ? 'box' : 'boxes'} where
                you dragged {kept().ids.length === 1 ? 'it' : 'them'}
              </span>
              <button
                type="button"
                class="kept-link"
                {...tip('Also removes box sizes, group sizes, line sides and alignments')}
                onClick={() => void s.releaseAll(kept().scope)}
              >
                Release all
              </button>
              {/* In a preview, Discard takes a release back: file Undo cannot reach it. */}
              <Show when={kept().released && !s.layoutPreview()}>
                <button type="button" class="kept-link" onClick={() => void s.undoRelease()}>
                  Undo
                </button>
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
