import { createEffect, createSignal, For, Match, on, Show, Switch, type JSX } from 'solid-js';
import { toast } from '../state/toast';
import * as edits from '../model/edits';
import {
  ancestors,
  cellsBandOf,
  descendants,
  findEdge,
  findGroup,
  findNode,
  findObject,
  isCell,
  isGroup,
  onTimeline,
  styleOf,
} from '../model/graph';
import { nodeLabel } from '../model/labels';
import {
  groupShadeFor,
  NODE_SHADE,
  resolveAppearance,
  shadesOf,
  swatchFor,
  type Shade,
} from '../model/appearance';
import { drawnHead, MARKERS, tailOf } from '../model/markers';
import { DSL_SHAPES, type Hint } from '../dsl/syntax';
import { NODE_ICONS, SHAPE_LABELS, SHAPES } from '../model/styles';
import type {
  ColorKey,
  Diagram,
  DiagramGroup,
  DiagramNode,
  IntentRole,
  LabelMode,
  PortSide,
  ShapeKind,
} from '../model/types';
import { IconPicker } from './IconPicker';
import { QrField } from './QrField';
import {
  commandEnabled,
  commands,
  runCommand,
  type Command,
  type CommandId,
} from '../state/commands';
import {
  parseTextId,
  removeText,
  setTextValue,
  TEXT_NAMES,
  textValue,
} from '../state/session/canvas-text';
import { NOTE_SIDES, noteSide, type Note } from '../model/note';
import { labelFocus, setRightTab } from '../state/ui';
import {
  Checkbox,
  Disclosure,
  Field,
  fieldKeys,
  IconButton,
  NumberField,
  SelectField,
  TextField,
  tip,
} from './controls';
import { CommandButton as IconCommand } from './CommandButton';
import { describeLink } from '../state/links';
import { openLink } from '../state/open-link';
import { openFrom } from './Menus';
import { useDiagramSession } from './session-context';
import { SlideInspector } from './SlideInspector';

/** Properties of the selection, or diagram-wide preferences when nothing is selected. */
export function Inspector() {
  const s = useDiagramSession();
  const ids = () => s.selectedIds();
  return (
    <fieldset class="panel-scroll inspector" disabled={s.timelineOpen()}>
      <Switch fallback={s.deckPage() ? <SlideInspector /> : <NothingSelected />}>
        <Match when={s.selectedText()}>{id => <TextInspector id={id()} />}</Match>
        <Match when={ids().length > 1}>
          <MultipleSelected count={ids().length} />
        </Match>
        <Match when={ids().length === 1 && findEdge(s.doc, ids()[0]) && ids()[0]}>
          {id => <EdgeInspector id={id()} />}
        </Match>
        <Match when={ids().length === 1 && findObject(s.doc, ids()[0]) && ids()[0]}>
          {id => <ObjectInspector id={id()} />}
        </Match>
      </Switch>
    </fieldset>
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Section(props: { title?: string; children: JSX.Element }) {
  return (
    <section class="inspector-section">
      <Show when={props.title}>
        <h3>{props.title}</h3>
      </Show>
      {props.children}
    </section>
  );
}

function Heading(props: { title: string }) {
  return (
    <div class="inspector-heading">
      <strong>{props.title}</strong>
    </div>
  );
}

function CommandButton(props: { command: CommandId; children: JSX.Element; class?: string }) {
  return (
    <button
      type="button"
      class={`button ${props.class ?? ''}`}
      onClick={() => runCommand(props.command)}
    >
      {props.children}
    </button>
  );
}

/** Color families in the diagram's theme, plus `auto` for the theme's default surface. */
function Swatches(props: {
  selected?: ColorKey;
  shade?: Shade;
  group?: boolean;
  /** The color is the theme's or the container's, not the object's own. */
  inherited?: boolean;
}) {
  const s = useDiagramSession();
  const look = () => resolveAppearance(s.doc.appearance);
  const families = () =>
    ['auto', ...look().families.keys()].filter(f => f === 'auto' || shadesOf(look(), f).length);
  // An object that takes its container's color shows Auto as chosen, not the family it inherits.
  const chosen = () => (props.inherited ? 'auto' : props.selected);
  const preview = (family: string) =>
    family === 'auto'
      ? swatchFor(look(), 'auto', undefined, props.group ? 'group' : 'node')
      : swatchFor(
          look(),
          family,
          shadesOf(look(), family).includes(NODE_SHADE)
            ? NODE_SHADE
            : shadesOf(look(), family).at(-1),
        );
  return (
    <div class="color-picker">
      <div class="swatches" role="group" aria-label="Color family">
        <For each={families()}>
          {key => (
            <button
              type="button"
              classList={{ selected: chosen() === key, auto: key === 'auto' }}
              aria-label={key === 'auto' ? 'Auto' : key}
              aria-pressed={chosen() === key}
              {...tip(
                key === 'auto' ? 'Auto' : capitalize(key),
                undefined,
                key === 'auto' ? 'Follows the container, or the theme' : undefined,
              )}
              style={{ background: preview(key).fill, 'border-color': preview(key).stroke }}
              onClick={() => s.setColor(key)}
            />
          )}
        </For>
      </div>
      {/* The shade row keeps its room, so picking a family moves nothing below it. */}
      <div class="shades-slot">
        <Show
          when={chosen() && chosen() !== 'auto'}
          fallback={<p class="hint">Auto follows the container, or the theme.</p>}
        >
          <ShadePicker family={props.selected!} shade={props.shade} group={props.group} />
        </Show>
      </div>
    </div>
  );
}

/** Numeric shades of a family, light to dark; the object's default shade is marked. */
function ShadePicker(props: { family: string; shade?: Shade; group?: boolean }) {
  const s = useDiagramSession();
  const look = () => resolveAppearance(s.doc.appearance);
  const fallback = () => (props.group ? groupShadeFor(look().dark) : NODE_SHADE);
  const current = () => props.shade ?? fallback();
  return (
    <div class="shades" role="radiogroup" aria-label={`${props.family} shade`}>
      <For each={shadesOf(look(), props.family)}>
        {shade => {
          const swatch = () => swatchFor(look(), props.family, shade);
          return (
            <button
              type="button"
              role="radio"
              aria-checked={current() === shade}
              classList={{ selected: current() === shade }}
              {...tip(
                `${capitalize(props.family)} ${shade}`,
                undefined,
                shade === fallback() ? 'Default shade' : undefined,
              )}
              style={{ background: swatch().fill, color: swatch().ink }}
              onClick={() => s.setShade(shade === fallback() ? undefined : shade)}
            >
              {shade}
            </button>
          );
        }}
      </For>
    </div>
  );
}

const NOTE_SIDE_OPTIONS = NOTE_SIDES.map(s => [s, capitalize(s)] as const);

/** A title, note, legend row or phase label: its words, and for a note where it sits. */
function TextInspector(props: { id: string }) {
  const s = useDiagramSession();
  const kind = () => parseTextId(props.id)!.kind;
  const value = () => textValue(s.doc, props.id);
  const note = () =>
    kind() === 'note' ? s.doc.appearance.notes?.[Number(parseTextId(props.id)!.key)] : undefined;
  const setNote = (label: string, fn: (n: Note) => void) =>
    s.transact(label, d => fn(d.appearance.notes![Number(parseTextId(props.id)!.key)]));
  return (
    <Show when={value() !== undefined} fallback={<NothingSelected />}>
      <Heading title={capitalize(TEXT_NAMES[kind()])} />
      <Section>
        <TextField
          label="Text"
          value={value()!}
          onCommit={v => {
            s.transact(`Edit ${TEXT_NAMES[kind()]}`, d => setTextValue(d, props.id, v.trim()));
            if (!v.trim()) s.clearSelection();
          }}
        />
        <Show when={note()?.near}>
          {near => (
            <SelectField
              label={`Beside ${findObject(s.doc, near())?.title ?? findEdge(s.doc, near())?.label ?? near()}`}
              value={noteSide(s.doc, note()!)}
              options={NOTE_SIDE_OPTIONS}
              onChange={v => setNote('Move note', n => void (n.side = v))}
            />
          )}
        </Show>
        <p class="hint">
          Double-click it on the canvas to edit in place.
          {kind() === 'note'
            ? ' Drag it beside another shape, container or message to move it.'
            : ''}
        </p>
      </Section>
      <Show when={kind() === 'note' || kind() === 'footnote' || kind() === 'legend'}>
        <Section>
          <button
            type="button"
            class="button"
            onClick={() => {
              s.transact(`Delete ${TEXT_NAMES[kind()]}`, d => removeText(d, props.id));
              s.clearSelection();
            }}
          >
            Delete {TEXT_NAMES[kind()]}
          </button>
        </Section>
      </Show>
      {/* A phase needs its label, so the phase goes as a whole and its messages stay. */}
      <Show when={kind() === 'phase'}>
        <Section>
          <button
            type="button"
            class="button"
            onClick={() => {
              s.transact('Delete phase', d => edits.removePhase(d, parseTextId(props.id)!.key));
              s.clearSelection();
            }}
          >
            Delete phase
          </button>
          <p class="hint">Its messages stay where they are.</p>
        </Section>
      </Show>
    </Show>
  );
}

const ADD_TEXT_COMMANDS: Array<[CommandId, string]> = [
  ['add-footnote', 'Footnote'],
  ['add-legend-row', 'Legend row'],
];

const DIAGRAM_TEXTS = [
  ['@title', 'Title'],
  ['@subtitle', 'Subtitle'],
] as const;

function LegendPicture() {
  const s = useDiagramSession();
  let input!: HTMLInputElement;
  let fileSession: ReturnType<typeof s.fileSession>;
  async function insert(file: File) {
    const current = fileSession;
    try {
      const { readPicture } = await import('../state/files');
      const { data } = await readPicture(file, 64);
      if (
        !s.fileMode() ||
        current !== s.fileSession() ||
        current !== s.shownFile() ||
        s.fileBlocked()
      )
        return toast('Check the open file before adding an image.');
      s.addImageKey(data);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not read image.');
    }
  }
  return (
    <>
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        ref={input}
        onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void insert(file);
        }}
      />
      <button
        class="button"
        type="button"
        onClick={() => {
          fileSession = s.fileSession();
          input.click();
        }}
      >
        Legend image
      </button>
    </>
  );
}

