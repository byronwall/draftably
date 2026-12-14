import { createEffect, createMemo, For, Show } from 'solid-js';
import { slideSvg } from '../dsl/slides';
import type { DeckPage } from '../state/session/deck';
import { useDiagramSession } from './session-context';

/**
 * The open deck's pages beside the canvas: number, picture, title and steps. A click shows a page;
 * PageDown and PageUp step through them from anywhere, the arrow keys here.
 */
export function SlidesPanel() {
  const s = useDiagramSession();
  const pages = () => s.deckView()?.pages ?? [];
  let list!: HTMLOListElement;
  // A print page's row keeps the panel that is live on it.
  const open = (page: DeckPage) =>
    s.deckPage()?.n !== page.n && void s.showSlide(page.name).then(shown => shown && s.fitView());
  // The shown page stays in view as PageDown walks the deck.
  createEffect(() => {
    const name = s.deckPage()?.name;
    if (name)
      list
        ?.querySelector(`[data-page="${CSS.escape(name)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
  });
  const onKey = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = s.slideFrom(by);
    if (!next) return;
    void s.showSlide(next.name).then(shown => shown && s.fitView());
    list.querySelector<HTMLElement>(`[data-page="${CSS.escape(next.name)}"]`)?.focus();
  };
  return (
    <ol ref={list} class="panel-scroll slides-list" aria-label="Slides" onKeyDown={onKey}>
      <For each={pages()}>
        {page => <SlideRow page={page} current={s.deckPage()?.n === page.n} onOpen={open} />}
      </For>
    </ol>
  );
}

function SlideRow(props: { page: DeckPage; current: boolean; onOpen: (page: DeckPage) => void }) {
  // A picture, not live markup: the canvas owns the page's ids, and a thumbnail needs no fonts.
  const thumb = createMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(slideSvg(props.page.layout))}`,
  );
  const l = () => props.page.layout;
  const print = () => !!l().panels;
  const continued = () => l().name.includes('~');
  const steps = () => l().steps.length;
  return (
    <li>
      <button
        type="button"
        class="slide-row"
        classList={{ current: props.current }}
        aria-current={props.current ? 'page' : undefined}
        data-page={props.page.name}
        onClick={() => props.onOpen(props.page)}
      >
        <span class="slide-row-n">{props.page.n}</span>
        <img
          class="slide-row-thumb"
          src={thumb()}
          alt=""
          style={{ 'aspect-ratio': `${l().page.w} / ${l().page.h}` }}
        />
        <span class="slide-row-text">
          <span class="slide-row-title">
            {print() ? `Page ${props.page.n}` : l().slide.title || l().slide.id}
          </span>
          <span class="slide-row-meta">
            {print() ? `${l().panels!.length} panels` : l().slide.id}
            <Show when={steps()}> · {steps()} steps</Show>
            <Show when={continued()}> · continued</Show>
          </span>
        </span>
      </button>
    </li>
  );
}
