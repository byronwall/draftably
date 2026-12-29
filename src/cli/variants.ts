/**
 * Layout variants for `draftably vary`: alternative `layout` and `routing` lines for a file,
 * each compiled, routed and measured as the CLI draws it, then ranked against the file as it is.
 *
 * A variant is a list of line edits, so applying one changes only the lines it names and keeps
 * comments, IDs and refinements. Everything here is deterministic: the same source gives the same
 * variants, in the same order, with the same numbers.
 */
import { timelineRoutes } from '../model/graph';
import { labelBoxes } from '../model/label-hits';
import { computeRoutes, type DrawnRoute } from '../model/routes';
import type { Rect } from '../model/types';
import { compile, compileParsed, type Diagnostic, type Scene } from '../dsl/compile';
import { drawnConflicts, sceneConflicts } from '../dsl/conflicts';
import type { CodeFiles } from '../model/code-src';
import { projectScene, visibleRects } from '../dsl/project';
import { declaration, layoutStatement, statements } from '../dsl/source-edits';
import { ExplorerLab } from '../engines/explorer-engine';
import { LayoutLab } from '../engines/layout-engine';
import {
  bare,
  ENGINE_PARAMS,
  ENGINES,
  parseModel,
  printStatement,
  readSource,
  ROUTING_PARAMS,
  type NearSide,
  type Statement,
  type Word,
} from '../dsl/syntax';
import { moves, type Move } from './moves';
import { renderSvg } from './svg';

/** One change to the source: attributes to set (a value) or remove (null) on one statement. */
export type Edit =
  /** A `recipe` (such as `cells`) replaces the line's recipe or engine and its settings. */
  | { kind: 'layout'; scope: string; recipe?: string; attrs: Record<string, string | null> }
  | { kind: 'routing'; attrs: Record<string, string | null> }
  | { kind: 'compare'; attrs: Record<string, string | null> }
  /** Attributes on a group's declaration, such as `frame=soft`. */
  | { kind: 'group'; id: string; attrs: Record<string, string | null> }
  /** Put one box or group beside another, on a line of its own. */
  | { kind: 'near'; id: string; ref: string; side: NearSide; gap: number }
  /** Remove a line, such as a refinement that `check` blames for a conflict. */
  | { kind: 'drop'; line: number };

/** A changed line: its number in the original file (0 for an added line), before and after. */
export interface LineChange {
  line: number;
  before?: string;
  after?: string;
}

export interface Metrics {
  width: number;
  height: number;
  crossings: number;
  bends: number;
  length: number;
  /** How many warnings `check --metrics` prints for this drawing, with the run's `--fit`. */
  warnings: number;
  /**
   * What counts against it when ranking: those warnings, less the ones about its shape and
   * crossings (ranked by their own measures), plus each soft group drawn in pieces.
   */
  faults: number;
  /** The faults that are not about distance: a long line saved never buys one of these. */
  conflicts: number;
  /** Pairs of connections that cross, as `check` lists them. */
  pairs: number;
  /** Labels drawn off their own line, or across the border of a group. */
  strays: number;
  /** Connections that arrive on a box's right or bottom side, against the reading order. */
  backward: number;
  /** Neighbours in one group, or on the canvas, with less than `TIGHT` between them. */
  tight: number;
  /** Mean distance, in px, each box moved from where the current file draws it. */
  moved: number;
}

export interface Variant {
  id: string;
  /** Short name, such as `layered down`. */
  title: string;
  /** Why it was tried, from the diagram's shape. */
  why: string;
  edits: Edit[];
  lines: LineChange[];
  metrics?: Metrics;
  /** Set when the variant does not compile; it is listed but never ranked first. */
  error?: string;
  tags: string[];
}

export interface Measured {
  variant: Variant;
  source: string;
  svg: string;
}

export type Prefer = 'fewer-crossings' | 'compact' | 'stable';

/** `--fit` targets: the width-to-height ratio the whole image should come close to. */
export { FITS, type Fit } from '../dsl/syntax';
import { FITS, type Fit } from '../dsl/syntax';

/** What "best" means for a run: the preference, and the target aspect when `--fit` is given. */
export interface Goal {
  prefer: Prefer;
  fit?: Fit;
}

/** How far an image's shape is from the target, on a log scale: 0 is a perfect fit. */
export const fitError = (m: Pick<Metrics, 'width' | 'height'>, fit: Fit) =>
  Math.abs(Math.log(m.width / m.height / FITS[fit]));

/** Whether a shape is so far from the target that `check` warns about it. */
const offShape = (m: Pick<Metrics, 'width' | 'height'>, fit: Fit) => {
  const aspect = m.width / m.height;
  return Math.max(aspect / FITS[fit], FITS[fit] / aspect) > 1.5;
};

// --- Edits -------------------------------------------------------------------------------------

/** Settings a built-in recipe keeps when an engine replaces it. */
const KEPT = ['direction', 'fold', 'min-width', 'min-height'];

function merged(s: Statement, attrs: Record<string, string | null>, recipe?: string): Statement {
  const next: Statement = { ...s, args: [...s.args], attrs: [...s.attrs] };
  if (recipe) {
    next.args = [next.args[0], bare(recipe)];
    next.attrs = [];
  }
  // An engine replaces a built-in recipe (`layout root flow gap=48`): drop the recipe and its gap.
  if ('engine' in attrs && s.command === 'layout' && s.args.length > 1) {
    next.args = next.args.slice(0, 1);
    next.attrs = next.attrs.filter(([k]) => KEPT.includes(k));
  }
  for (const [key, value] of Object.entries(attrs)) {
    const i = next.attrs.findIndex(([k]) => k === key);
    if (value === null) {
      if (i >= 0) next.attrs.splice(i, 1);
    } else if (i >= 0) next.attrs[i] = [key, bare(value)];
    else if (key === 'engine') next.attrs.unshift([key, bare(value)]);
    else next.attrs.push([key, bare(value)]);
  }
  // A stated direction keeps `fit=` from turning the drawing, so no rewritten line holds both.
  if (
    printStatement(next) !== printStatement(s) &&
    next.command === 'layout' &&
    next.attrs.some(([k, v]) => k === 'direction' && v.value !== 'auto')
  )
    next.attrs = next.attrs.filter(([k]) => k !== 'fit');
  return next;
}

const fresh = (command: string, args: Word[], attrs: Record<string, string | null>): Statement => ({
  kind: 'statement',
  command,
  args,
  attrs: Object.entries(attrs).flatMap(([k, v]) =>
    v === null ? [] : [[k, bare(v)] as [string, Word]],
  ),
  line: 0,
});

/**
 * Apply edits to `source` line by line. Untouched lines keep their exact text, so the result
 * differs from the file only where an edit names a statement. New statements go after the last
 * `layout` line, or at the end of the file.
 */
export function applyEdits(source: string, edits: Edit[]) {
  const doc = readSource(source),
    texts: Array<string | null> = source.split(/\r?\n/),
    added: string[] = [],
    changes: LineChange[] = [];
  const replace = (s: Statement, next: Statement) => {
    const after = printStatement(next);
    if (after === texts[s.line - 1]) return;
    changes.push({ line: s.line, before: texts[s.line - 1]!, after });
    texts[s.line - 1] = after;
  };
  for (const edit of edits) {
    if (edit.kind === 'drop') {
      const text = texts[edit.line - 1];
      if (text === undefined || text === null) continue;
      changes.push({ line: edit.line, before: text });
      texts[edit.line - 1] = null;
      continue;
    }
    if (edit.kind === 'near') {
      const { id, ref, side, gap } = edit;
      added.push(printStatement(fresh('near', [bare(id), bare(ref)], { side, gap: String(gap) })));
      continue;
    }
    const existing =
      edit.kind === 'layout'
        ? layoutStatement(doc, edit.scope)
        : edit.kind === 'group'
          ? declaration(doc, edit.id)
          : statements(doc).find(s => s.command === edit.kind);
    const recipe = edit.kind === 'layout' ? edit.recipe : undefined;
    if (existing) replace(existing, merged(existing, edit.attrs, recipe));
    // A missing group has nothing to change; layout, routing and compare lines are added.
    else if (edit.kind !== 'group') {
      const next =
        edit.kind === 'layout'
          ? // Without an engine a layout line needs a recipe; `flow` is the one with a direction.
            fresh(
              'layout',
              edit.attrs.engine && !recipe
                ? [bare(edit.scope)]
                : [bare(edit.scope), bare(recipe ?? 'flow')],
              edit.attrs,
            )
          : fresh(edit.kind, [], edit.attrs);
      if (next.attrs.length) added.push(printStatement(next));
    }
  }
  if (added.length) {
    const layouts = statements(doc).filter(s => s.command === 'layout' || s.command === 'routing');
    const at = layouts.length ? layouts.at(-1)!.line : texts.length;
    // Without layout lines, keep a blank line between the declarations and the new ones.
    const block = layouts.length ? added : ['', ...added];
    if (!layouts.length && texts.at(-1) === '') texts.splice(texts.length - 1, 0, ...block);
    else texts.splice(at, 0, ...block);
    for (const after of added) changes.push({ line: 0, after });
  }
  return { source: texts.filter(t => t !== null).join('\n'), changes };
}