function NothingSelected() {
  const s = useDiagramSession();
  return (
    <>
      {/* The title and subtitle are lines of the file, edited as the canvas does. */}
      <Show when={s.fileMode()}>
        <Section title="Diagram">
          <For each={DIAGRAM_TEXTS}>
            {([id, label]) => (
              <TextField
                label={label}
                value={textValue(s.doc, id) ?? ''}
                onCommit={v =>
                  s.transact(`Edit ${TEXT_NAMES[parseTextId(id)!.kind]}`, d =>
                    setTextValue(d, id, v.trim()),
                  )
                }
              />
            )}
          </For>
        </Section>
        <Section title="Layout and theme">
          <div class="fields-2">
            <button type="button" class="button" onClick={openArrange}>
              Arrange…
            </button>
            <button
              type="button"
              class="button"
              onClick={openFrom('appearance', '[aria-label="Appearance"]')}
            >
              Appearance…
            </button>
          </div>
        </Section>
      </Show>
      <p class="hint">Select a shape, connection or container to edit it or add a note.</p>
      <Show when={s.doc.layout.intent.start || s.doc.layout.intent.end}>
        <IntentSummary />
      </Show>
      {/* The file's layout line holds the switch, so only a file can change it. */}
      <Show when={s.doc.layout.sequence && s.fileMode()}>
        <Section title="Sequence">
          <Checkbox
            label="Activation bars"
            checked={!!s.doc.layout.sequence?.bars}
            onChange={v => s.transact('Edit activation bars', d => edits.setActivations(d, v))}
          />
          <p class="hint">A bar runs from each call to the reply that answers it.</p>
        </Section>
      </Show>
      {/* Notes, footnotes and legend rows are lines of the file. */}
      <Show when={s.fileMode()}>
        <Section title="Add to diagram">
          <div class="fields-2">
            <For each={ADD_TEXT_COMMANDS}>
              {([command, label]) => (
                <button
                  type="button"
                  class="button"
                  disabled={!commandEnabled(command)}
                  title={
                    (commands[command] as Command).blocked?.() ??
                    (commands[command] as Command).hint
                  }
                  onClick={() => runCommand(command)}
                >
                  {label}
                </button>
              )}
            </For>
            <LegendPicture />
          </div>
        </Section>
      </Show>
      <Section>
        {/* Editor preferences, which belong to the session and not to the drawing. */}
        <Checkbox
          label="Snap to nearby shapes"
          checked={s.doc.settings.snap}
          onChange={v => s.mutate(d => void (d.settings.snap = v))}
        />
        <Checkbox
          label="Show manual position badges"
          checked={s.doc.settings.showManual}
          onChange={v => s.mutate(d => void (d.settings.showManual = v))}
        />
      </Section>
    </>
  );
}

