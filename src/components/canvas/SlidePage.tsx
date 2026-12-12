import { createMemo, For, Show } from 'solid-js';
import { slideSvg, type SlidePart } from '../../dsl/slides';
import { useDiagramSession } from '../session-context';

/**
 * A deck page on the canvas: `under` draws the page and every block but the diagram, which the
 * canvas draws itself from its own scene; `over` draws the badges and the lines from text on top
 * of it. Both come from `slideSvg`, so the page is the one `draftably inspect` draws. A page with
 * no diagram, such as a poster's, draws whole under.
 */
export function SlidePage(props: { part: Exclude<SlidePart, 'whole'> }) {
  const s = useDiagramSession();
  const markup = createMemo(() => {
    const page = s.deckPage();
    if (!page) return '';
    if (!page.diagram && props.part === 'over') return '';
    const step = s.slideStep() ? s.slideStep() - 1 : undefined,
      part = page.diagram ? props.part : 'whole';
    return slideSvg(page.layout, '', step, undefined, part);
  });
  return (
    <Show when={s.deckPage()}>
      {page => (
        <g
          class="slide-page"
          data-slide-part={props.part}
          transform={`translate(${page().origin.x},${page().origin.y})`}
          pointer-events="none"
        >
          <Show when={props.part === 'under'}>
            <rect
              class="slide-page-edge"
              width={page().layout.page.w}
              height={page().layout.page.h}
            />
          </Show>
          {/* eslint-disable-next-line solid/no-innerhtml -- our own `slideSvg` markup */}
          <g innerHTML={markup()} />
        </g>
      )}
    </Show>
  );
}

/** A deck page's build steps over the canvas, as the state bar shows a diagram's states. */
export function StepBar() {
  const s = useDiagramSession();
  const steps = () => s.deckPage()?.layout.steps ?? [];
  const go = (k: number) => void s.showSlide(s.deckPage()!.name, k);
  return (
    <Show when={steps().length}>
      <nav class="state-bar" aria-label="Build steps">
        <button
          type="button"
          class="state-chip"
          aria-pressed={!s.slideStep()}
          onClick={() => go(0)}
        >
          All
        </button>
        <span class="state-bar-rule" />
        <For each={steps()}>
          {(step, i) => (
            <button
              type="button"
              class="state-chip"
              aria-pressed={s.slideStep() === i() + 1}
              onClick={() => go(i() + 1)}
            >
              {step.label || i() + 1}
            </button>
          )}
        </For>
      </nav>
    </Show>
  );
}