// --- Shape -------------------------------------------------------------------------------------

/** What the diagram looks like, for choosing variants worth trying. */
export interface Shape {
  nodes: number;
  /** Framed groups: the ones that arrange their own members. */
  groups: number;
  /** Rank count along the longest chain of connections, ignoring returns. */
  ranks: number;
  /** Every node has at most one incoming connection and there is one start. */
  tree: boolean;
  /** One unbranched chain of two or more connections: one in and one out at every step. */
  chain: boolean;
  /** Mean edge label length, in characters. */
  labels: number;
  /** The scope the variants arrange: `root`, or a group given with `--scope`. */
  scope: string;
  /** The scope's recipe, when it is one an engine cannot replace (lanes, sequence, cells). */
  fixed?: string;
  /** The scope's current engine, or its recipe name. */
  layout: string;
  /** The scope's engine, when it has one rather than a built-in recipe. */
  engine?: string;
  direction: 'auto' | 'right' | 'down';
}

/** Ids inside `scope`'s subtree, or every object for `root`. */
function within(scene: Scene, scope: string) {
  const inside = (id: string): boolean => {
    for (let p = scene.byId.get(id)?.parent; p; p = scene.byId.get(p)?.parent) {
      if (p === scope) return true;
      if (p === 'root') return false;
    }
    return false;
  };
  return new Set(scene.model.objects.filter(o => scope === 'root' || inside(o.id)).map(o => o.id));
}

/**
 * Longest chain of connections starting at each node, by depth-first search; an edge back into
 * the current path is a return and is not followed.
 */
function depths(edges: Array<{ source: string; target: string }>) {
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
  const depth = new Map<string, number>(),
    open = new Set<string>();
  let cyclic = false;
  const visit = (id: string): number => {
    if (depth.has(id)) return depth.get(id)!;
    open.add(id);
    let best = 1;
    for (const next of out.get(id) ?? []) {
      if (open.has(next)) {
        cyclic = true;
        continue;
      }
      best = Math.max(best, 1 + visit(next));
    }
    open.delete(id);
    depth.set(id, best);
    return best;
  };
  for (const e of edges) visit(e.source);
  return { depth, cyclic };
}