const ALIGN_COMMANDS: CommandId[] = [
  'align-left',
  'align-center',
  'align-top',
  'align-middle',
  'distribute-x',
  'distribute-y',
];

function MultipleSelected(props: { count: number }) {
  const s = useDiagramSession();
  return (
    <>
      <Heading title={`${props.count} selected`} />
      <Section>
        <Show when={!s.doc.layout.sequence}>
          <div class="align-row" role="group" aria-label="Align and distribute">
            <For each={ALIGN_COMMANDS}>{command => <IconCommand command={command} />}</For>
          </div>
        </Show>
        <div class="fields-2">
          <CommandButton command="group">Wrap container</CommandButton>
          <CommandButton command="duplicate">Duplicate</CommandButton>
          <Show when={!s.doc.layout.sequence}>
            <CommandButton command="pin">Pin</CommandButton>
          </Show>
          <CommandButton command="layout">Tidy</CommandButton>
          <Show when={s.doc.layout.sequence && s.fileMode()}>
            <CommandButton command="group-phase">Group as phase</CommandButton>
          </Show>
        </div>
      </Section>
      <Section title="Color">
        <Swatches
          selected={styleOf(s.doc, s.selectedIds()[0]).color}
          shade={styleOf(s.doc, s.selectedIds()[0]).shade}
        />
      </Section>
      <CommandButton command="delete" class="danger ghost full">
        Delete selection
      </CommandButton>
    </>
  );
}

const SIDE_OPTIONS = (['auto', 'left', 'right', 'top', 'bottom'] as PortSide[]).map(
  side => [side, capitalize(side)] as const,
);

/** Auto names the side the layout picked, so the choice reads without a note. */
const sideOptions = (picked?: string) =>
  SIDE_OPTIONS.map(([side, text]) =>
    side === 'auto' && picked ? ([side, `Auto (${picked})`] as const) : ([side, text] as const),
  );

const MARKER_OPTIONS = MARKERS.map(m => [m, capitalize(m.replace('-', ' '))] as const);

/** What a sequence message can be. An action is work one participant does, so it has one end. */
const KIND_OPTIONS = [
  ['', 'Not set'],
  ['interaction', 'Message'],
  ['call', 'Call: the sender waits'],
  ['send', 'Send: the sender does not wait'],
  ['reply', 'Reply'],
  ['outcome', 'Result shown'],
] as const;
const SELF_KIND_OPTIONS = [...KIND_OPTIONS, ['action', 'Local action']] as const;

