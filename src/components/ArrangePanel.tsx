import { createEffect, createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { LayoutLab as Engine, type LayoutSettingKey } from '../engines/layout-engine';
import { layoutShape, recipeProblem, recipesFor, type LayoutShape } from '../dsl/layout-edits';
import { ENGINES, FITS, type Fit } from '../dsl/syntax';
import { UNIT_COLUMNS, UNIT_WIDTH } from '../dsl/cells';
import { count } from '../model/candidates';
import { selectionRoots } from '../model/graph';
import type { AspectSetting, Diagram, LayoutAlgorithmId, RoutingSettings } from '../model/types';
import {
  commandEnabled,
  commands,
  runCommand,
  type Command,
  type CommandId,
} from '../state/commands';
import { ROUTE_PRESETS, type RoutePreset } from '../state/session/routing';
import { runCanvasCommand } from '../state/canvas-commands';
import { Checkbox, NumberField, RangeField, SelectField, tip } from './controls';
import { IntentSummary } from './Inspector';
import { HandPlacements } from './HandPlacements';
import { useDiagramSession } from './session-context';
import type { DiagramSession } from '../state/session';

type NumericKey = {
  [K in keyof Diagram['settings']]-?: Diagram['settings'][K] extends number ? K : never;
}[keyof Diagram['settings']];

function Slider(props: {
  label: string;
  key: NumericKey;
  min: number;
  max: number;
  step?: number;
  hint?: string;
}) {
  const s = useDiagramSession();
  return (
    <RangeField
      label={props.label}
      min={props.min}
      max={props.max}
      step={props.step}
      hint={props.hint}
      value={s.doc.settings[props.key]}
      onChange={value => s.updateLayoutSettings({ [props.key]: value })}
    />
  );
}

/**
 * Settings a rebuild reads, by layout approach. `ordering` is left out: a rebuild always orders
 * ranks to reduce crossings, so the choice only matters to a small pass.
 */
const ENGINE_CONTROLS: Partial<Record<LayoutSettingKey, () => JSX.Element>> = {
  boundaryPull: () => (
    <Slider label="Cross-boundary pull" key="boundaryPull" min={0} max={100} step={5} />
  ),
  hierarchySweeps: () => <Slider label="Hierarchy sweeps" key="hierarchySweeps" min={1} max={4} />,
  groupGap: () => <Slider label="Between groups" key="groupGap" min={12} max={160} step={4} />,
  rankGap: () => <Slider label="Between stages" key="rankGap" min={16} max={180} step={4} />,
  edgeLength: () => <Slider label="Line length" key="edgeLength" min={20} max={220} step={4} />,
  repulsion: () => <Slider label="Repulsion" key="repulsion" min={0} max={100} step={5} />,
  flowStrength: () => (
    <Slider label="Forward pressure" key="flowStrength" min={0} max={100} step={5} />
  ),
  alignment: () => <Slider label="Alignment" key="alignment" min={0} max={100} step={5} />,
  compactness: () => <Slider label="Compactness" key="compactness" min={0} max={100} step={5} />,
  gridStrength: () => (
    <Slider label="Grid attraction" key="gridStrength" min={0} max={100} step={5} />
  ),
  fold: () => <FoldField />,
  stagger: () => <StaggerField />,
  rootId: () => <RootField />,
};

function FoldField() {
  const s = useDiagramSession();
  return (
    <SelectField
      label="Long runs"
      value={s.doc.settings.fold}
      options={[
        ['auto', 'Fold to fit'],
        ['never', 'Keep straight'],
      ]}
      onChange={fold => s.updateLayoutSettings({ fold })}
    />
  );
}

function StaggerField() {
  const s = useDiagramSession();
  return (
    <Checkbox
      label="Stagger wide families"
      checked={s.doc.settings.stagger === 'on'}
      onChange={on => s.updateLayoutSettings({ stagger: on ? 'on' : undefined })}
    />
  );
}

function RootField() {
  const s = useDiagramSession();
  return (
    <SelectField
      label="Root"
      value={s.doc.settings.rootId}
      options={[['', 'Automatic'], ...s.doc.graph.nodes.map(n => [n.id, n.title] as const)]}
      onChange={rootId => s.updateLayoutSettings({ rootId })}
    />
  );
}

/** A browser diagram has no `layout` line. Its format is the engine's target aspect instead. */
const ASPECTS: Partial<Record<Fit, AspectSetting>> = {
  wide: '2',
  slide: '1.6',
  square: '1',
  page: '0.75',
};

type Direction = LayoutShape['direction'];

/** How the diagram is arranged: direction, format and connections, with the exact values below. */
export function ArrangePanel() {
  const s = useDiagramSession();
  const scope = () => (s.fileMode() ? s.arrangeScope() : 'root');
  const loose = () => s.currentScope().scope === 'selection' && s.labScope() === 'auto';
  // The scene changes with every saved revision; read it so the panel follows the file.
  const shape = createMemo(() => {
    s.fileScene();
    const id = scope();
    return id && s.fileMode()
      ? layoutShape(s.layoutPreview()?.file?.source ?? s.editSource(), id)
      : null;
  });
  const direction = (): Direction =>
    shape()?.direction ?? (s.doc.settings.direction === 'DOWN' ? 'down' : 'right');
  const fit = (): Fit | null =>
    s.fileMode()
      ? (shape()?.fit ?? null)
      : ((Object.keys(ASPECTS) as Fit[]).find(f => ASPECTS[f] === s.doc.settings.aspect) ?? null);

  const setDirection = (next: Direction) => {
    if (s.fileMode()) return void s.previewShape({ direction: next });
    void s.previewSettings({ direction: next === 'down' ? 'DOWN' : 'RIGHT' });
  };
  const setFit = (next: Fit | null) => {
    if (s.fileMode()) return void s.previewShape({ fit: next });
    void s.previewSettings({ aspect: next ? ASPECTS[next] : 'canvas' });
  };

  // A flow, row, column or lanes line takes `gap=`; an engine has its own spacing.
  const fileGap = () =>
    s.fileMode() &&
    !shape()?.engine &&
    ['flow', 'row', 'column', 'lanes'].includes(shape()?.recipe ?? '');
  const canReshape = () => !!scope() && !loose();
  const axisOnly = () => ['row', 'column'].includes(shape()?.recipe ?? '');
  const hasFormat = () => (!s.fileMode() || scope() === 'root') && !s.rebuildBlocked();

  return (
    <div class="panel-scroll arrange">
      <Show when={s.fileMode()}>
        <HandPlacements />
      </Show>
      <Subject line={s.fileMode() ? recipeLine(s, scope(), shape()) : null} />

      <Show when={s.fileMode() && canReshape() && shape()}>
        {current => <LayoutType scope={scope()!} shape={current()} />}
      </Show>

      <Show when={canReshape() && !s.rebuildBlocked()}>
        <div class="arrange-actions">
          <ActionButton command="layout-rebuild" label="Lay out again" />
          <ActionButton command="compare-layouts" label="Alternatives" />
        </div>
      </Show>

      <Show when={!s.movesBlocked()} fallback={<p class="hint">{s.movesBlocked()}</p>}>
        <Show
          when={canReshape()}
          fallback={
            <p class="hint">
              Direction and format apply to the whole diagram or to one group. Select a group, or
              clear the selection.
            </p>
          }
        >
          <div class="arrange-row">
            {/* An org chart always reads down. */}
            <Show when={shape()?.recipe !== 'orgchart'}>
              <section class="arrange-field">
                <h3>Direction</h3>
                <Choices<Direction>
                  label="Direction"
                  value={direction()}
                  options={[
                    ...(s.fileMode() && !axisOnly() ? [['auto', 'Auto'] as const] : []),
                    ['right', 'Right'],
                    ['down', 'Down'],
                  ]}
                  onChange={setDirection}
                  hints={{ auto: 'Reads whichever way fits best.' }}
                />
              </section>
            </Show>
            <Show when={fileGap() && shape()}>
              {current => (
                <div class="arrange-gap">
                  <NumberField
                    label="Gap"
                    value={current().gap ?? (scope() === 'root' ? 48 : 24)}
                    min={8}
                    max={300}
                    onChange={v => void s.previewShape({ gap: Math.round(v) })}
                  />
                </div>
              )}
            </Show>
          </div>
          <Show when={fileGap() && shape()?.recipe === 'flow'}>
            <section class="arrange-field">
              <h3>Long runs</h3>
              <Choices<LayoutShape['fold']>
                label="Long runs"
                value={shape()!.fold}
                options={[
                  ['auto', 'Fold to fit'],
                  ['never', 'Keep straight'],
                ]}
                onChange={fold => void s.previewShape({ fold })}
                hints={{ never: 'Keeps a long run on one line, however wide it gets.' }}
              />
            </section>
          </Show>
          <Show when={hasFormat()}>
            <section class="arrange-field">
              <h3>Format</h3>
              <FormatPicker value={fit()} onChange={setFit} />
            </section>
          </Show>
        </Show>
      </Show>

      <Show when={!s.routesBlocked()}>
        <Connections />
      </Show>

      <Show when={!s.movesBlocked()}>
        <details class="arrange-more">
          <summary>Exact layout</summary>
          <ExactLayout />
        </details>
      </Show>
      <Show when={!s.routesBlocked()}>
        <details class="arrange-more">
          <summary>Exact routing</summary>
          <ExactRouting />
        </details>
      </Show>
      <Show when={!s.movesBlocked()}>
        <details class="arrange-more">
          <summary>Local tools</summary>
          <LocalTools />
        </details>
      </Show>
    </div>
  );
}

/** The scope's line as the file says it now, or as a preview would save it. */
function recipeLine(s: DiagramSession, scope: string | null, shape: LayoutShape | null) {
  if (!scope || !shape) return null;
  const line = (s.layoutPreview()?.file?.source ?? s.editSource())
    .split('\n')
    .find(l => new RegExp(`^layout ${scope}\\b`).test(l));
  return line ? s.asWritten(line.split(' #')[0].trim()) : `Built-in ${shape.recipe} recipe`;
}

/** What the panel acts on: it follows the selection, so there is no scope to set. */
function Subject(props: { line: string | null }) {
  const s = useDiagramSession();
  const name = () => {
    const roots = selectionRoots(s.doc, s.selection());
    const id = s.currentScope().containerId;
    if (id) return s.doc.graph.groups.find(g => g.id === id)?.title ?? id;
    if (roots.length) return `${roots.length} ${roots.length === 1 ? 'shape' : 'shapes'}`;
    return 'Whole diagram';
  };
  return (
    <header class="arrange-subject">
      <div class="arrange-subject-head">
        <strong>{name()}</strong>
        {/* Reserved when empty, so a preview starting moves nothing. */}
        <span class="arrange-keep" classList={{ off: !s.layoutPreview() }}>
          <button
            type="button"
            class="button"
            tabIndex={s.layoutPreview() ? 0 : -1}
            onClick={() => runCanvasCommand('layout-discard')}
          >
            Discard
          </button>
          <button
            type="button"
            class="button primary"
            tabIndex={s.layoutPreview() ? 0 : -1}
            onClick={() => runCanvasCommand('layout-accept')}
          >
            Keep <kbd>⏎</kbd>
          </button>
        </span>
      </div>
      <Show when={props.line}>
        {line => (
          <code
            classList={{ unsaved: !!s.layoutPreview() }}
            {...tip('Saves to the file', undefined, line())}
          >
            {s.layoutPreview() ? 'Saves ' : ''}
            {line()}
          </code>
        )}
      </Show>
    </header>
  );
}

function ActionButton(props: { command: CommandId; label: string }) {
  const command = (): Command => commands[props.command];
  return (
    <button
      type="button"
      class="button"
      disabled={!commandEnabled(props.command)}
      {...tip(command().label, command().keys, command().hint)}
      onClick={() => runCommand(props.command)}
    >
      {props.label}
    </button>
  );
}

/**
 * The choice being compiled, so a click answers at once on a drawing that takes a while. It ends
 * when the drawing catches up.
 */
function useAsked<T>(value: () => T) {
  const s = useDiagramSession();
  const [asked, setAsked] = createSignal<T>();
  createEffect(() => {
    value();
    if (!s.layoutBusy()) setAsked(undefined);
  });
  const shown = (option: T) => (asked() === undefined ? value() : asked()) === option;
  return { asked, setAsked, shown };
}

/** A segmented choice whose active button is what the drawing is now. */
function Choices<T extends string>(props: {
  label: string;
  value: T | null;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  hints?: Partial<Record<T, string>>;
}) {
  const { asked, setAsked, shown } = useAsked(() => props.value);
  return (
    <div class="segmented full" role="group" aria-label={props.label}>
      <For each={props.options}>
        {([value, text]) => (
          <button
            type="button"
            aria-pressed={shown(value)}
            classList={{ pending: asked() === value }}
            {...(props.hints?.[value] ? tip(text, undefined, props.hints[value]) : {})}
            onClick={() => {
              if (shown(value)) return;
              setAsked(() => value);
              props.onChange(value);
            }}
          >
            {text}
          </button>
        )}
      </For>
    </div>
  );
}

const TYPE_NAMES: Record<string, string> = {
  flow: 'Flow',
  row: 'Row',
  column: 'Column',
  lanes: 'Lanes',
  cells: 'Cells',
  mindmap: 'Mind map',
  orgchart: 'Org chart',
};

const TYPE_HINTS: Record<string, string> = {
  flow: 'Ranks boxes by their connections.',
  row: 'One row, in the order of the file.',
  column: 'One column, in the order of the file.',
  lanes: 'Each top-level group is a swim lane.',
  cells: 'Boxes touch as one object. Columns make a grid.',
  mindmap: 'One topic in the middle, branches to both sides.',
  orgchart: 'One box at the top, reports on a bus below.',
};

/** Each layout type as a small drawing of what it does to four boxes. */
const TYPE_GLYPHS: Record<string, Array<[number, number, number, number]>> = {
  flow: [
    [1, 7, 6, 4],
    [10, 2, 6, 4],
    [10, 12, 6, 4],
    [19, 7, 4, 4],
  ],
  row: [
    [1, 6, 6, 6],
    [9, 6, 6, 6],
    [17, 6, 6, 6],
  ],
  column: [
    [6, 1, 12, 4],
    [6, 7, 12, 4],
    [6, 13, 12, 4],
  ],
  lanes: [
    [1, 2, 22, 6],
    [1, 10, 22, 6],
  ],
  cells: [
    [2, 3, 10, 6],
    [12, 3, 10, 6],
    [2, 9, 10, 6],
    [12, 9, 10, 6],
  ],
  mindmap: [
    [8, 7, 8, 4],
    [1, 2, 5, 3],
    [1, 13, 5, 3],
    [18, 7, 5, 4],
  ],
  orgchart: [
    [8, 1, 8, 4],
    [1, 12, 6, 4],
    [9, 12, 6, 4],
    [17, 12, 6, 4],
  ],
};

/** Types that hold only in a file written for them, so the picker stays out of their way. */
const FIXED_TYPES = ['sequence', 'timeline', 'table'];

const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Line \d+: /, '');