/** The shape of `scope`'s subtree: the whole diagram for `root`. */
export function shapeOf(scene: Scene, scope = 'root'): Shape {
  const m = scene.model,
    members = within(scene, scope),
    nodes = m.objects.filter(o => o.type === 'node' && members.has(o.id)),
    ids = new Set(nodes.map(n => n.id)),
    edges = m.edges.filter(e => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
  const incoming = new Map<string, number>();
  for (const e of edges) incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  const { depth, cyclic } = depths(edges);
  const ranks = Math.max(0, ...nodes.map(n => depth.get(n.id) ?? 1));
  const starts = nodes.filter(n => !incoming.get(n.id)).length;
  const outgoing = new Map<string, number>();
  for (const e of edges) outgoing.set(e.source, (outgoing.get(e.source) ?? 0) + 1);
  const root = m.layouts.find(l => l.scope === scope);
  const labelled = edges.filter(e => e.label);
  return {
    nodes: nodes.length,
    groups: m.objects.filter(o => o.type === 'group' && !o.frame && members.has(o.id)).length,
    ranks,
    tree: !cyclic && starts === 1 && nodes.every(n => (incoming.get(n.id) ?? 0) <= 1),
    chain:
      !cyclic &&
      edges.length >= 2 &&
      ranks === edges.length + 1 &&
      nodes.every(n => (incoming.get(n.id) ?? 0) <= 1 && (outgoing.get(n.id) ?? 0) <= 1),
    labels: labelled.length
      ? labelled.reduce((sum, e) => sum + e.label.length, 0) / labelled.length
      : 0,
    scope,
    ...(root && ['lanes', 'sequence', 'cells', 'timeline'].includes(root.algorithm) && !root.engine
      ? { fixed: root.algorithm }
      : root?.mindmap
        ? { fixed: 'mindmap' }
        : root?.orgchart
          ? { fixed: 'orgchart' }
          : {}),
    layout: root?.engine?.algorithm ?? root?.algorithm ?? (scope === 'root' ? 'flow' : 'column'),
    ...(root?.engine ? { engine: root.engine.algorithm } : {}),
    direction: root?.direction ?? 'auto',
  };
}

// --- Candidates --------------------------------------------------------------------------------

/** The engine a scope's sweeps use when they don't name one. */
const defaultEngine = (shape: Shape) =>
  shape.engine ?? (shape.groups ? 'compound-flow' : 'layered');

/** Name a variant by the settings it sets. */
export const titleOf = (edits: Edit[]) =>
  edits
    .map(e =>
      e.kind === 'drop'
        ? `no line ${e.line}`
        : e.kind === 'near'
          ? `${e.id} ${e.side} ${/right|left/.test(e.side) ? 'of ' : ''}${e.ref}`
          : (e.kind === 'group'
              ? `${e.id} `
              : e.kind === 'compare'
                ? 'compare '
                : e.kind === 'layout' && (e.recipe || e.scope !== 'root')
                  ? `${e.scope} ${e.recipe ? `${e.recipe} ` : ''}`
                  : '') +
            Object.entries(e.attrs)
              .map(([k, v]) =>
                v === null ? `no ${k}` : k === 'engine' || k === 'direction' ? v : `${k}=${v}`,
              )
              .join(' '),
    )
    .join(', ');

/**
 * Variants likely to suit this shape: an engine for its structure in both reading directions,
 * plus a few settings aimed at what the shape suggests. More are tried than shown; ranking keeps
 * the best ones that differ.
 */
export function suggestions(
  shape: Shape,
  base: Pick<Metrics, 'crossings'>,
  goal: Goal = { prefer: 'fewer-crossings' },
): Array<Pick<Variant, 'edits' | 'why'>> {
  const out: Array<Pick<Variant, 'edits' | 'why'>> = [];
  // A stricter router only helps a drawing that has crossings; routing is the whole file's.
  const router =
    base.crossings && shape.scope === 'root'
      ? [
          {
            edits: [{ kind: 'routing', attrs: { 'crossing-penalty': '900' } } as Edit],
            why: `keep the layout, route around its ${base.crossings} crossing${base.crossings > 1 ? 's' : ''} harder`,
          },
        ]
      : [];
  if (shape.fixed) {
    if (shape.scope === 'root')
      out.push(...router, {
        edits: [{ kind: 'routing', attrs: { 'edge-gap': '28' } }],
        why: `a ${shape.fixed} root keeps its layout; more room between parallel lines`,
      });
    return out;
  }
  const layout = (attrs: Record<string, string | null>): Edit => ({
    kind: 'layout',
    scope: shape.scope,
    attrs,
  });
  const engine = defaultEngine(shape),
    because = shape.groups ? `${shape.groups} group${shape.groups > 1 ? 's' : ''}` : 'no groups';
  // A wide target reads across first, a tall one down; ties keep the reading direction of rows.
  const tall = goal.fit !== undefined && FITS[goal.fit] < 1.2,
    lead = tall ? 'down' : 'right';
  for (const direction of tall ? ['down', 'right'] : ['right', 'down'])
    out.push({ edits: [layout({ engine, direction })], why: `${because}, reading ${direction}` });
  if (goal.fit) {
    // Only the spring and grid engines follow `aspect`; the ranked engines keep their bands.
    const aspect = ENGINE_PARAMS.aspect as { choices: readonly string[] },
      near = [...aspect.choices].sort(
        (a, b) =>
          Math.abs(Math.log(+a / FITS[goal.fit!])) - Math.abs(Math.log(+b / FITS[goal.fit!])),
      )[0],
      shaped = shape.groups ? 'compound-spring' : 'grid';
    out.push({
      edits: [layout({ engine: shaped, aspect: near })],
      why: `--fit ${goal.fit}: ${shaped} follows aspect ${near}`,
    });
  }
  out.push({
    edits: [layout({ engine, direction: lead, ordering: 'crossings' })],
    why: 'order each rank to cut crossings',
  });
  // A spring or grid root places groups by area, so a directed graph through them can stagger
  // and bend. compound-flow keeps each group whole and ranks the groups by their connections,
  // which lines up sibling inputs and outputs and straightens an unbranched chain.
  if (shape.groups && engine !== 'compound-flow' && shape.ranks > 1)
    out.push({
      edits: [layout({ engine: 'compound-flow', direction: null })],
      why: 'keep the groups, rank them by their connections',
    });
  // An unbranched chain through groups draws as one straight line when it reads across.
  if (shape.groups && shape.chain && !(engine === 'compound-flow' && lead === 'right'))
    out.push({
      edits: [layout({ engine: 'compound-flow', direction: 'right' })],
      why: `an unbranched chain of ${shape.ranks} steps through groups, on one straight line`,
    });
  if (shape.groups)
    out.push({
      edits: [layout({ engine: 'layered', direction: 'right' })],
      why: 'ignore group packing, rank by connections',
    });
  if (shape.ranks >= 5 && shape.ranks >= shape.nodes * 0.6) {
    out.push({
      edits: [layout({ engine: 'flow', direction: 'right' })],
      why: `a chain of ${shape.ranks} steps`,
    });
    out.push({
      edits: [layout({ engine: 'flow', direction: 'right', fold: 'never' })],
      why: `a chain of ${shape.ranks} steps, kept on one line`,
    });
  }
  if (shape.tree && shape.nodes >= 4)
    out.push({
      edits: [layout({ engine: 'tree', direction: 'down' })],
      why: 'a tree with one start',
    });
  if (shape.labels > 14)
    out.push({
      edits: [layout({ engine, direction: 'right', 'rank-gap': '88' })],
      why: `long connection labels (${Math.round(shape.labels)} characters on average)`,
    });
  out.push(...router);
  return out;
}

/** One `--try` axis: a source setting and the values to try. */
export interface Axis {
  key: string;
  values: string[];
}

const DIRECTIONS = ['right', 'down'];

/** The shared step values for a setting: the same ones the viewer's Compare sweeps. */
function steps(key: string): string[] | undefined {
  if (key === 'engine') return [...ENGINES];
  if (key === 'direction') return DIRECTIONS;
  const engine = ENGINE_PARAMS[key],
    route = ROUTING_PARAMS[key];
  const def = engine
    ? ExplorerLab.layoutParams[engine.key]
    : route && ExplorerLab.routeParams[route.key];
  if (def) return def.values.map(String);
  const p = engine ?? route;
  if (p && 'choices' in p && p.choices.length) return [...p.choices];
  return undefined;
}

/**
 * Read `--try key=a,b`, or `--try key` for the shared steps. Keys are source attribute names:
 * `engine`, `direction`, a `layout` engine setting or a `routing` setting.
 */
export function parseTry(text: string): Axis {
  const [key, list] = text.split('=', 2);
  const engine = ENGINE_PARAMS[key],
    route = ROUTING_PARAMS[key];
  if (key !== 'engine' && key !== 'direction' && (!engine || key === 'root') && !route)
    throw Error(
      `--try ${key}: not a setting. Use engine, direction, ${Object.keys(ENGINE_PARAMS)
        .filter(k => k !== 'root')
        .join(', ')}, or a routing setting (${Object.keys(ROUTING_PARAMS).join(', ')}).`,
    );
  const values =
    list === undefined
      ? steps(key)
      : list
          .split(',')
          .map(v => v.trim())
          .filter(Boolean);
  if (!values?.length) throw Error(`--try ${key} needs values: --try ${key}=a,b.`);
  const p = engine ?? route;
  for (const v of values) {
    const ok =
      key === 'engine'
        ? ENGINES.includes(v as never)
        : key === 'direction'
          ? [...DIRECTIONS, 'auto'].includes(v)
          : 'choices' in p!
            ? p.choices.includes(v)
            : Number.isFinite(Number(v)) && +v >= p!.min && +v <= p!.max;
    if (!ok)
      throw Error(
        `--try ${key}=${v}: ${
          key === 'engine'
            ? `use ${ENGINES.join(', ')}`
            : key === 'direction'
              ? 'use right, down or auto'
              : 'choices' in p!
                ? `use ${p.choices.join(', ')}`
                : `use ${p!.min} to ${p!.max}`
        }.`,
      );
  }
  return { key, values: [...new Set(values)] };
}

/**
 * Every combination of one or two axes, in order: the first axis varies fastest. A layout
 * setting on a scope without an engine also sets the scope's engine, since built-in recipes
 * take no engine settings.
 */
export function sweep(shape: Shape, axes: Axis[]): Array<Pick<Variant, 'edits' | 'why'>> {
  if (axes.length > 2) throw Error('Use at most two --try axes.');
  if (axes.length === 2 && axes[0].key === axes[1].key)
    throw Error('Use two different --try settings.');
  const count = axes.reduce((n, a) => n * a.values.length, 1);
  if (count > 12) throw Error(`That sweep has ${count} variants. Keep it to 12 or fewer.`);
  const layoutKeys = axes.filter(a => !ROUTING_PARAMS[a.key]);
  // A mind map reads either way, so it may vary its direction.
  const turns = shape.fixed === 'mindmap' && layoutKeys.every(a => a.key === 'direction');
  if (layoutKeys.length && shape.fixed && shape.fixed !== 'lanes' && !turns)
    throw Error(`The ${shape.scope} scope uses ${shape.fixed}; only routing settings vary there.`);
  const needsEngine =
    layoutKeys.some(a => a.key !== 'direction') &&
    !layoutKeys.some(a => a.key === 'engine') &&
    !shape.engine;
  const [a, b] = axes;
  const out: Array<Pick<Variant, 'edits' | 'why'>> = [];
  for (const bv of b ? b.values : [undefined])
    for (const av of a.values) {
      const set: Array<[string, string]> = [
        [a.key, av],
        ...(b ? [[b.key, bv!] as [string, string]] : []),
      ];
      const layoutAttrs: Record<string, string> = needsEngine
          ? { engine: defaultEngine(shape) }
          : {},
        routingAttrs: Record<string, string> = {};
      for (const [k, v] of set) (ROUTING_PARAMS[k] ? routingAttrs : layoutAttrs)[k] = v;
      const edits: Edit[] = [
        ...(Object.keys(layoutAttrs).length
          ? [{ kind: 'layout', scope: shape.scope, attrs: layoutAttrs } as Edit]
          : []),
        ...(Object.keys(routingAttrs).length
          ? [{ kind: 'routing', attrs: routingAttrs } as Edit]
          : []),
      ];
      out.push({
        edits,
        why: `--try ${set.map(([k, v]) => `${k}=${v}`).join(' ')}${needsEngine ? ` (with engine=${defaultEngine(shape)})` : ''}`,
      });
    }
  return out;
}

/**
 * The documented broad sweep: `layered`, `compound-flow` and `flow`, plus `tree` for a tree with
 * one start, each reading right and then down. Always the same list for the same shape.
 */
export function grid(shape: Shape): Array<Pick<Variant, 'edits' | 'why'>> {
  // Lanes are one more option: the file as it is (v0) keeps them, the grid tries engines.
  if (shape.fixed && shape.fixed !== 'lanes')
    throw Error(`The ${shape.scope} scope uses ${shape.fixed}; --grid varies engines.`);
  const engines = ['layered', 'compound-flow', 'flow', ...(shape.tree ? ['tree'] : [])];
  return engines.flatMap(engine =>
    DIRECTIONS.map(direction => ({
      edits: [{ kind: 'layout', scope: shape.scope, attrs: { engine, direction } } as Edit],
      why: `--grid: ${engine} reading ${direction}`,
    })),
  );
}

type AttrEdit = Exclude<Edit, { kind: 'drop' | 'near' }>;

/** The statement an edit changes, as a key: `layout:root`, `group:ns_ops`, `routing:`. */
const target = (e: AttrEdit) =>
  `${e.kind}:${e.kind === 'layout' ? e.scope : e.kind === 'group' ? e.id : ''}`;

/**
 * Variants the file itself calls for, beyond its layout lines:
 *
 * - **Conflicting refinements:** when `check` blames refinement lines for drawing conflicts,
 *   one variant drops those lines and lets layout place the objects.
 * - **Compare panels:** a file with a `compare` line gets both panel directions.
 * - **Fewer containers:** soften leaf groups and groups whose members span more than one rank,
 *   never the group that holds most of the drawing. Only groups with no `layout` or position
 *   lines of their own qualify, so applying it changes only `group` lines.
 * - **Cells for a list:** a group of three or more plain boxes, none an edge end, packs into
 *   `cells columns=2`; edges still reach the group. Its own `layout` line changes, or one is added.
 */
export function autoVariants(scene: Scene, conflicts: Diagnostic[]) {
  const m = scene.model,
    out: Array<Pick<Variant, 'edits' | 'why'>> = [];
  const hintLines = new Set(m.hints.map(h => h.line)),
    blamed = [
      ...new Set(conflicts.flatMap(d => (d.line && hintLines.has(d.line) ? [d.line] : []))),
    ];
  if (blamed.length)
    out.push({
      edits: blamed.sort((a, b) => a - b).map(line => ({ kind: 'drop', line }) as Edit),
      why: `drop the refinement${blamed.length > 1 ? 's' : ''} on line${blamed.length > 1 ? 's' : ''} ${blamed.join(', ')} that check blames for ${conflicts.length} conflict${conflicts.length > 1 ? 's' : ''}`,
    });
  // A marked file draws one merged picture unless a `compare` line splits it into panels.
  const compare = m.appearance.compare,
    marked = [...m.objects, ...m.edges].some(o => o.status);
  if (compare || marked)
    for (const direction of ['right', 'down'])
      if (compare?.direction !== direction)
        out.push({
          edits: [{ kind: 'compare', attrs: { direction } }],
          why: `${compare ? 'compare' : 'change marks as'} panels ${direction === 'right' ? 'side by side' : 'stacked'}`,
        });
  const root = m.layouts.find(l => l.scope === 'root');
  if (root && ['lanes', 'sequence', 'timeline'].includes(root.algorithm)) return out;
  const ends = new Set(m.edges.flatMap(e => [e.source, e.target])),
    hinted = new Set(m.hints.flatMap(h => ('ids' in h ? h.ids : [h.id]))),
    plain = (o: (typeof m.objects)[number]) =>
      o.type === 'node' &&
      !o.code &&
      (o.shape === 'box' || o.shape === 'pill') &&
      !ends.has(o.id) &&
      !hinted.has(o.id);
  for (const g of m.objects) {
    if (g.type !== 'group' || g.frame) continue;
    const own = m.layouts.find(l => l.scope === g.id),
      kids = m.objects.filter(o => o.parent === g.id);
    if (own?.algorithm === 'cells' || kids.length < 3 || !kids.every(plain)) continue;
    out.push({
      edits: [{ kind: 'layout', scope: g.id, recipe: 'cells', attrs: { columns: '2' } }],
      why: `pack the ${kids.length} boxes in ${g.id}, none an edge end, into a grid`,
    });
  }
  const groups = m.objects.filter(o => o.type === 'group'),
    nodes = m.objects.filter(o => o.type === 'node'),
    parent = new Map(m.objects.map(o => [o.id, o.parent]));
  const inside = (id: string, g: string) => {
    for (let p = parent.get(id); p && p !== 'root'; p = parent.get(p)) if (p === g) return true;
    return false;
  };
  const placed = new Set([
    ...m.layouts.map(l => l.scope),
    ...m.hints.flatMap(h => [
      ...('ids' in h ? h.ids : [h.id]),
      ...('ref' in h ? [h.ref] : []),
      ...('scope' in h ? [h.scope] : []),
    ]),
  ]);
  const { depth } = depths(m.edges.filter(e => e.source !== e.target));
  const members = (g: string) => nodes.filter(n => inside(n.id, g));
  const biggest = [...groups].sort((a, b) => members(b.id).length - members(a.id).length)[0];
  const open = groups.filter(
    g =>
      !g.frame && !placed.has(g.id) && !(g === biggest && members(g.id).length * 2 >= nodes.length),
  );
  const leaves = open.filter(g => !groups.some(o => o.parent === g.id)),
    spanning = open.filter(g => new Set(members(g.id).map(n => depth.get(n.id) ?? 1)).size > 1);
  // Leaf groups alone first: softening a group that holds boxes moves those boxes too.
  const sets = [leaves, [...new Set([...leaves, ...spanning])]].filter(
    (set, i, all) => set.length && (i === 0 || set.length !== all[0].length),
  );
  for (const set of sets)
    out.push({
      edits: set.map(g => ({ kind: 'group', id: g.id, attrs: { frame: 'soft' } }) as Edit),
      why: `fewer containers: soften ${set.length > 1 ? 'groups' : 'group'} ${set.map(g => g.id).join(', ')}`,
    });
  return out;
}

/** Merge edits: later attributes win on the same statement. */
function combine(a: Edit[], b: AttrEdit[]): Edit[] {
  const out = a.map(e => ('attrs' in e ? { ...e, attrs: { ...e.attrs } } : e));
  for (const e of b) {
    const same = out.find((x): x is AttrEdit => 'attrs' in x && target(x) === target(e));
    if (same) Object.assign(same.attrs, e.attrs);
    else out.push({ ...e, attrs: { ...e.attrs } });
  }
  return out;
}

/** The shared steps just above and below a setting's current value (or the engine default). */
function nextSteps(key: string, current: string | null | undefined) {
  const list = steps(key)!.map(Number),
    now = Number(
      current ?? LayoutLab.defaults[ENGINE_PARAMS[key].key as keyof typeof LayoutLab.defaults],
    );
  return [list.find(x => x > now), [...list].reverse().find(x => x < now)].flatMap(x =>
    x === undefined ? [] : [String(x)],
  );
}

/**
 * Small changes around a variant from an earlier run (`--from`): the variant itself, the other
 * direction, the other rank ordering and folding, a gap step either way, and a stricter router.
 * Each keeps the variant's own edits, so applying one still changes only those lines.
 */
export function neighbors(
  shape: Shape,
  from: { id: string; edits: Edit[] },
): Array<Pick<Variant, 'edits' | 'why'>> {
  const own = from.edits.find(e => e.kind === 'layout') as
      Extract<Edit, { kind: 'layout' }> | undefined,
    attrs = own?.attrs ?? {},
    engine = attrs.engine ?? shape.engine,
    layout = (set: Record<string, string>) =>
      combine(from.edits, [
        {
          kind: 'layout',
          scope: shape.scope,
          attrs: { ...(engine ? {} : { engine: defaultEngine(shape) }), ...set },
        },
      ]);
  // Ids are given again after this run, so name the variant this one came from plainly.
  const was = `the earlier ${from.id}`;
  const out: Array<Pick<Variant, 'edits' | 'why'>> = [
    { edits: from.edits, why: `${was} as it was` },
  ];
  if (!shape.fixed) {
    const direction = attrs.direction ?? shape.direction;
    out.push({
      edits: layout({ direction: direction === 'down' ? 'right' : 'down' }),
      why: `${was}, the other direction`,
    });
    out.push({
      edits: layout({ ordering: attrs.ordering === 'crossings' ? 'stable' : 'crossings' }),
      why: `${was}, the other rank ordering`,
    });
    if (['flow', 'layered', 'compound-flow'].includes(engine ?? defaultEngine(shape)))
      out.push({
        edits: layout({ fold: attrs.fold === 'never' ? 'auto' : 'never' }),
        why: `${was}, ${attrs.fold === 'never' ? 'folding long runs' : 'one line, no folding'}`,
      });
    for (const key of ['rank-gap', 'node-gap', ...(shape.groups ? ['group-gap'] : [])])
      for (const v of nextSteps(key, attrs[key]))
        out.push({ edits: layout({ [key]: v }), why: `${was}, ${key}=${v}` });
  }
  if (shape.scope === 'root')
    for (const [key, v] of [
      ['crossing-penalty', '900'],
      ['edge-gap', '28'],
    ])
      out.push({
        edits: combine(from.edits, [{ kind: 'routing', attrs: { [key]: v } }]),
        why: `${was}, routing ${key}=${v}`,
      });
  return out;
}

// --- Measuring ---------------------------------------------------------------------------------

const centers = (rects: Map<string, Rect>) => {
  const all = [...rects.values()],
    x0 = Math.min(...all.map(r => r.x)),
    y0 = Math.min(...all.map(r => r.y));
  return new Map(
    [...rects].map(([id, r]) => [id, { x: r.x + r.w / 2 - x0, y: r.y + r.h / 2 - y0 }]),
  );
};

/** What `check` reads besides the source, so a variant is drawn and judged as the file is. */
export interface CheckContext {
  /** The files `src=` lines name. */
  files?: CodeFiles;
  /** Notes about the file on disk, such as a broken link. Layout lines don't change them. */
  fileNotes?: Diagnostic[];
  /** `--fit`, for the aspect warning. */
  fit?: Fit;
}

/** Warnings the ranking already weighs by a measure: the target shape and the crossing count. */
const MEASURED = new Set(['aspect', 'fit-direction', 'crossing']);
/** Warnings that a line or box sits far off, which `improves` never trades a conflict for. */
const DISTANCE = new Set(['stranded', 'detour']);

interface Drawn {
  scene: Scene;
  metrics: Omit<Metrics, 'moved'>;
  /** Every note `check --metrics` gives the drawing, bar its advice about other layouts. */
  notes: Diagnostic[];
  routes: DrawnRoute[];
  rects: Map<string, Rect>;
  /** Node ids, for the per-node checks. */
  nodes: string[];
  centers: Map<string, { x: number; y: number }>;
  /** Rounded geometry, to spot variants that draw the same picture. */
  key: string;
  svg: string;
}

/** Compile, route and draw `source` as the CLI does, and measure the drawing. */
export async function draw(source: string, context: CheckContext = {}): Promise<Drawn> {
  const scene = await compile(source, context.files);
  const errors = scene.diagnostics.filter(d => d.level === 'error');
  if (errors.length) throw Error(errors.map(d => d.message).join(' '));
  const doc = projectScene(scene),
    { vg, rects } = visibleRects(doc),
    { routes, result } = computeRoutes(doc, vg, rects, { previous: [] });
  const onChart = timelineRoutes(doc, rects),
    drawnBends = onChart.reduce((n, r) => n + r.points.length - 2, 0),
    drawnLength = onChart.reduce(
      (n, r) =>
        n +
        r.points
          .slice(1)
          .reduce((m, p, i) => m + Math.hypot(p.x - r.points[i].x, p.y - r.points[i].y), 0),
      0,
    );
  const svg = renderSvg(doc);
  const size = /width="(\d+(?:\.\d+)?)" height="(\d+(?:\.\d+)?)"/.exec(svg)!;
  const c = centers(rects);
  const shown: Omit<Drawn, 'metrics' | 'notes' | 'key'> = {
    scene,
    routes,
    rects,
    nodes: doc.graph.nodes.map(n => n.id),
    centers: c,
    svg,
  };
  const measured = {
    width: Math.round(Number(size[1])),
    height: Math.round(Number(size[2])),
    crossings: result.report.crossings,
  };
  const notes = [
    ...scene.diagnostics,
    ...(context.fileNotes ?? []),
    ...drawnConflicts(scene, doc, rects, routes),
  ];
  notes.push(...qualityNotes({ ...shown, metrics: measured }, context.fit));
  // A soft group drawn in pieces no longer reads as one group, though `check` only notes it.
  const faults = notes.filter(
    d => (d.level === 'warning' && !MEASURED.has(d.code)) || d.code === 'soft-split',
  );
  return {
    ...shown,
    notes,
    metrics: {
      ...measured,
      // A timeline's own lines are drawn without the router, so their bends and length add here.
      bends: result.report.bends + drawnBends,
      length: Math.round(result.report.length + drawnLength),
      warnings: notes.filter(d => d.level === 'warning').length,
      faults: faults.length,
      conflicts: faults.filter(d => !DISTANCE.has(d.code)).length,
      pairs: notes.filter(d => d.code === 'crossing').length,
      strays: labelBoxes(routes).filter(l => strays(l.route, l.box, rects)).length,
      backward: routes.filter(arrivesBackward).length,
      tight: tightPairs(scene, rects),
    },
    // The image size too: compare panels change the picture, not the geometry.
    key: [`${size[1]}x${size[2]}`, ...c]
      .map(x =>
        typeof x === 'string' ? x : `${x[0]}:${Math.round(x[1].x / 4)},${Math.round(x[1].y / 4)}`,
      )
      .concat(
        routes.map(r =>
          r.points.map(p => `${Math.round(p.x / 4)},${Math.round(p.y / 4)}`).join(' '),
        ),
      )
      .join('|'),
  };
}

/** A route's length, along its points. */
const routeLength = (r: DrawnRoute) =>
  r.points
    .slice(1)
    .reduce((n, p, i) => n + Math.abs(p.x - r.points[i].x) + Math.abs(p.y - r.points[i].y), 0);

/** Gap between two boxes, 0 when they touch or overlap. */
const gapBetween = (a: Rect, b: Rect) =>
  Math.hypot(
    Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)),
    Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)),
  );