function EdgeInspector(props: { id: string }) {
  const s = useDiagramSession();
  const edge = () => findEdge(s.doc, props.id)!;
  const cfg = () => s.doc.layout.edges[props.id] || {};
  // `icon=` is drawn in a routed line's label; a message and a timeline's link take none.
  const iconable = () =>
    cfg().row === undefined &&
    !!edge().label &&
    !edge().inferred &&
    !s.doc.layout.timelines?.some(t => t.edges.includes(props.id));
  const route = () => s.routesById().get(props.id);
  const [changeOpen, setChangeOpen] = createSignal(false);
  const [iconOpen, setIconOpen] = createSignal(false);
  // A message just added is named next: the caret goes to its label, with the label selected.
  // The file draws again a moment later and sets the field once more, so select it then too.
  let label: HTMLInputElement | undefined;
  createEffect(
    on(
      labelFocus,
      () => {
        const select = () => {
          if (!label) return;
          const untouched = label.value === edge()?.label;
          label.focus();
          if (untouched) label.select();
        };
        setTimeout(select, 0);
        setTimeout(() => document.activeElement === label && select(), 400);
      },
      { defer: true },
    ),
  );
  return (
    <>
      <Heading title="Connection" />
      <Section>
        <TextField
          ref={el => (label = el)}
          // In a sequence, Enter hands the keys back to the canvas, so Tab adds the next message.
          onEnter={cfg().row !== undefined ? () => s.focusCanvas() : undefined}
          label="Label"
          value={edge().label}
          onCommit={v => s.transact('Edit label', d => edits.setEdgeLabel(d, props.id, v))}
        />
        <Show when={cfg().row !== undefined}>
          <SelectField
            label="Kind"
            value={edge().message ?? ''}
            options={edge().from === edge().to ? SELF_KIND_OPTIONS : KIND_OPTIONS}
            onChange={v =>
              s.transact('Edit kind', d => edits.setMessage(d, props.id, v || undefined))
            }
          />
          <Show when={edge().message === 'reply'}>
            <SelectField
              label="Reply to"
              value={edge().replyTo ?? ''}
              options={[
                ['', 'Not set'] as const,
                ...edits
                  .replyTargets(s.doc, props.id)
                  .map(e => [e.id, e.label ? `${e.id}: ${e.label}` : e.id] as const),
              ]}
              onChange={v =>
                s.transact('Edit reply', d => edits.setReplyTo(d, props.id, v || undefined))
              }
            />
          </Show>
        </Show>
        <Show when={!edge().message}>
          <Checkbox
            label="Directed"
            checked={edge().directed}
            onChange={v =>
              s.transact('Edit directed', d => edits.setEdge(d, props.id, { directed: v }))
            }
          />
          <Checkbox
            label="Dashed"
            checked={edge().dashed}
            onChange={v =>
              s.transact('Edit dashed', d => edits.setEdge(d, props.id, { dashed: v }))
            }
          />
        </Show>
        <Show when={!s.fileMode()}>
          <Checkbox
            label="Emphasis"
            checked={edge().emphasis}
            onChange={v =>
              s.transact('Edit emphasis', d => edits.setEdge(d, props.id, { emphasis: v }))
            }
          />
        </Show>
        <Show when={s.fileMode() && iconable()}>
          <Disclosure
            title="Icon"
            summary={edge().icon ?? 'None'}
            open={iconOpen()}
            onToggle={setIconOpen}
          >
            <IconPicker
              icon={edge().icon}
              node={false}
              label={edge().label}
              onChange={icon => s.transact('Edit icon', d => edits.setIcon(d, props.id, icon))}
            />
          </Disclosure>
        </Show>
        <Show when={s.fileMode()}>
          <Show when={cfg().row === undefined}>
            <Checkbox
              label="Ranks the layout"
              checked={edge().constraint !== false}
              onChange={v =>
                s.transact('Edit constraint', d =>
                  edits.setEdge(d, props.id, { constraint: v ? undefined : false }),
                )
              }
            />
          </Show>
          <Show when={edge().message !== 'action' && !edge().inferred}>
            <Disclosure
              title="Change"
              summary={capitalize(edge().status ?? 'none')}
              open={changeOpen()}
              onToggle={setChangeOpen}
            >
              <ChangeFields id={props.id} />
            </Disclosure>
          </Show>
        </Show>
      </Section>
      <Show when={!edge().message}>
        <Section title="Ends">
          <div class="fields-2">
            <SelectField
              label="Tail"
              value={tailOf(edge())}
              options={MARKER_OPTIONS}
              disabled={!edge().directed}
              onChange={v => s.transact('Edit tail', d => edits.setEdge(d, props.id, { tail: v }))}
            />
            <SelectField
              label="Head"
              value={drawnHead(
                resolveAppearance(s.doc.appearance),
                edge(),
                cfg().row !== undefined,
              )}
              options={MARKER_OPTIONS}
              disabled={!edge().directed}
              onChange={v => s.transact('Edit head', d => edits.setEdge(d, props.id, { head: v }))}
            />
          </div>
        </Section>
      </Show>
      <Section title={cfg().row === undefined ? 'Where it attaches' : undefined}>
        <Show when={cfg().row === undefined}>
          {/* Auto says which side the layout picked, so the choice reads without a note. */}
          <div class="fields-2">
            <SelectField
              label="Leaves from"
              value={cfg().fromSide || 'auto'}
              options={sideOptions(route()?.fromSide)}
              onChange={v =>
                s.transact('Edit fromSide', d => edits.setEdgeLayout(d, props.id, { fromSide: v }))
              }
            />
            <SelectField
              label="Enters at"
              value={cfg().toSide || 'auto'}
              options={sideOptions(route()?.toSide)}
              onChange={v =>
                s.transact('Edit toSide', d => edits.setEdgeLayout(d, props.id, { toSide: v }))
              }
            />
          </div>
        </Show>
        <div class="fields-2">
          <CommandButton command="reverse-edge">Reverse</CommandButton>
          <Show when={cfg().row === undefined}>
            <CommandButton command="auto-ports">Use auto ports</CommandButton>
          </Show>
          <Show
            when={cfg().row !== undefined}
            fallback={<CommandButton command="insert-step">Insert step · Tab</CommandButton>}
          >
            <CommandButton command="insert-event-before">Insert before</CommandButton>
            <CommandButton command="insert-event-after">Insert after</CommandButton>
            <CommandButton command="move-event-up">Move up</CommandButton>
            <CommandButton command="move-event-down">Move down</CommandButton>
            <CommandButton command="group-phase">Group as phase</CommandButton>
          </Show>
          <Show when={!s.fileMode()}>
            <CommandButton command="reset-route">Reset bends</CommandButton>
          </Show>
          <NoteButton />
        </div>
        <Show when={cfg().row !== undefined}>
          <p class="hint">
            Tab and Shift Tab insert a message. Alt with ↑ or ↓ moves this one, or drag it up or
            down. Shift-click more messages to group them as a phase.
          </p>
        </Show>
        <Show when={!s.fileMode()}>
          <p class="hint">
            Double-click a line to add a bend. Double-click a bend to remove it. Alt-drag a label to
            move it.
          </p>
        </Show>
      </Section>
      <CommandButton command="delete" class="danger ghost full">
        Delete connection
      </CommandButton>
    </>
  );
}

const STATUS_OPTIONS = [
  ['same', 'None'],
  ['added', 'Added'],
  ['removed', 'Removed'],
  ['changed', 'Changed'],
  ['context', 'Shown for context'],
] as const;