/**
 * The scope's layout type. A choice previews at once, like a direction, and Keep saves the
 * `layout` line. The picker is a radio group: arrows and number keys switch, Enter keeps. Cells get
 * their settings, and a mind map or org chart its first box.
 */
function LayoutType(props: { scope: string; shape: LayoutShape }) {
  const s = useDiagramSession();
  const { asked, setAsked, shown } = useAsked(() => props.shape.recipe);
  // What the parser said about the last change, shown where the type hint is.
  const [fault, setFault] = createSignal<string | null>(null);
  // The type under the pointer or focus, whose reason or hint the note shows.
  const [peek, setPeek] = createSignal<string | null>(null);
  // Bumped on a rejected change, so a control shows the file's value again.
  const [rejected, setRejected] = createSignal(0);
  let group!: HTMLDivElement;
  const shape = async (change: Parameters<typeof s.previewShape>[0]) => {
    try {
      const outcome = await s.previewShape(change);
      setFault(outcome.status === 'error' ? outcome.message : null);
    } catch (error) {
      setFault(messageOf(error));
      setRejected(n => n + 1);
    }
  };
  const choose = (recipe: string) => {
    if (shown(recipe)) return;
    setAsked(() => recipe);
    void shape(props.shape.engine ? { recipe, builtin: true } : { recipe });
  };
  const members = () =>
    s.doc.graph.nodes.filter(n => props.scope === 'root' || n.parentId === props.scope);
  // Why each type cannot hold this content, from the language's own rules.
  const problems = createMemo(() => {
    const scene = s.fileScene(),
      text = s.editSource();
    return new Map(
      recipesFor(props.scope).map(r => [
        r,
        scene ? recipeProblem(text, scene, props.scope, r) : null,
      ]),
    );
  });
  const types = () => recipesFor(props.scope);
  const open = (recipe: string) => !problems().get(recipe) || shown(recipe);
  const current = () => types().find(shown) ?? props.shape.recipe;
  const pick = (recipe: string) => {
    if (!open(recipe)) return setPeek(recipe);
    choose(recipe);
    group.querySelector<HTMLElement>(`[data-type="${recipe}"]`)?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const list = types().filter(open),
      at = list.indexOf(current());
    let next: string | undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = list[(at + 1) % list.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = list[(at + list.length - 1) % list.length];
    else if (e.key === 'Home') next = list[0];
    else if (e.key === 'End') next = list[list.length - 1];
    else if (/^[1-9]$/.test(e.key)) next = types()[Number(e.key) - 1] ?? '';
    else if (e.key === 'Enter' && s.layoutPreview()) {
      e.preventDefault();
      e.stopPropagation();
      return runCanvasCommand('layout-accept');
    } else return;
    e.preventDefault();
    e.stopPropagation();
    if (next) pick(next);
  };
  const note = () => {
    const bad = fault(),
      r = peek();
    if (bad) return { text: bad, bad: true };
    if (r && problems().get(r) && !shown(r))
      return { text: `${TYPE_NAMES[r]} is unavailable. ${problems().get(r)}`, bad: true };
    if (r) return { text: TYPE_HINTS[r], bad: false };
    if (props.shape.engine)
      return {
        text: `The ${props.shape.recipe.replace(/-/g, ' ')} engine arranges this now. A type replaces it.`,
        bad: false,
      };
    // Nothing else holds here: say why, so the dimmed types are not a mystery.
    const rest = types().filter(r => !shown(r));
    if (rest.length && rest.every(r => problems().get(r)))
      return { text: problems().get(rest[0])!, bad: false };
    return { text: TYPE_HINTS[current()] ?? '', bad: false };
  };
  return (
    <Show when={!FIXED_TYPES.includes(props.shape.recipe)}>
      <section class="arrange-field">
        <h3>Layout</h3>
        <div
          ref={group}
          class="format-picker layout-types"
          role="radiogroup"
          aria-label="Layout type"
          onKeyDown={onKey}
          onMouseLeave={() => setPeek(null)}
          onFocusOut={() => setPeek(null)}
        >
          <For each={types()}>
            {(recipe, i) => (
              <button
                type="button"
                role="radio"
                data-type={recipe}
                aria-checked={shown(recipe)}
                aria-disabled={!open(recipe)}
                tabIndex={shown(recipe) ? 0 : -1}
                classList={{ pending: asked() === recipe, unavailable: !open(recipe) }}
                {...tip(TYPE_NAMES[recipe], String(i() + 1))}
                onMouseEnter={() => setPeek(recipe)}
                onFocus={() => setPeek(recipe)}
                onClick={() => (open(recipe) ? choose(recipe) : setPeek(recipe))}
              >
                <svg class="type-glyph" viewBox="0 0 24 18" aria-hidden="true">
                  <For each={TYPE_GLYPHS[recipe]}>
                    {([x, y, w, h]) => <rect x={x} y={y} width={w} height={h} rx="1" />}
                  </For>
                </svg>
                {TYPE_NAMES[recipe]}
              </button>
            )}
          </For>
        </div>
        <p class="type-note" classList={{ bad: note().bad }} role="status">
          {note().text}
        </p>
        <Show when={props.shape.recipe === 'cells' ? { rejected: rejected() } : null} keyed>
          {_ => (
            <div class="fields-2">
              <NumberField
                label="Columns"
                value={
                  props.shape.columns ?? (props.shape.unit ? UNIT_COLUMNS[props.shape.unit] : 1)
                }
                min={1}
                max={512}
                onChange={v => void shape({ columns: Math.max(1, Math.round(v)) })}
              />
              <SelectField<'' | 'byte' | 'bit'>
                label="Unit"
                value={props.shape.unit ?? ''}
                options={[
                  ['', 'None'],
                  ['byte', 'Byte'],
                  ['bit', 'Bit'],
                ]}
                onChange={unit => void shape({ unit: unit || null })}
              />
              <NumberField
                label="Unit width"
                disabled={!props.shape.unit}
                value={props.shape.unitWidth ?? UNIT_WIDTH[props.shape.unit ?? 'byte']}
                min={8}
                max={200}
                onChange={v => void shape({ unitWidth: Math.round(v) })}
              />
              <div class="field">
                <span class="field-label">Ruler</span>
                <Checkbox
                  label="Show"
                  checked={props.shape.ruler}
                  disabled={!props.shape.unit}
                  onChange={ruler => void shape({ ruler })}
                />
              </div>
            </div>
          )}
        </Show>
        <Show when={['mindmap', 'orgchart'].includes(props.shape.recipe)}>
          <SelectField
            label={props.shape.recipe === 'mindmap' ? 'Center' : 'Top'}
            value={props.shape.root ?? ''}
            options={members().map(n => [n.id, n.title] as const)}
            onChange={root => void shape({ root })}
          />
        </Show>
      </section>
    </Show>
  );
}

/** Each format drawn to its own proportions, so the shape is the label. */
function FormatPicker(props: { value: Fit | null; onChange: (fit: Fit | null) => void }) {
  const s = useDiagramSession();
  const { asked, setAsked, shown } = useAsked(() => props.value ?? 'auto');
  const choose = (next: Fit | 'auto') => {
    if (shown(next)) return;
    setAsked(() => next);
    props.onChange(next === 'auto' ? null : next);
  };
  const options = () =>
    (Object.keys(FITS) as Fit[]).filter(f => s.fileMode() || ASPECTS[f] !== undefined);
  const glyph = (ratio: number) => ({
    width: `${ratio >= 1 ? 18 : 18 * ratio}px`,
    height: `${ratio >= 1 ? 18 / ratio : 18}px`,
  });
  return (
    <div class="format-picker" role="group" aria-label="Format">
      <button
        type="button"
        aria-pressed={shown('auto')}
        classList={{ pending: asked() === 'auto' }}
        {...tip('Auto', undefined, 'No target shape. The drawing takes the size it needs.')}
        onClick={() => choose('auto')}
      >
        <span class="format-shape">
          <span class="format-glyph auto" />
        </span>
        Auto
      </button>
      <For each={options()}>
        {fit => (
          <button
            type="button"
            aria-pressed={shown(fit)}
            classList={{ pending: asked() === fit }}
            onClick={() => choose(fit)}
          >
            <span class="format-shape">
              <span class="format-glyph" style={glyph(FITS[fit])} />
            </span>
            {fit[0].toUpperCase() + fit.slice(1)}
          </button>
        )}
      </For>
    </div>
  );
}

function Connections() {
  const s = useDiagramSession();
  const report = () => s.routingReport();
  return (
    <section class="arrange-field">
      <h3>Connections</h3>
      <Choices<RoutePreset>
        label="Connection routing"
        value={s.activeRoutePreset()}
        options={(Object.keys(ROUTE_PRESETS) as RoutePreset[]).map(p => [p, p] as const)}
        onChange={s.applyRoutePreset}
      />
      <Show when={!s.activeRoutePreset()}>
        <p class="hint">Custom values are set. A preset replaces them.</p>
      </Show>
      <div class="arrange-actions">
        <ActionButton command="reroute" label="Reroute" />
        <ActionButton command="compare-routes" label="Compare" />
      </div>
      <p class="hint">
        {count(report().crossings, 'crossing')}, {count(report().bends, 'bend')}
        <Show when={report().lanePairs}>, {count(report().lanePairs, 'close line')}</Show>
      </p>
    </section>
  );
}

/** Every setting by what it changes: the rebuild, then the small moves of Tidy. */
function ExactLayout() {
  const s = useDiagramSession();
  const rebuildEngine = () =>
    s.fileMode()
      ? (s.labEngine() ?? (engineOf() as LayoutAlgorithmId | null))
      : s.doc.settings.algorithm;
  const engineOf = () => {
    const id = s.arrangeScope();
    if (!id) return null;
    s.fileScene();
    const shape = layoutShape(s.layoutPreview()?.file?.source ?? s.editSource(), id);
    return shape.engine ? shape.recipe : null;
  };
  const algorithm = () => Engine.algorithms.find(a => a.id === rebuildEngine());
  const engines = () =>
    Engine.algorithms.filter(a => !s.fileMode() || ENGINES.includes(a.id)).map(a => [a.id, a.name]);
  const writes = () => {
    const id = s.arrangeScope(),
      engine = rebuildEngine();
    if (!id || !engine || !s.labEngine()) return null;
    return s.changedLine(s.sourceWithRecipe(id, { ...s.doc.settings, algorithm: engine }).source);
  };
  const improver = () => Engine.algorithms.find(a => a.id === s.doc.settings.algorithm)!;
  return (
    <div class="stack">
      <Show when={!s.rebuildBlocked()}>
        <section class="arrange-field">
          <h3>Rebuild</h3>
          <SelectField<string>
            label="Rebuild with"
            value={rebuildEngine() ?? ''}
            options={[
              ...(s.fileMode() ? [['', 'Built-in recipe'] as const] : []),
              ...(engines() as Array<[string, string]>),
            ]}
            onChange={value => {
              if (!s.fileMode())
                return s.updateLayoutSettings({ algorithm: value as LayoutAlgorithmId });
              const leavesEngine = !value && engineOf();
              s.setLabEngine((value || null) as LayoutAlgorithmId | null);
              if (leavesEngine) void s.previewShape({ builtin: true });
            }}
          />
          <Show when={algorithm()}>
            {a => (
              <>
                <p class="hint">{a().short}</p>
                <For each={a().controls}>{key => ENGINE_CONTROLS[key]?.()}</For>
                <Slider label="Between shapes" key="nodeGap" min={8} max={96} step={4} />
              </>
            )}
          </Show>
          <Show when={s.fileMode() && !algorithm() && s.arrangeScope()}>
            <RecipeControls />
          </Show>
          <Show when={writes()}>{line => <code class="recipe-line next">{line()}</code>}</Show>
          <Show when={s.labEngine()}>
            <button type="button" class="button" onClick={() => runCommand('layout-rebuild')}>
              Preview rebuild <kbd>⇧L</kbd>
            </button>
          </Show>
        </section>
      </Show>
      <section class="arrange-field">
        <h3>Tidy</h3>
        <Show when={s.fileMode()}>
          <SelectField<LayoutAlgorithmId>
            label="Tidy with"
            value={s.doc.settings.algorithm}
            options={Engine.algorithms.map(a => [a.id, a.name] as const)}
            onChange={value => s.updateLayoutSettings({ algorithm: value })}
          />
          <p class="hint">{improver().short}</p>
        </Show>
        <Slider label="Largest move" key="maxMove" min={8} max={192} step={8} />
        <Slider label="Stay near the drawing" key="stability" min={0} max={100} step={5} />
        <Slider label="Solver effort" key="iterations" min={8} max={96} step={8} />
        <SelectField
          label="Order within a stage"
          value={s.doc.settings.ordering}
          options={[
            ['stable', 'Keep current order'],
            ['crossings', 'Reduce crossings'],
          ]}
          onChange={ordering => s.updateLayoutSettings({ ordering })}
        />
        <Show when={s.currentScope().scope !== 'all'}>
          <Checkbox
            label="Include one-hop neighbours"
            checked={s.labScope() === 'neighbourhood'}
            onChange={on => s.setLabScope(on ? 'neighbourhood' : 'auto')}
          />
        </Show>
        <Checkbox
          label="Respect arrow direction"
          checked={s.doc.settings.respectDirection}
          onChange={respectDirection => s.updateLayoutSettings({ respectDirection })}
        />
        <Checkbox
          label="Protect shapes moved by hand"
          checked={s.doc.settings.respectManual}
          onChange={respectManual => s.updateLayoutSettings({ respectManual })}
        />
        <Checkbox
          label="Let groups grow"
          checked={s.doc.settings.growContainers}
          onChange={growContainers => s.updateLayoutSettings({ growContainers })}
        />
      </section>
      <Show when={!s.fileMode()}>
        <IntentSummary />
      </Show>
    </div>
  );
}

/** The recipe's own settings. Each change previews, like Direction and Format. */
function RecipeControls() {
  const s = useDiagramSession();
  const shape = () => {
    s.fileScene();
    const id = s.arrangeScope();
    return id ? layoutShape(s.layoutPreview()?.file?.source ?? s.editSource(), id) : null;
  };
  return (
    <Show when={!s.rebuildBlocked() && shape()}>
      {current => (
        <>
          {/* A mind map or org chart spaces its people itself and takes no gap. */}
          <Show when={!['mindmap', 'orgchart'].includes(current().recipe)}>
            <RangeField
              label="Gap"
              min={8}
              max={120}
              step={4}
              value={current().gap ?? 28}
              onChange={gap => void s.previewShape({ gap })}
            />
          </Show>
          <Show when={current().recipe === 'flow'}>
            <SelectField
              label="Long runs"
              value={current().fold}
              options={[
                ['auto', 'Fold to fit'],
                ['never', 'Keep straight'],
              ]}
              onChange={fold => void s.previewShape({ fold })}
            />
          </Show>
        </>
      )}
    </Show>
  );
}

type RouteField = [keyof RoutingSettings, string, number, number, string?];

const ROUTE_SPACING: RouteField[] = [
  ['clearance', 'Around shapes', 4, 30],
  ['standoff', 'Before the first bend', 0, 40],
  ['portGap', 'At endpoints', 6, 28],
  ['edgeGap', 'Between lines', 4, 48],
];
const ROUTE_COSTS: RouteField[] = [
  ['crossingPenalty', 'Crossing', 0, 1200, 'Higher values prefer detours over crossings.'],
  ['bendPenalty', 'Bend', 0, 100],
  ['parallelPenalty', 'Close lines', 0, 60],
  ['sharedPenalty', 'Shared path', 0, 20],
  ['fanoutPenalty', 'Fan-out', 0, 160, 'Prefer different sides for separate branches.'],
  ['portStability', 'Changing sides', 0, 150],
];

function ExactRouting() {
  const s = useDiagramSession();
  const field = ([key, label, min, max, hint]: RouteField) => (
    <RangeField
      label={label}
      min={min}
      max={max}
      hint={hint}
      value={s.doc.settings.routing[key]}
      onChange={value => s.setRouting({ [key]: value }, 'Change routing settings')}
    />
  );
  return (
    <div class="stack">
      <section class="arrange-field">
        <h3>Spacing</h3>
        <For each={ROUTE_SPACING}>{field}</For>
      </section>
      <section class="arrange-field">
        <h3>Costs</h3>
        <For each={ROUTE_COSTS}>{field}</For>
        {field(['passes', 'Passes', 1, 5])}
      </section>
    </div>
  );
}

function LocalTools() {
  const s = useDiagramSession();
  return (
    <div class="arrange-actions wrap">
      <ActionButton command="timeline-toggle" label="Timeline" />
      <ActionButton command="brush-toggle" label="Brush" />
      <Show when={!s.fileMode()}>
        <ActionButton command="layout-checkpoint" label="Checkpoint" />
        <Show when={s.layoutCheckpoint()}>
          <ActionButton command="layout-restore" label="Restore" />
        </Show>
      </Show>
    </div>
  );
}