/** Whether a line's label sits clear of the line, or across the border of a group. */
function strays({ points, from, to }: DrawnRoute, l: Rect, rects: Map<string, Rect>) {
  const onLine = points.slice(1).some((p, i) => {
    const q = points[i];
    return (
      Math.max(p.x, q.x) >= l.x - 0.5 &&
      Math.min(p.x, q.x) <= l.x + l.w + 0.5 &&
      Math.max(p.y, q.y) >= l.y - 0.5 &&
      Math.min(p.y, q.y) <= l.y + l.h + 0.5
    );
  });
  if (!onLine) return true;
  return [...rects].some(([id, r]) => {
    if (id === from || id === to) return false;
    const touches = l.x < r.x + r.w && l.x + l.w > r.x && l.y < r.y + r.h && l.y + l.h > r.y,
      inside = l.x > r.x && l.x + l.w < r.x + r.w && l.y > r.y && l.y + l.h < r.y + r.h;
    return touches && !inside;
  });
}

/** Two boxes closer than this read as one block. Pushing boxes apart leaves 12px (`MIN_GAP`). */
const TIGHT = 16;

function tightPairs(scene: Scene, rects: Map<string, Rect>) {
  const rows = new Map<string, Rect[]>();
  for (const o of scene.model.objects) {
    const r = rects.get(o.id);
    if (r && !o.frame) rows.set(o.parent, [...(rows.get(o.parent) ?? []), r]);
  }
  let n = 0;
  for (const list of rows.values())
    for (const [i, a] of list.entries())
      for (const b of list.slice(i + 1)) if (gapBetween(a, b) < TIGHT) n++;
  return n;
}

