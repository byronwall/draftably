import { createMemo, For, Index, Match, Show, Switch } from 'solid-js';
import {
  BLOCK_SPECS,
  blockFields,
  deckFields,
  replaceStatement,
  setDeck,
  setSlide,
  slideFields,
  withFields,
  type BlockFields,
  type DeckFields,
  type SlideFields,
} from '../dsl/slide-edits';
import type { Block, Slide } from '../dsl/slides';
import { readSource, type Statement } from '../dsl/syntax';
import { Field, fieldKeys, SelectField } from './controls';
import { blockCommand } from '../dsl/slide-blocks';
import { blockPick } from './canvas/SlidePage';
import { useDiagramSession } from './session-context';

const KINDS: Record<Block['kind'] | 'qr', string> = {
  qr: 'QR code',
  text: 'Text',
  stat: 'Stat',
  quote: 'Quote',
  table: 'Table',
  image: 'Image',
  diagram: 'Diagram',
};

const BUILD = [
  ['off', 'Off'],
  ['auto', 'Auto'],
  ['bullet', 'A step per bullet'],
  ['block', 'A step per block'],
] as const;
const ARRANGE = [
  ['auto', 'Auto'],
  ['row', 'Side by side'],
  ['column', 'Stacked'],
] as const;

const ATTR_NAMES: Record<string, string> = {
  color: 'Color',
  frame: 'Frame',
  delta: 'Change',
  by: 'By',
  src: 'File',
  fit: 'Fit',
  alt: 'Alt text',
};

/** One line of text that saves when it changes, as the inspector's other fields do. */
function Line(props: {
  label: string;
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <Field label={props.label}>
      <input
        value={props.value}
        placeholder={props.placeholder}
        onChange={e => props.onCommit(e.currentTarget.value)}
        onKeyDown={fieldKeys(() => props.value)}
      />
    </Field>
  );
}

/** Several lines that save when the field is left. */
function Lines(props: {
  label: string;
  hint?: string;
  value: string;
  rows: number;
  onCommit: (v: string) => void;
  mono?: boolean;
}) {
  return (
    <Field label={props.label} hint={props.hint}>
      <textarea
        class={props.mono ? 'slide-body' : undefined}
        rows={props.rows}
        value={props.value}
        onChange={e => props.onCommit(e.currentTarget.value)}
        onKeyDown={e => e.key === 'Escape' && fieldKeys(() => props.value)(e)}
      />
    </Field>
  );
}

/**
 * On a deck, with no box selected: the block picked on the canvas, or a slide's settings and its
 * blocks. On a print page the panels are the sections: a panel's title picks it. Each field
 * writes one statement of the deck.
 */
export function SlideInspector() {
  const s = useDiagramSession();
  // The slides this page draws: the slide itself, or a print page's panels.
  const slides = (): Slide[] => {
    const l = s.deckPage()?.layout;
    return !l ? [] : l.panels ? l.panels.map(p => p.layout.slide) : [l.slide];
  };
  const picked = () => {
    const id = s.slideBlock() ?? '';
    if (id.startsWith('slide:')) return { slide: slides().find(x => `slide:${x.id}` === id) };
    for (const slide of slides()) {
      const block = slide.blocks.find(b => blockPick(slide, b) === id);
      if (block) return { slide, block };
    }
    return {};
  };
  return (
    <Switch fallback={<PageSummary slides={slides()} />}>
      <Match when={s.slideBlock() === 'deck:'}>
        <DeckSettings />
      </Match>
      <Match when={picked().block}>
        {b => <BlockSettings block={b()} owner={picked().slide!} />}
      </Match>
      <Match when={picked().slide ?? (!s.deckPage()?.layout.panels && slides()[0])}>
        {slide => <SlideSettings slide={slide()} panel={!!s.deckPage()?.layout.panels} />}
      </Match>
    </Switch>
  );
}