/** The stack badge: a number from 2 up, or a short word such as `N`; empty is none. */
function UnitFields(props: { id: string }) {
  const s = useDiagramSession();
  const n = () => findNode(s.doc, props.id)!;
  const u = () => n().units;
  const [open, setOpen] = createSignal(false);
  type Style = import('../dsl/units').UnitStyle;
  const patch = (values: Parameters<typeof edits.setObjectField>[2]) =>
    s.transact('Edit units', d => edits.setObjectField(d, props.id, values));
  const update = (values: Partial<Style>) => {
    const id = props.id,
      base = { ...u() },
      keys = Object.keys(values) as (keyof Style)[];
    s.whenDrawn(() => {
      const now = findNode(s.doc, id)?.units;
      if (!now || keys.some(k => now[k] !== base[k]))
        return toast('These units changed. Check the current values and try again.');
      s.transact('Edit units', d => edits.setObjectField(d, id, { units: { ...now, ...values } }));
    });
  };
  const derived = () => n().overflowOf || n().freeOf;
  const role = () =>
    !u()
      ? 'badge'
      : n().on
        ? 'on:' + n().on
        : n().freeOf
          ? 'free:' + n().freeOf
          : n().overflowOf
            ? 'overflow:' + n().overflowOf
            : 'grid';
  const choices = () => {
    const opts: [string, string][] = [
      ['badge', 'Count badge'],
      ['grid', 'Unit grid'],
    ];
    const nodes = s.doc.graph.nodes;
    if (n().chart?.resource) return opts.slice(1);
    if (typeof n().count === 'string') return opts.slice(0, 1);
    const queued = (id: string) => nodes.some(x => x.id !== props.id && x.overflowOf === id);
    if (
      n().on &&
      !nodes.some(x => x.id !== props.id && x.on === n().on) &&
      nodes.some(x => x.overflowOf === n().on || x.freeOf === n().on)
    )
      return [[role(), 'On ' + findNode(s.doc, n().on!)?.title] as [string, string]];

    const keepOccupant = queued(props.id);
    if (keepOccupant) opts.length = 0;
    for (const other of s.doc.graph.nodes) {
      if (
        other.id === props.id ||
        other.overflowOf ||
        other.freeOf ||
        other.qr ||
        other.icon ||
        styleOf(s.doc, other.id).shape !== 'box'
      )
        continue;
      if (
        !other.on &&
        other.parentId === n().parentId &&
        !other.units?.icon &&
        (!keepOccupant || !queued(other.id))
      )
        opts.push(['on:' + other.id, 'On ' + other.title]);
      if (keepOccupant || n().wasCount !== undefined) continue;
      const conflict = other.on
        ? queued(other.on)
        : nodes.some(x => x.on === other.id && queued(x.id));
      if ((other.chart?.resource || other.on) && !queued(other.id) && !conflict)
        opts.push(['overflow:' + other.id, 'Overflow of ' + other.title]);
      if (other.chart?.resource) opts.push(['free:' + other.id, 'Free on ' + other.title]);
    }
    return opts;
  };
  const choose = (value: string) => {
    const target = props.id,
      previous = role();
    s.whenDrawn(() => {
      if (
        findNode(s.doc, target) !== n() ||
        !findNode(s.doc, target) ||
        role() !== previous ||
        !choices().some(([v]) => v === value)
      )
        return toast('The unit source changed. Select it again.');
      applyRole(value);
    });
  };
  const applyRole = (value: string) => {
    const [kind, id] = value.split(':');
    const { shape, icon, color, shade, size } = u() ?? {};
    const units =
      kind === 'badge'
        ? undefined
        : kind === 'on'
          ? { line: 0, shape, icon, color, shade, size }
          : kind === 'overflow' && findNode(s.doc, id)?.chart?.resource
            ? {
                line: 0,
                columns: u()?.columns,
                extent: u()?.extent,
                gap: u()?.gap,
                size,
                caption: u()?.caption,
              }
            : (u() ?? { line: 0 });
    patch({
      units,
      on: kind === 'on' ? id : undefined,
      freeOf: kind === 'free' ? id : undefined,
      overflowOf: kind === 'overflow' ? id : undefined,
      ...(kind === 'free' || kind === 'overflow' || (kind === 'badge' && Number(n().count) < 2)
        ? { count: undefined }
        : {}),
    });
  };
  const look = () => resolveAppearance(s.doc.appearance);
  const combined = () => n().overflowOf && findNode(s.doc, n().overflowOf!)?.chart?.resource;
  return (
    <Disclosure
      title="Units"
      open={open()}
      onToggle={setOpen}
      summary={choices().find(([k]) => k === role())?.[1]}
    >
      <SelectField label="Display" value={role()} options={choices()} onChange={choose} />
      <Show when={u()}>
        <Show when={n().chart?.resource}>
          <p>Each outline holds one item. Extra items wait.</p>
        </Show>
        <Show when={!derived()} fallback={<p>Calculated count · {n().chart?.count}</p>}>
          <CountField id={props.id} />
        </Show>
        <Show when={!combined()}>
          <SelectField
            label="Mark"
            value={u()?.shape ?? ''}
            options={[
              ['', 'Default'],
              ['circle', 'Circle'],
              ['box', 'Box'],
              ['diamond', 'Diamond'],
            ]}
            onChange={v => update({ shape: (v || undefined) as Style['shape'], icon: undefined })}
          />
          <Show when={!n().chart?.resource}>
            <TextField
              label="Mark icon"
              value={u()?.icon ?? ''}
              onCommit={v => update({ icon: v.trim() || undefined, shape: undefined })}
            />
          </Show>
          <SelectField
            label="Mark color"
            value={u()?.color ?? ''}
            options={[['', 'Default'], ...Array.from(look().families.keys(), k => [k, k] as const)]}
            onChange={v => update({ color: v || undefined, shade: undefined })}
          />
          <Show when={u()?.color}>
            {family => (
              <SelectField
                label="Shade"
                value={String(u()?.shade ?? '')}
                options={[
                  ['', 'Default'],
                  ...shadesOf(look(), family()).map(v => [String(v), String(v)] as const),
                ]}
                onChange={v => update({ shade: v ? (Number(v) as Shade) : undefined })}
              />
            )}
          </Show>
        </Show>
        <div class="fields-2">
          <For
            each={(['size', 'gap', 'columns', 'extent'] as const).filter(
              k => !n().on || k === 'size',
            )}
          >
            {key => (
              <Field label={key[0].toUpperCase() + key.slice(1)}>
                <input
                  inputmode="numeric"
                  value={u()?.[key] ?? ''}
                  onKeyDown={fieldKeys(() => u()?.[key])}
                  onChange={e => {
                    const v = e.currentTarget.value.trim();
                    if (v && !/^\d+$/.test(v)) {
                      e.currentTarget.value = String(u()?.[key] ?? '');
                      return;
                    }
                    update({
                      [key]: v ? Number(v) : undefined,
                      ...(key === 'extent' && !v ? { caption: undefined } : {}),
                    });
                  }}
                />
              </Field>
            )}
          </For>
        </div>
        <Show when={u()?.extent !== undefined}>
          <SelectField
            label="Caption"
            value={u()?.caption ?? 'count'}
            options={[
              ['count', 'Count'],
              ['ratio', 'Count of total'],
            ]}
            onChange={v => update({ caption: v })}
          />
        </Show>
      </Show>
    </Disclosure>
  );
}
function CountField(props: { id: string }) {
  const s = useDiagramSession();
  const value = () => findNode(s.doc, props.id)?.count;
  return (
    <Field label="Count">
      <input
        value={value() ?? ''}
        onKeyDown={fieldKeys(value)}
        onChange={e => {
          const raw = e.currentTarget.value.trim(),
            count = /^\d+$/.test(raw) ? Number(raw) : raw;
          if (
            raw &&
            !(typeof count === 'number'
              ? count >= (findNode(s.doc, props.id)?.units ? 0 : 2)
              : !findNode(s.doc, props.id)?.units && /^[A-Za-z]{1,8}$/.test(count))
          ) {
            e.currentTarget.value = String(value() ?? '');
            return;
          }
          s.transact('Edit count', d =>
            edits.setObjectField(d, props.id, { count: raw ? count : undefined }),
          );
        }}
      />
    </Field>
  );
}