/** Whether a line's last run heads left or up. A flow reads right and down (FEEL.md). */
function arrivesBackward({ points }: DrawnRoute) {
  const p = points[points.length - 2],
    q = points[points.length - 1];
  return q.x < p.x - 0.5 || q.y < p.y - 0.5;
}

/** Whether `b` comes before `a` in reading order: left of it and not below, or above and not right. */
function comesBefore(b: Rect, a: Rect) {
  const left = b.x + b.w <= a.x,
    above = b.y + b.h <= a.y;
  return (left && b.y < a.y + a.h) || (above && b.x < a.x + a.w);
}

/** A route longer than this many times the distance between its ends, and this much longer, is a detour. */
const DETOUR_RATIO = 2.5,
  DETOUR_EXTRA = 300;
/** A node this far from every node it connects to is stranded. */
const STRANDED_GAP = 480;
/** Without `--fit`, an image taller than this many times its width is extreme. */
const EXTREME_ASPECT = 3;
/**
 * Most diagrams are read in a page or chat column about this wide. A drawing wider than this and
 * wider than WIDE_ASPECT:1 shrinks to fit it, and its text shrinks with it.
 */
const COLUMN_WIDTH = 960,
  WIDE_ASPECT = 2;

/** Whether a drawing shrinks, text and all, to fit a page or chat column. */
export const tooWide = (m: Pick<Metrics, 'width' | 'height'>) =>
  m.width / m.height > WIDE_ASPECT && m.width > COLUMN_WIDTH;