/** A print page with nothing picked: its panels, each a click away. */
function PageSummary(props: { slides: Slide[] }) {
  const s = useDiagramSession();
  return (
    <section class="inspector-section">
      <h3>Panels on this page</h3>
      <ul class="slide-blocks">
        <For each={props.slides}>
          {p => (
            <li>
              <button
                type="button"
                class="slide-block-row"
                onClick={() => s.setSlideBlock(`slide:${p.id}`)}
              >
                <span>{p.title}</span>
                <small>{p.id}</small>
              </button>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}

/** A print page's title band: the deck's title and the subtitle lines under it. */
function DeckSettings() {
  const s = useDiagramSession();
  const fields = createMemo(() => {
    s.liveSource();
    return deckFields(s.currentSource());
  });
  const set = (patch: Partial<DeckFields>) =>
    void s.editFile(f => setDeck(f, { ...deckFields(f), ...patch }), 'Edit title');
  return (
    <section class="inspector-section">
      <h3>Title band</h3>
      <Line label="Title" value={fields().title} onCommit={title => set({ title })} />
      <Lines
        label="Subtitles"
        hint="Up to three, one per line"
        rows={3}
        value={fields().subtitles}
        onCommit={subtitles => set({ subtitles })}
      />
    </section>
  );
}

/** A slide's settings; a panel has only its title, since steps and notes are for slides. */
function SlideSettings(props: { slide: Slide; panel: boolean }) {
  const s = useDiagramSession();
  const slide = () => props.slide;
  const fields = createMemo(() => {
    s.liveSource();
    return slideFields(s.currentSource(), slide().line);
  });
  const set = (patch: Partial<SlideFields>) => {
    const line = slide().line;
    void s.editFile(f => setSlide(f, line, { ...slideFields(f, line), ...patch }), 'Edit slide');
  };
  return (
    <>
      <section class="inspector-section">
        <h3>
          {props.panel ? 'Panel' : 'Slide'} · {slide().id}
        </h3>
        <Line label="Title" value={fields().title} onCommit={title => set({ title })} />
        <Show when={!props.panel}>
          <Line
            label="Subtitle"
            value={fields().subtitle}
            placeholder="No subtitle"
            onCommit={subtitle => set({ subtitle })}
          />
          <div class="slide-fields">
            {/* State lines name the steps, and a build line beside them is an error. */}
            <Show
              when={!slide().states.length}
              fallback={
                <Field label="Steps" hint="state lines">
                  <select disabled>
                    <option>{slide().states.length} named in Source</option>
                  </select>
                </Field>
              }
            >
              <SelectField
                label="Steps"
                value={fields().build}
                options={BUILD}
                onChange={build => set({ build })}
              />
            </Show>
            <SelectField
              label="Arrangement"
              value={fields().arrange}
              options={ARRANGE}
              onChange={arrange => set({ arrange })}
            />
          </div>
          <Lines
            label="Speaker notes"
            hint="One per line"
            rows={3}
            value={fields().notes}
            onCommit={notes => set({ notes })}
          />
        </Show>
      </section>
      <section class="inspector-section">
        <h3>Blocks on this {props.panel ? 'panel' : 'slide'}</h3>
        <ul class="slide-blocks">
          <For each={slide().blocks}>
            {b => (
              <li>
                <button
                  type="button"
                  class="slide-block-row"
                  disabled={b.kind === 'diagram'}
                  onClick={() => s.setSlideBlock(blockPick(slide(), b))}
                >
                  <span>{KINDS[blockCommand(b)]}</span>
                  <small>{b.id}</small>
                </button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </>
  );
}

function BlockSettings(props: { block: Block; owner: Slide }) {
  const s = useDiagramSession();
  const command = () => blockCommand(props.block);
  const spec = () => BLOCK_SPECS[command()];
  const statement = createMemo(() => {
    s.liveSource();
    const doc = readSource(s.currentSource());
    return doc.lines.find(
      (l): l is Statement =>
        l.kind === 'statement' && l.line === props.block.line && l.command === command(),
    );
  });
  const fields = () => (statement() ? blockFields(statement()!) : null);
  const set = (patch: (f: BlockFields) => BlockFields) => {
    const line = props.block.line;
    void s.editFile(
      f => replaceStatement(f, line, command(), st => withFields(st, patch(blockFields(st)))),
      `Edit ${KINDS[command()].toLowerCase()}`,
    );
  };
  return (
    <section class="inspector-section">
      <h3>
        {KINDS[command()]} · {props.block.id}
      </h3>
      <Show when={fields()}>
        {f => (
          <>
            <Index each={spec().words}>
              {(name, i) => (
                <Line
                  label={name()}
                  value={f().words[i] ?? ''}
                  placeholder={i >= spec().required ? `No ${name().toLowerCase()}` : undefined}
                  onCommit={v =>
                    set(was => {
                      const words = [...was.words];
                      words[i] = v.trim();
                      return { ...was, words: Array.from(words, w => w ?? '') };
                    })
                  }
                />
              )}
            </Index>
            <Show when={spec().body && f().body !== undefined}>
              <Lines
                label={spec().body!}
                hint="Markdown"
                rows={8}
                mono
                value={f().body!}
                onCommit={body => set(was => ({ ...was, body }))}
              />
            </Show>
            <div class="slide-fields">
              <For each={spec().attrs}>
                {k => (
                  <Line
                    label={ATTR_NAMES[k] ?? k}
                    value={f().attrs[k] ?? ''}
                    placeholder="None"
                    onCommit={v => set(was => ({ ...was, attrs: { ...was.attrs, [k]: v } }))}
                  />
                )}
              </For>
            </div>
          </>
        )}
      </Show>
      <button
        type="button"
        class="button"
        onClick={() => s.setSlideBlock(`slide:${props.owner.id}`)}
      >
        {s.deckPage()?.layout.panels ? 'Panel settings' : 'Slide settings'}
      </button>
    </section>
  );
}