/** A diff mark on a shape, container or connection, and for a changed one the old label. */
function ChangeFields(props: { id: string }) {
  const s = useDiagramSession();
  const edge = () => findEdge(s.doc, props.id);
  const target = () => edge() ?? findObject(s.doc, props.id);
  const status = () => (edge() ?? styleOf(s.doc, props.id)).status ?? 'same';
  return (
    // An action takes no mark, and a table's line comes from its body.
    <Show when={target() && !(edge()?.message === 'action') && !edge()?.inferred}>
      {/* Was takes its place beside Change at once, so choosing Changed moves nothing. */}
      <div class="fields-2">
        <SelectField
          label="Change"
          value={status()}
          options={STATUS_OPTIONS}
          onChange={v => s.transact('Edit change', d => edits.setStatus(d, props.id, v))}
        />
        <TextField
          label="Was"
          value={target()!.was ?? ''}
          disabled={status() !== 'changed'}
          placeholder={status() === 'changed' ? 'Old label' : ''}
          onCommit={v =>
            s.transact('Edit was', d =>
              edits.setObjectField(d, props.id, { was: v.trim() || undefined }),
            )
          }
        />
      </div>
    </Show>
  );
}

function ObjectInspector(props: { id: string }) {
  const s = useDiagramSession();
  const container = () => isGroup(s.doc, props.id);
  const object = () => findNode(s.doc, props.id) ?? findGroup(s.doc, props.id)!;
  const style = () => styleOf(s.doc, props.id);
  // A cell can become a marker, the seam between two cells.
  const shapes = (): ShapeKind[] =>
    s.fileMode()
      ? [
          ...SHAPES.filter(s => DSL_SHAPES.includes(s as never)),
          ...(isCell(s.doc, props.id) || style().shape === 'marker' ? (['marker'] as const) : []),
        ]
      : SHAPES;
  // A file's `icon=`: on boxes, pills, circles and text, and on framed groups.
  const iconable = () =>
    s.fileMode() &&
    (container()
      ? !cellsBandOf(s.doc, props.id) && !(object() as DiagramGroup).frame
      : ['box', 'pill', 'circle', 'text'].includes(style().shape));
  // `size=` sets a plain node's type and icon; cells and participants take the drawing's own.
  const sizable = () =>
    s.fileMode() &&
    !container() &&
    !lanes() &&
    !isCell(s.doc, props.id) &&
    !onTimeline(s.doc, props.id) &&
    !node()?.units &&
    !['marker', 'code'].includes(style().shape);
  // A sequence places everything in lanes, so only a participant's size is the file's to set.
  const lanes = () => !!s.doc.layout.sequence;
  const own = () => s.fileScene()?.byId.get(props.id)?.color;
  const node = () => findNode(s.doc, props.id);
  // What the Link, Count and Change fields hold, as one line for the closed section.
  const extras = () =>
    [
      object().href && 'Link',
      node()?.count && `Count ${node()!.count}`,
      style().status && style().status !== 'same' && capitalize(style().status!),
    ]
      .filter(Boolean)
      .join(' · ') || 'None set';
  const [moreOpen, setMoreOpen] = createSignal(false);
  const [iconOpen, setIconOpen] = createSignal(false);
  return (
    <>
      <Heading title={container() ? 'Container' : 'Shape'} />
      <Show when={!lanes() && s.fileMode() && !s.sourceError()}>
        <PlacementRule id={props.id} />
      </Show>
      <Section>
        <TextField
          label="Label"
          value={object().title}
          onCommit={v => s.transact('Edit title', d => edits.setTitle(d, props.id, v))}
        />
        <div class="fields-2">
          <Show when={!container()}>
            <SelectField<ShapeKind>
              label="Shape"
              value={style().shape}
              options={shapes().map(s => [s, SHAPE_LABELS[s]] as const)}
              onChange={shape =>
                s.transact('Edit shape', d => edits.setStyle(d, props.id, { shape }))
              }
            />
          </Show>
          <ParentSelect id={props.id} />
        </div>
        <Show
          when={isCell(s.doc, props.id) && style().shape !== 'marker' && findNode(s.doc, props.id)}
        >
          {node => (
            <Show
              when={node().span !== 'var'}
              fallback={<p class="hint">Variable length: fills the rest of its row.</p>}
            >
              <NumberField
                label="Span"
                value={typeof node().span === 'number' ? (node().span as number) : 1}
                min={1}
                max={4096}
                onChange={v =>
                  s.transact('Edit span', d => {
                    const n = findNode(d, props.id)!;
                    if (Math.round(v) > 1) n.span = Math.round(v);
                    else delete n.span;
                  })
                }
              />
            </Show>
          )}
        </Show>
        <Field label="Color">
          <Swatches
            selected={style().color}
            shade={style().shade}
            group={container()}
            inherited={s.fileMode() && own() === 'auto'}
          />
        </Field>
        <Show when={sizable()}>
          <SelectField
            label="Size"
            value={node()?.size ?? 'medium'}
            options={[
              ['large', 'Large'],
              ['medium', 'Medium'],
              ['small', 'Small'],
            ]}
            onChange={v =>
              s.transact('Edit size', d =>
                edits.setObjectField(d, props.id, { size: v === 'medium' ? undefined : v }),
              )
            }
          />
        </Show>
        <Show when={iconable()}>
          <Disclosure
            title="Icon"
            summary={object().icon ?? 'None'}
            open={iconOpen()}
            onToggle={setIconOpen}
          >
            <IconPicker
              icon={object().icon}
              pos={(object() as DiagramNode).iconPos}
              node={!container()}
              label={object().title}
              onChange={(icon, pos) =>
                s.transact('Edit icon', d => edits.setIcon(d, props.id, icon, pos))
              }
            />
          </Disclosure>
        </Show>
        <Show when={s.fileMode() && !container() && ['box', 'text'].includes(style().shape)}>
          <Show when={!findNode(s.doc, props.id)?.units}>
            <QrField id={props.id} />
          </Show>
          <Show
            when={
              style().shape === 'box' &&
              !findNode(s.doc, props.id)?.qr &&
              !findNode(s.doc, props.id)?.icon
            }
          >
            <UnitFields id={props.id} />
          </Show>
        </Show>
        {/* Rare fields stay folded until used; the summary says what is set. */}
        <Show when={s.fileMode()}>
          <Disclosure
            title={container() ? 'Link and change' : 'Link, count and change'}
            summary={extras()}
            open={moreOpen()}
            onToggle={setMoreOpen}
          >
            <div class="link-field">
              <TextField
                label="Link"
                value={object().href ?? ''}
                onCommit={v =>
                  s.transact('Edit link', d =>
                    edits.setObjectField(d, props.id, { href: v.trim() || undefined }),
                  )
                }
              />
              <button
                type="button"
                class="button small"
                disabled={!object().href}
                {...tip(
                  object().href ?? 'Open the link',
                  undefined,
                  object().href ? describeLink(s, object().href!) : undefined,
                )}
                onClick={() => openLink(s, object().href!)}
              >
                Open
              </button>
            </div>
            <Show when={!container() && !findNode(s.doc, props.id)?.units}>
              <CountField id={props.id} />
            </Show>
            <ChangeFields id={props.id} />
          </Disclosure>
        </Show>
      </Section>
      <Show
        when={!lanes()}
        fallback={
          <Show when={!container()}>
            <Section title="Size">
              <div class="fields-2">
                <GeometryField id={props.id} label="W" field="w" />
                <GeometryField id={props.id} label="H" field="h" />
              </div>
            </Section>
          </Show>
        }
      >
        <Section title="Position">
          <div class="fields-4">
            <GeometryField id={props.id} label="X" field="x" />
            <GeometryField id={props.id} label="Y" field="y" />
            <GeometryField id={props.id} label="W" field="w" />
            <GeometryField id={props.id} label="H" field="h" />
          </div>
          <PinControl id={props.id} />
        </Section>
      </Show>
      <Show when={container()} fallback={<ShapeSections id={props.id} />}>
        <ContainerSections id={props.id} />
      </Show>
      <div class="fields-3">
        <CommandButton command="duplicate">Duplicate</CommandButton>
        <NoteButton />
        <CommandButton command="delete" class="danger ghost">
          Delete
        </CommandButton>
      </div>
    </>
  );
}