/** Whether a drawing is an extreme strip down the page. */
const tooTall = (m: Pick<Metrics, 'width' | 'height'>) => m.width / m.height < 1 / EXTREME_ASPECT;

/** The height of a laptop's viewport. */
const VIEWPORT_HEIGHT = 900;

/**
 * Whether a drawing runs down past one screen where the file does not, so its reader has to scroll
 * or zoom out. `--fit page` and `tall` ask for that.
 */
const outgrowsScreen = (m: Metrics, base: Metrics, fit?: Fit) =>
  !(fit && FITS[fit] < 1) &&
  m.height > m.width &&
  m.height > Math.max(VIEWPORT_HEIGHT, base.height * 1.15);

/** Whether a drawing is an extreme strip down the page, or across it and wider than a column. */
const isStrip = (m: Pick<Metrics, 'width' | 'height'>) =>
  tooTall(m) || (m.width / m.height > EXTREME_ASPECT && m.width > COLUMN_WIDTH);

/**
 * Warnings about how a drawing reads, beyond what `check` reports by default: lines that cross,
 * routes that detour far past the distance between their ends, a node far from everything it
 * connects to, and an aspect ratio far from `fit` (or extreme without one).
 */
export function qualityNotes(
  d: Pick<Drawn, 'routes' | 'rects' | 'nodes'> & {
    metrics: Pick<Metrics, 'width' | 'height'>;
  },
  fit?: Fit,
): Diagnostic[] {
  const notes: Diagnostic[] = [],
    warn = (code: string, message: string, ids: string[]) =>
      notes.push({ level: 'warning', code, message, ids });
  // Crossings: an upright segment of one route strictly across a level segment of another.
  const segs = d.routes.map(r => r.points.slice(1).map((p, i) => [r.points[i], p] as const));
  for (let i = 0; i < d.routes.length; i++)
    for (let j = i + 1; j < d.routes.length; j++) {
      const a = d.routes[i],
        b = d.routes[j];
      if ([a.from, a.to].some(e => e === b.from || e === b.to)) continue;
      const hit = segs[i].some(s => segs[j].some(t => crosses(s, t) || crosses(t, s)));
      if (hit) warn('crossing', `Edges ${a.id} and ${b.id} cross.`, [a.id, b.id]);
    }
  for (const r of d.routes) {
    const p = r.points[0],
      q = r.points[r.points.length - 1],
      straight = Math.abs(p.x - q.x) + Math.abs(p.y - q.y),
      length = routeLength(r);
    if (length > DETOUR_RATIO * straight && length - straight > DETOUR_EXTRA)
      warn(
        'detour',
        `Edge ${r.id} (${r.from} -> ${r.to}) runs ${Math.round(length)}px to cover ${Math.round(straight)}px.`,
        [r.id],
      );
  }
  const neighbours = new Map<string, Set<string>>();
  for (const r of d.routes)
    for (const [a, b] of [
      [r.from, r.to],
      [r.to, r.from],
    ])
      neighbours.set(a, (neighbours.get(a) ?? new Set()).add(b));
  for (const id of d.nodes) {
    const box = d.rects.get(id),
      near = [...(neighbours.get(id) ?? [])].flatMap(n =>
        d.rects.get(n) ? [d.rects.get(n)!] : [],
      );
    if (!box || !near.length) continue;
    const gap = Math.min(...near.map(n => gapBetween(box, n)));
    if (gap > STRANDED_GAP)
      warn('stranded', `${id} is ${Math.round(gap)}px from the nearest node it connects to.`, [id]);
  }
  const aspect = d.metrics.width / d.metrics.height;
  if (fit) {
    const target = FITS[fit];
    if (offShape(d.metrics, fit))
      warn(
        'aspect',
        `The drawing is ${d.metrics.width}×${d.metrics.height} (aspect ${aspect.toFixed(2)}); --fit ${fit} wants about ${target}. Try draftably vary --fit ${fit}.`,
        [],
      );
  } else if (tooWide(d.metrics))
    warn(
      'aspect',
      `The drawing is ${d.metrics.width}×${d.metrics.height} (aspect ${aspect.toFixed(2)}). In a ${COLUMN_WIDTH}px page or chat column it draws at ${Math.round((COLUMN_WIDTH / d.metrics.width) * 100)}% of its size, so its text shrinks. Add fit=slide to the layout root line, or run draftably vary, unless the user wants a wide drawing.`,
      [],
    );
  else if (tooTall(d.metrics))
    warn(
      'aspect',
      `The drawing is ${d.metrics.width}×${d.metrics.height} (aspect ${aspect.toFixed(2)}). Try draftably vary --fit page (or square).`,
      [],
    );
  return notes;
}

/** Whether level segment `s` and upright segment `t` cross strictly inside both. */
function crosses(
  s: readonly [{ x: number; y: number }, { x: number; y: number }],
  t: readonly [{ x: number; y: number }, { x: number; y: number }],
) {
  if (s[0].y !== s[1].y || t[0].x !== t[1].x) return false;
  const [x0, x1] = [Math.min(s[0].x, s[1].x), Math.max(s[0].x, s[1].x)],
    [y0, y1] = [Math.min(t[0].y, t[1].y), Math.max(t[0].y, t[1].y)];
  return t[0].x > x0 && t[0].x < x1 && s[0].y > y0 && s[0].y < y1;
}

const movedFrom = (base: Drawn['centers'], next: Drawn['centers']) => {
  const ds = [...next].flatMap(([id, p]) => {
    const q = base.get(id);
    return q ? [Math.hypot(p.x - q.x, p.y - q.y)] : [];
  });
  return ds.length ? Math.round(ds.reduce((a, b) => a + b, 0) / ds.length) : 0;
};

// --- Ranking -----------------------------------------------------------------------------------

const area = (m: Pick<Metrics, 'width' | 'height'>) => m.width * m.height;

/**
 * What a reader's eye spends on the connections: their length, with a charge for each bend and
 * crossing, plus the drawing's own size. In px, so that it compares two drawings of one file.
 */
export const effort = (m: Pick<Metrics, 'length' | 'bends' | 'crossings' | 'width' | 'height'>) =>
  m.length + 40 * m.bends + 300 * m.crossings + Math.sqrt(area(m));

/** The most a recommended variant's area may grow over the file's. */
const GROWTH = 1.5;

/** Sort keys for a preference, most important first. Faults always come first. */
function keys(m: Metrics, goal: Goal): number[] {
  // With --fit, closeness to the target (in steps of 0.1) comes right after warnings.
  const fit = goal.fit ? [Math.round(fitError(m, goal.fit) * 10)] : [];
  const bad = [m.conflicts, m.faults];
  if (goal.prefer === 'compact') return [...bad, ...fit, area(m), m.crossings, m.bends];
  if (goal.prefer === 'stable') return [...bad, ...fit, m.moved, m.crossings, area(m)];
  return [...bad, ...fit, m.crossings, area(m), m.bends];
}

const compareKeys = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

/**
 * Whether `m` is clearly better than the current file. Only such a variant is recommended over
 * keeping the file as it is, so a drawing that only moves boxes around is not.
 *
 * It never has more of any defect (`worsens`). Fewer faults with no more crossings is better: a
 * conflict outweighs room. Otherwise it has to be straighter, tighter or easier to follow by a
 * clear margin, cost fewer crossings at no more effort, or, with `--fit`, come closer to the
 * shape at little more effort. It never grows by more than half: reshaping the same content needs
 * little more room, and more is empty space.
 */
