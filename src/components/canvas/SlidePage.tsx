import { createMemo, For, Show } from 'solid-js';
import { slideSvg, type SlidePart } from '../../dsl/slides';
import { titleBand } from '../../state/session/deck';
import { useDiagramSession } from '../session-context';

/**
 * A deck page on the canvas: `under` draws the page and every block but the diagram, which the
 * canvas draws itself from its own scene; `over` draws the badges and the lines from text on top
 * of it. Both come from `slideSvg`, so the page is the one `draftably inspect` draws. A page with
 * no diagram draws whole under. On a print page the live panel's diagram is the canvas's, and the
 * other panels draw whole under it.
 */
/**
 * The pick for a block: its slide or panel and its id. Two panels of a page can use one block id,
 * and an id holds no space.
 */
export const blockPick = (slide: { id: string }, block: { id: string }) =>
  `${slide.id} ${block.id}`;

export function SlidePage(props: { part: Exclude<SlidePart, 'whole'> }) {
  const s = useDiagramSession();
  const markup = createMemo(() => {
    const page = s.deckPage();
    if (!page) return '';
    if (!page.diagram && props.part === 'over') return '';
    const step = s.slideStep() ? s.slideStep() - 1 : undefined,
      part = page.diagram ? props.part : 'whole';
    return slideSvg(page.layout, '', step, undefined, part, page.panel);
  });
  return (
    <Show when={s.deckPage()}>
      {page => (
        <g
          class="slide-page"
          data-slide-part={props.part}
          transform={`translate(${page().origin.x},${page().origin.y}) scale(${page().unit})`}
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
          <Show when={props.part === 'under'}>
            <BlockHits />
          </Show>
        </g>
      )}
    </Show>
  );
}

/**
 * The page's blocks as click targets: a click picks the block for the inspector, and the title
 * picks the slide's own settings. A print page's title band picks the deck's title and
 * subtitles. The diagram's boxes take their own clicks. On a print page, a click on a panel's
 * diagram that is not live makes it live, so its boxes take the next click.
 */
function BlockHits() {
  const s = useDiagramSession();
  const hits = createMemo(() => {
    const page = s.deckPage()!,
      l = page.layout,
      band = titleBand(l);
    // A print page's own title is the deck's; its panels are the sections a click picks.
    return [
      ...(band ? [{ id: 'deck:', ...band }] : []),
      ...(l.panels ? l.panels.map(p => p.layout) : [l]).flatMap(x => [
        ...(x.title
          ? [
              {
                id: `slide:${x.slide.id}`,
                x: x.title.x,
                y: x.title.y,
                w: x.title.layout.w,
                h: x.title.layout.h,
              },
            ]
          : []),
        ...x.blocks
          .filter(b => b.kind !== 'diagram' || (l.panels && x.name !== page.panel))
          .map(b => ({
            id: blockPick(x.slide, b),
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            ...(b.kind === 'diagram' ? { panel: x.name } : {}),
          })),
      ]),
    ];
  });
  return (
    <g class="slide-hits" pointer-events="all">
      <For each={hits()}>
        {hit => (
          <rect
            class="slide-hit"
            classList={{ picked: s.slideBlock() === hit.id }}
            data-block={hit.id}
            x={hit.x - 8}
            y={hit.y - 8}
            width={hit.w + 16}
            height={hit.h + 16}
            rx={6}
            onPointerDown={e => {
              e.stopPropagation();
              s.setSelection([]);
              if (hit.panel) void s.showSlide(hit.panel);
              else s.setSlideBlock(hit.id);
            }}
          />
        )}
      </For>
    </g>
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