/** Add a note beside the selection; only a diagram file has notes. */
function NoteButton() {
  const s = useDiagramSession();
  return (
    <Show when={s.fileMode() && commandEnabled('add-note')}>
      <button
        type="button"
        class="button"
        {...tip('Add note', undefined, (commands['add-note'] as Command).hint)}
        onClick={() => runCommand('add-note')}
      >
        Add note
      </button>
    </Show>
  );
}

/** Show the source's intent, not a guess based on where the solver left the box. */
function PlacementRule(props: { id: string }) {
  const s = useDiagramSession();
  const rule = () => {
    const scene = s.fileScene();
    return (scene?.authoredHints ?? scene?.model.hints)?.find(
      (h): h is Extract<Hint, { type: 'near' }> => h.type === 'near' && h.id === props.id,
    );
  };
  return (
    <Show when={rule()}>
      {near => {
        const target = () => s.fileScene()?.byId.get(near().ref)?.label || near().ref;
        const adjustment = () =>
          s
            .fileDiagnostics()
            .find(
              d =>
                (d.code === 'relaxed' || d.code === 'unsatisfied-near') &&
                d.line === near().line &&
                d.ids[0] === props.id,
            )?.code;
        return (
          <Section title="Placement rule">
            <div class="placement-rule">
              <p>
                {near().strength === 'required' ? 'Required: ' : 'Prefers to sit '}
                {near().side === 'left' || near().side === 'right'
                  ? `${near().side} of`
                  : near().side}{' '}
                <strong>{target()}</strong>.
              </p>
              <p class="hint">
                Line {near().line} · {near().gap}px requested gap
                {near().offset ? ` · ${near().offset}px offset` : ''}
              </p>
              <Show when={adjustment()}>
                <p class="hint">
                  {adjustment() === 'relaxed'
                    ? 'This preference gave way to make room in the layout.'
                    : 'The layout could not satisfy this rule.'}
                </p>
              </Show>
              <Show when={near().strength === 'prefer' && s.geometry(props.id).pinned}>
                <p class="hint">Pinned coordinates take priority over this preference.</p>
              </Show>
            </div>
          </Section>
        );
      }}
    </Show>
  );
}

function GeometryField(props: { id: string; label: string; field: 'x' | 'y' | 'w' | 'h' }) {
  const s = useDiagramSession();
  return (
    <NumberField
      label={props.label}
      value={Math.round(s.geometry(props.id)[props.field])}
      onChange={v =>
        s.transact('Edit ' + props.field, d => edits.setGeometry(d, props.id, props.field, v))
      }
    />
  );
}

function PinControl(props: { id: string }) {
  const s = useDiagramSession();
  const r = () => s.geometry(props.id);
  const inherited = () => ancestors(s.doc, props.id).find(a => s.geometry(a).pinned);
  const note = () => {
    const parent = inherited();
    if (parent) return `Held by pinned container “${findGroup(s.doc, parent)?.title}”.`;
    if (r().manual && !r().pinned)
      return s.doc.settings.respectManual ? 'Moved by hand and protected.' : 'Moved by hand.';
    return null;
  };
  return (
    <>
      <Checkbox
        label="Pin"
        checked={!!r().pinned}
        onChange={v => s.transact('Edit pinned', d => void (d.layout.nodes[props.id].pinned = v))}
      />
      <Show when={note()}>
        <p class="hint">{note()}</p>
      </Show>
    </>
  );
}

function ParentSelect(props: { id: string }) {
  const s = useDiagramSession();
  const options = () => {
    const excluded = new Set([
      props.id,
      ...(isGroup(s.doc, props.id) ? descendants(s.doc, props.id) : []),
    ]);
    return [
      ['', 'No container'] as const,
      ...s.doc.graph.groups.filter(g => !excluded.has(g.id)).map(g => [g.id, g.title] as const),
    ];
  };
  const object = () => findNode(s.doc, props.id) ?? findGroup(s.doc, props.id);
  return (
    <SelectField
      label="Container"
      value={object()?.parentId || ''}
      options={options()}
      onChange={v => s.transact('Edit parentId', d => edits.setParent(d, props.id, v || null))}
    />
  );
}

const LABEL_MODES: LabelMode[] = ['center', 'top', 'bottom', 'left', 'right', 'detached'];