export function improves(m: Metrics, base: Metrics, fit?: Fit) {
  if (worsens(m, base, fit) || outgrowsScreen(m, base, fit)) return false;
  if (area(m) > area(base) * GROWTH) return false;
  if (m.faults < base.faults) return true;
  if (straighter(m, base) || tighter(m, base, fit) || easier(m, base, fit)) return true;
  if (m.crossings < base.crossings && roomy(m, base, fit)) return effort(m) <= effort(base);
  return (
    !!fit && fitError(m, fit) < fitError(base, fit) - 0.05 && effort(m) <= effort(base) * FIT_EFFORT
  );
}

/** How much more effort a drawing may cost to come closer to `--fit`. */
const FIT_EFFORT = 1.1;

/** Whether `m` has more of any defect than `base`, or no longer fits a page. No gain elsewhere buys one of these. */
const worsens = (m: Defects, base: Defects, fit?: Fit) =>
  (['conflicts', 'faults', 'crossings', 'pairs', 'strays', 'backward', 'tight'] as const).some(
    k => m[k] > base[k],
  ) ||
  // A strip suits no page, and no `--fit` shape. Without `--fit`, neither does a merely wide one.
  (isStrip(m) && !isStrip(base)) ||
  (!fit && tooWide(m) && !tooWide(base));
type Defects = Omit<Metrics, 'moved'>;

/**
 * Whether `m` is much easier to follow than `base`: at most 85% of its `effort`, in at most a
 * quarter more room, and little farther from `--fit`.
 */
const easier = (m: Metrics, base: Metrics, fit?: Fit) =>
  effort(m) <= effort(base) * EASIER && roomy(m, base, fit);

/** A drawing this share of the file's `effort` counts as easier to follow. */
const EASIER = 0.85;

/** Whether `m` takes little more room than `base` and stays about as close to `--fit`. */
const roomy = (m: Defects, base: Defects, fit?: Fit) =>
  area(m) <= area(base) * 1.25 && (!fit || fitError(m, fit) <= fitError(base, fit) + TIGHTER_DRIFT);

/**
 * Whether `m` is much tighter than `base`: at most 85% of the area, no more bends and no longer
 * lines. With `--fit` it may drift a little off the shape.
 */
export const tighter = (m: Metrics, base: Metrics, fit?: Fit) =>
  area(m) <= area(base) * TIGHTER &&
  m.bends <= base.bends &&
  m.length <= base.length &&
  (!fit || fitError(m, fit) <= fitError(base, fit) + TIGHTER_DRIFT);

/** A variant this much smaller (by area) counts as tighter, and may move this far off `--fit`. */
const TIGHTER = 0.85,
  TIGHTER_DRIFT = 0.15;

/**
 * Whether `m` removes avoidable bends at a comparable width: at least two bends and half of
 * them, no wider (within 5%) and at most half as large again. A straight line reads better than
 * a shape closer to the target, so this holds even when the aspect moves away from `--fit`.
 */
type Shaped = Pick<Metrics, 'bends' | 'width' | 'height'>;
export const straighter = (m: Shaped, base: Shaped) =>
  base.bends - m.bends >= 2 &&
  m.bends * 2 <= base.bends &&
  m.width <= base.width * 1.05 &&
  area(m) <= area(base) * GROWTH;

/** Label what stands out in each variant: the fewest crossings, the smallest, the least moved. */
function tag(list: Variant[], fit?: Fit) {
  const ok = list.filter(v => v.metrics && !v.error);
  const best = (label: string, score: (m: Metrics) => number) => {
    if (ok.length < 2) return;
    const low = Math.min(...ok.map(v => score(v.metrics!)));
    const winners = ok.filter(v => score(v.metrics!) === low);
    // A tag most variants share tells the reader nothing.
    if (winners.length <= Math.max(1, Math.floor(ok.length / 2)))
      for (const v of winners) v.tags.push(label);
  };
  best('fewest crossings', m => m.crossings);
  best('smallest', area);
  best('fewest bends', m => m.bends);
  if (fit) best('best fit', m => Math.round(fitError(m, fit) * 100));
  const others = ok.filter(v => v.id !== 'v0');
  if (others.length > 1) {
    const low = Math.min(...others.map(v => v.metrics!.moved));
    others.filter(v => v.metrics!.moved === low).forEach(v => v.tags.push('least moved'));
  }
}

export interface VaryOptions {
  /** How many variants to keep besides the current file (suggestions only). */
  limit?: number;
  prefer?: Prefer;
  /** `--try` axes: try exactly these settings, in order, instead of suggesting. */
  axes?: Axis[];
  /** `--grid`: the documented engine and direction sweep. */
  grid?: boolean;
  /** The scope whose `layout` line varies: `root` (default) or a framed group. */
  scope?: string;
  /** `--fit`: the shape the image should take. */
  fit?: Fit;
  /** The file's `src=` code and link notes, so variants count what `check` counts. */
  check?: CheckContext;
  /** `--from`: search around this variant of an earlier run. */
  from?: { id: string; edits: Edit[] };
  /** `--budget`: stop trying new variants after this many milliseconds; keep what was found. */
  budget?: number;
  /** Called as each variant finishes: its title, metrics (or error), and how many are left. */
  progress?: (
    done: { title: string; metrics?: Metrics; error?: string; ms: number },
    left: number,
  ) => void;
}

export interface VaryResult {
  shape: Shape;
  mode: 'suggest' | 'try' | 'grid' | 'from';
  /** `v0` (the file as it is) first, then the kept variants: ranked, or in sweep order. */
  variants: Variant[];
  /** The variant to apply, or `v0` when none improves on the file. */
  recommended: string;
  tried: number;
  /** Variants that did not compile, with the reason. */
  failed: Array<{ title: string; error: string }>;
  /** Candidates left untried when `--budget` ran out. */
  skipped: number;
  /** Source and SVG for each listed variant, by id. */
  drawn: Map<string, Measured>;
}

/** How many moves are laid out, and how many of the most promising each round then routes. */
const MOVES = 32,
  ROUTED = [6, 3, 3];
/** A line in the file must earn its place: each move cuts what is left by this much. */
const EARNS = 0.97;

/** Where the boxes sit, without routing. Undefined when two `near` lines wait for each other. */
async function layOut(source: string, context: CheckContext) {
  try {
    const scene = await compileParsed(parseModel(source, context.files));
    return scene.diagnostics.some(d => d.level === 'error') ? undefined : scene;
  } catch {
    return undefined;
  }
}

/**
 * What the boxes say before the lines are routed: about what `effort` will be, how many lines run
 * backward, and how many neighbors crowd each other.
 */
function outlook(scene: Scene) {
  const rects = visibleRects(projectScene(scene)).rects,
    all = [...rects.values()];
  const span = (at: 'x' | 'y', size: 'w' | 'h') =>
    Math.max(...all.map(r => r[at] + r[size])) - Math.min(...all.map(r => r[at]));
  let sum = Math.sqrt(span('x', 'w') * span('y', 'h')),
    behind = 0;
  for (const e of scene.model.edges) {
    const a = rects.get(e.source),
      b = rects.get(e.target);
    if (!a || !b || a === b) continue;
    const dx = Math.max(0, b.x - a.x - a.w, a.x - b.x - b.w),
      dy = Math.max(0, b.y - a.y - a.h, a.y - b.y - b.h);
    sum += dx + dy + (dx && dy ? 40 : 0);
    if (comesBefore(b, a)) behind++;
  }
  return { sum, behind, tight: tightPairs(scene, rects) };
}

/**
 * Add moves up, one a round, while each makes the drawing easier to follow and none adds a defect
 * the file does not have. Routing takes most of the time, so a round lays every move out, then
 * routes only those whose boxes promise the shortest lines and do not already crowd each other.
 */
