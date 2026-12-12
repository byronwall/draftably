import { createMemo, For, Index, Show } from 'solid-js';
import {
  BLOCK_SPECS,
  blockFields,
  replaceStatement,
  setSlide,
  slideFields,
  withFields,
  type BlockFields,
  type SlideFields,
} from '../dsl/slide-edits';
import type { Block } from '../dsl/slides';
import { readSource, type Statement } from '../dsl/syntax';
import { Field, fieldKeys, SelectField } from './controls';
import { useDiagramSession } from './session-context';

const KINDS: Record<Block['kind'], string> = {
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
 * On a deck, with no box selected: the slide's settings and its blocks, or the block picked on the
 * canvas. Each field writes one statement of the slide.
 */
export function SlideInspector() {
  const s = useDiagramSession();
  const layout = () => s.deckPage()?.layout;
  const slide = () => layout()?.slide;
  const block = () => {
    const id = s.slideBlock();
    return id && id !== 'slide' ? slide()?.blocks.find(b => b.id === id) : undefined;
  };
  return (
    <Show
      when={!layout()?.panels}
      fallback={<p class="inspector-note">A print page edits in the source for now.</p>}
    >
      <Show when={block()} fallback={<SlideSettings />}>
        {b => <BlockSettings block={b()} />}
      </Show>
    </Show>
  );
}

function SlideSettings() {
  const s = useDiagramSession();
  const slide = () => s.deckPage()!.layout.slide;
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
        <h3>Slide · {slide().id}</h3>
        <Line label="Title" value={fields().title} onCommit={title => set({ title })} />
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
      </section>
      <section class="inspector-section">
        <h3>Blocks on this slide</h3>
        <ul class="slide-blocks">
          <For each={slide().blocks}>
            {b => (
              <li>
                <button
                  type="button"
                  class="slide-block-row"
                  disabled={b.kind === 'diagram'}
                  onClick={() => s.setSlideBlock(b.id)}
                >
                  <span>{KINDS[b.kind]}</span>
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

function BlockSettings(props: { block: Block }) {
  const s = useDiagramSession();
  const spec = () => BLOCK_SPECS[props.block.kind];
  const statement = createMemo(() => {
    s.liveSource();
    const doc = readSource(s.currentSource());
    return doc.lines.find(
      (l): l is Statement =>
        l.kind === 'statement' && l.line === props.block.line && l.command === props.block.kind,
    );
  });
  const fields = () => (statement() ? blockFields(statement()!) : null);
  const set = (patch: (f: BlockFields) => BlockFields) => {
    const line = props.block.line;
    void s.editFile(
      f =>
        replaceStatement(f, line, props.block.kind, st => withFields(st, patch(blockFields(st)))),
      `Edit ${KINDS[props.block.kind].toLowerCase()}`,
    );
  };
  return (
    <section class="inspector-section">
      <h3>
        {KINDS[props.block.kind]} · {props.block.id}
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
      <button type="button" class="button" onClick={() => s.setSlideBlock('slide')}>
        Slide settings
      </button>
    </section>
  );
}