function ShapeSections(props: { id: string }) {
  const s = useDiagramSession();
  const style = () => styleOf(s.doc, props.id);
  const labelMode = () =>
    nodeLabel(s.doc, props.id, findNode(s.doc, props.id)!.title, s.geometry(props.id)).mode;
  return (
    <>
      {/* A file cannot store these yet. */}
      <Show when={!s.fileMode()}>
        <Show when={!s.doc.layout.sequence}>
          <IntentSection id={props.id} />
        </Show>
        <details class="inspector-section">
          <summary>Label & icon</summary>
          <SelectField
            label="Label position"
            value={labelMode()}
            options={LABEL_MODES.map(mode => [mode, capitalize(mode)] as const)}
            onChange={mode => s.transact('Edit mode', d => edits.setLabelMode(d, props.id, mode))}
          />
          <SelectField
            label="Icon"
            value={style().icon || ''}
            options={[['', 'None'], ...NODE_ICONS.map(i => [i, capitalize(i)] as const)]}
            onChange={icon => s.transact('Edit icon', d => edits.setStyle(d, props.id, { icon }))}
          />
          <Show when={style().shape === 'image'}>
            <CommandButton command="replace-image" class="full">
              Replace image
            </CommandButton>
          </Show>
        </details>
      </Show>
      <Section>
        <CommandButton command="add-connected" class="full">
          Add connected box <kbd>⇧ Enter</kbd>
        </CommandButton>
      </Section>
    </>
  );
}

const openArrange = () => setRightTab('arrange');

const FRAME_OPTIONS = [
  ['box', 'Box'],
  ['soft', 'Soft tint'],
  ['none', 'None'],
] as const;

function ContainerSections(props: { id: string }) {
  const s = useDiagramSession();
  const cfg = () => s.doc.layout.containers[props.id];
  return (
    <>
      <Section title="Contents">
        <Show
          when={s.fileMode()}
          fallback={
            <>
              <SelectField
                label="Arrange contents"
                value={cfg()?.direction || 'inherit'}
                options={[
                  ['inherit', 'Follow diagram'],
                  ['RIGHT', 'Left to right'],
                  ['DOWN', 'Top to bottom'],
                ]}
                onChange={direction =>
                  s.transact('Edit direction', d => edits.setContainer(d, props.id, { direction }))
                }
              />
              <NumberField
                label="Inner padding"
                value={cfg()?.padding || 24}
                min={12}
                max={80}
                onChange={padding =>
                  s.transact('Edit padding', d => edits.setContainer(d, props.id, { padding }))
                }
              />
              <div class="fields-2">
                <CommandButton command="layout">Tidy inside</CommandButton>
                <CommandButton command="fit-container">Fit contents</CommandButton>
              </div>
            </>
          }
        >
          <button type="button" class="button" onClick={() => openArrange()}>
            Arrange this group
          </button>
          <CommandButton command="reflow-group">Reflow group</CommandButton>
        </Show>
      </Section>
      <Show when={s.fileMode()}>
        <Section title="Look">
          <SelectField
            label="Frame"
            value={findGroup(s.doc, props.id)?.frame ?? 'box'}
            options={FRAME_OPTIONS}
            onChange={v =>
              s.transact('Edit frame', d =>
                edits.setObjectField(d, props.id, { frame: v === 'box' ? undefined : v }),
              )
            }
          />
          <Checkbox
            label="Keep on one line"
            checked={findGroup(s.doc, props.id)?.fold === 'never'}
            onChange={v =>
              s.transact('Edit fold', d =>
                edits.setObjectField(d, props.id, { fold: v ? 'never' : undefined }),
              )
            }
          />
        </Section>
      </Show>
      <Section>
        <div class="fields-2">
          <CommandButton command="collapse-selected">
            {s.doc.collapsed.includes(props.id) ? 'Expand' : 'Collapse'}
          </CommandButton>
          <CommandButton command="ungroup">Ungroup</CommandButton>
        </div>
      </Section>
    </>
  );
}

const roleOf = (doc: Diagram, id: string): IntentRole | null =>
  doc.layout.intent.start?.id === id ? 'start' : doc.layout.intent.end?.id === id ? 'end' : null;

function IntentSection(props: { id: string }) {
  const s = useDiagramSession();
  return (
    <details class="inspector-section">
      <summary>Layout intent</summary>
      <Show
        when={roleOf(s.doc, props.id)}
        fallback={
          <div class="fields-2">
            <CommandButton command="mark-start">Start here</CommandButton>
            <CommandButton command="mark-end">End here</CommandButton>
          </div>
        }
      >
        {role => (
          <>
            <div class="row between">
              <span class="intent-role">{role() === 'start' ? 'Start' : 'End'}</span>
              <button
                type="button"
                class="button ghost small"
                onClick={() => s.setLayoutIntent(role(), null)}
              >
                Clear
              </button>
            </div>
            <SelectField
              label="Preferred area"
              value={s.doc.layout.intent[role()]!.placement}
              options={edits
                .intentPlacements(role())
                .map(p => [p, edits.INTENT_LABELS[p]] as const)}
              onChange={placement => s.setLayoutIntent(role(), props.id, placement)}
            />
          </>
        )}
      </Show>
    </details>
  );
}

/** Start and end preferences for the whole diagram. Also shown in the Arrange panel. */
export function IntentSummary() {
  const s = useDiagramSession();
  const entries = () =>
    (['start', 'end'] as const).flatMap(role =>
      s.doc.layout.intent[role] ? [[role, s.doc.layout.intent[role]!] as const] : [],
    );
  return (
    <Section title="Drawing intent">
      <For
        each={entries()}
        fallback={
          <p class="hint">
            Select a shape to mark a start or end and choose its preferred area. This helps resolve
            feedback loops without pinning coordinates.
          </p>
        }
      >
        {([role, hint]) => (
          <div class="intent-entry">
            <div class="row">
              <span class="intent-role">{role}</span>
              <button
                type="button"
                class="button ghost grow truncate"
                onClick={() => s.selectItems([hint.id])}
              >
                {findNode(s.doc, hint.id)?.title || hint.id}
              </button>
              <IconButton
                icon="close"
                label={`Clear ${role}`}
                onClick={() => s.setLayoutIntent(role, null)}
              />
            </div>
            <p class="hint">{edits.INTENT_LABELS[hint.placement]}</p>
          </div>
        )}
      </For>
    </Section>
  );
}