async function combineMoves(
  source: string,
  base: Drawn,
  context: CheckContext,
  list: Move[],
  spent: () => boolean,
): Promise<{ edits: Edit[]; drawn: Drawn } | undefined> {
  let chosen: { edits: Edit[]; drawn: Drawn } | undefined,
    best = effort(base.metrics);
  const { sum, behind } = outlook(base.scene);
  let ahead = sum;
  for (const routed of ROUTED) {
    const laid: Array<{ move: Move; edits: Edit[]; sum: number; tight: number }> = [];
    for (const move of list) {
      if (spent()) return chosen;
      const edits = [...(chosen?.edits ?? []), move.edit],
        scene = await layOut(applyEdits(source, edits).source, context);
      if (!scene) continue;
      const seen = outlook(scene);
      if (seen.behind <= behind && seen.sum <= ahead * EARNS)
        laid.push({ move, edits, sum: seen.sum, tight: seen.tight });
    }
    laid.sort((a, b) => a.sum - b.sum);
    let top: { move: Move; edits: Edit[]; drawn: Drawn; effort: number; sum: number } | undefined;
    for (const { move, edits, sum, tight } of laid.slice(0, routed)) {
      // `worsens` would refuse it once drawn. Its place is not given to a less promising move.
      if (tight > base.metrics.tight) continue;
      if (spent()) return chosen;
      const drawn = await draw(applyEdits(source, edits).source, context),
        { metrics } = drawn;
      if (worsens(metrics, base.metrics, context.fit) || !roomy(metrics, base.metrics, context.fit))
        continue;
      if (!top || effort(metrics) < top.effort)
        top = { move, edits, drawn, effort: effort(metrics), sum };
    }
    if (!top || top.effort > best * EARNS) break;
    chosen = top;
    best = top.effort;
    ahead = top.sum;
    // What did not promise much alone is not laid out again.
    list = laid
      .slice(0, MOVES / 3)
      .map(l => l.move)
      .filter(x => x.key !== top.move.key);
  }
  return chosen;
}

/** Refuse a `--scope` that is not the root or a framed group. */
function checkScope(scene: Scene, scope: string) {
  if (scope === 'root') return;
  const o = scene.byId.get(scope) ?? scene.model.objects.find(x => x.id === scope);
  if (!o || o.type !== 'group')
    throw Error(
      `--scope ${scope}: not a group. Groups: ${scene.model.objects
        .filter(x => x.type === 'group')
        .map(x => x.id)
        .join(', ')}.`,
    );
  if (o.frame) throw Error(`--scope ${scope}: a ${o.frame} group has no layout of its own.`);
}

/**
 * Try variants of `source` and measure each one. Suggestions drop duplicates of earlier drawings
 * and are ranked against the file as it is; `--try` and `--grid` keep every variant in sweep
 * order and tag repeats.
 */
export async function vary(source: string, opts: VaryOptions = {}): Promise<VaryResult> {
  const goal: Goal = { prefer: opts.prefer ?? 'fewer-crossings', fit: opts.fit },
    scope = opts.scope ?? opts.from?.edits.find(e => e.kind === 'layout')?.scope ?? 'root',
    mode = opts.axes?.length ? 'try' : opts.grid ? 'grid' : opts.from ? 'from' : 'suggest',
    ranked = mode === 'suggest' || mode === 'from',
    limit = ranked ? (opts.limit ?? 4) : 12;
  const context = { ...opts.check, fit: opts.fit },
    scene = await compile(source, context.files);
  checkScope(scene, scope);
  const shape = shapeOf(scene, scope),
    base = await draw(source, context);
  const v0: Variant = {
    id: 'v0',
    title: 'current',
    why: 'the file as it is',
    edits: [],
    lines: [],
    metrics: { ...base.metrics, moved: 0 },
    tags: [],
  };
  // The first variant to draw each picture; ids are given after ranking, so keep the objects.
  const seen = new Map<string, Variant>([[base.key, v0]]),
    drawn = new Map<string, Measured>([['v0', { variant: v0, source, svg: base.svg }]]),
    found: Array<{ variant: Variant; measured: Measured; same?: Variant }> = [],
    failed: VaryResult['failed'] = [];
  const candidates =
    mode === 'try'
      ? sweep(shape, opts.axes!)
      : mode === 'grid'
        ? grid(shape)
        : mode === 'from'
          ? neighbors(shape, opts.from!)
          : [
              ...suggestions(shape, base.metrics, goal),
              ...(scope === 'root' ? autoVariants(scene, sceneConflicts(scene)) : []),
            ];
  const start = Date.now();
  let skipped = 0;
  const spent = () => opts.budget !== undefined && Date.now() - start > opts.budget;
  const attempt = async (c: Pick<Variant, 'edits' | 'why'>, left: number, drawn?: Drawn) => {
    const began = Date.now();
    const { source: next, changes } = applyEdits(source, c.edits);
    const variant: Variant = {
      id: '',
      title: titleOf(c.edits),
      why: c.why,
      edits: c.edits,
      lines: changes,
      tags: [],
    };
    if (!changes.length && ranked) return;
    try {
      const d = drawn ?? (await draw(next, context));
      const same = seen.get(d.key);
      variant.metrics = { ...d.metrics, moved: movedFrom(base.centers, d.centers) };
      opts.progress?.(
        { title: variant.title, metrics: variant.metrics, ms: Date.now() - began },
        left,
      );
      if (same && ranked) return;
      found.push({ variant, measured: { variant, source: next, svg: d.svg }, same });
      if (!same) seen.set(d.key, variant);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      opts.progress?.({ title: variant.title, error: message, ms: Date.now() - began }, left);
      failed.push({ title: variant.title, error: message });
    }
  };
  for (const [i, c] of candidates.entries()) {
    if (spent()) {
      skipped = candidates.length - i;
      break;
    }
    await attempt(c, candidates.length - i - 1);
  }
  let tried = candidates.length - skipped;
  const list = mode === 'suggest' && scope === 'root' ? moves(base.scene, base.routes) : [];
  if (list.length) {
    // The search is one variant. Cut short, it may have missed the best one, so it counts as left.
    let cut = false;
    const found = await combineMoves(
      source,
      base,
      context,
      list.slice(0, MOVES),
      () => (cut ||= spent()),
    );
    if (cut) skipped++;
    if (found) {
      const { edits, drawn } = found,
        why = `${edits.length === 1 ? 'one move' : `${edits.length} moves added up`} for shorter, straighter lines`;
      tried++;
      await attempt({ edits, why }, 0, drawn);
    }
  }
  const better = (v: Variant) => improves(v.metrics!, v0.metrics!, goal.fit);
  // Among better variants the easiest to follow comes first, less so the farther it is from `--fit`,
  // and after every one whose shape `check` accepts. A stated preference ranks by its own keys.
  const easiest = (m: Metrics) => [
    m.conflicts,
    Number(!!goal.fit && offShape(m, goal.fit)),
    m.faults,
    effort(m) * (1 + (goal.fit ? fitError(m, goal.fit) : 0)),
  ];
  const order = (a: Variant, b: Variant) =>
    Number(better(b)) - Number(better(a)) ||
    (!opts.prefer && better(a)
      ? compareKeys(easiest(a.metrics!), easiest(b.metrics!))
      : compareKeys(keys(a.metrics!, goal), keys(b.metrics!, goal)));
  if (ranked) found.sort((a, b) => order(a.variant, b.variant));
  const kept = found.slice(0, limit);
  kept.forEach((f, i) => {
    f.variant.id = `v${i + 1}`;
    drawn.set(f.variant.id, f.measured);
  });
  // Sweeps keep repeats in place so the order stays the documented one; say which they repeat.
  for (const f of kept) if (f.same) f.variant.tags.push(`same as ${f.same.id}`);
  const variants = [v0, ...kept.map(f => f.variant)];
  tag(
    variants.filter(v => !v.tags.some(t => t.startsWith('same as'))),
    goal.fit,
  );
  const pick = kept
    .map(f => f.variant)
    .filter(v => better(v) && !v.tags.some(t => t.startsWith('same as')))
    .sort(order)[0];
  const recommended = pick?.id ?? 'v0';
  variants.find(v => v.id === recommended)!.tags.unshift('recommended');
  return {
    shape,
    mode,
    variants,
    recommended,
    tried,
    failed,
    skipped,
    drawn,
  };
}
