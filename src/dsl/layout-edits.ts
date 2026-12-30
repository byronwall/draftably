/**
 * Source edits for the editor's layout tools: choosing an engine for a scope (Layout options,
 * Rebuild, Compare) and choosing router settings. Results that depend on an earlier drawing
 * (passes, timeline steps, brush strokes) are written as arrangements instead; see
 * `writeArrangement` in `translate.ts`.
 */
import { LayoutLab } from '../engines/layout-engine';
import { RouteLab } from '../engines/routing-engine';
import type { Diagram, LayoutSettings, Rect, RoutingSettings } from '../model/types';
import { layoutView, type Scene, type SceneObject } from './compile';
import { UNIT_WIDTH } from './cells';
import { contentOrigin } from './frame';
import { UnsupportedEdit } from './translate';
import { groupHeaderFor } from '../model/labels';
import {
  addRefinement,
  clearPosition,
  getAttr,
  num,
  setAttr,
  insertAfter,
  layoutStatement,
  removeWhere,
  statement,
  statements,
} from './source-edits';
import {
  bare,
  ENGINE_PARAMS,
  FITS,
  parseModel,
  printSource,
  printStatement,
  readSource,
  ENGINES,
  paramAttr,
  ROUTING_PARAMS,
  type Fit,
  type Hint,
  type SourceDoc,
  type Statement,
  type Word,
} from './syntax';

export class UnstorableLayout extends Error {}

/** Settings every engine reads, besides its own controls. */
const SHARED: Array<keyof LayoutSettings> = ['nodeGap', 'aspect'];

const value = (v: unknown): Word => bare(String(v));

/** The `layout` attributes for engine settings: the engine's own controls that differ from the defaults. */
export function engineAttrs(settings: LayoutSettings): Array<[string, Word]> {
  const algorithm = LayoutLab.algorithms.find(a => a.id === settings.algorithm);
  if (!algorithm || !ENGINES.includes(settings.algorithm))
    throw new UnstorableLayout(
      `${algorithm?.name ?? settings.algorithm} repairs the current drawing and cannot be saved as a layout recipe.`,
    );
  const attrs: Array<[string, Word]> = [['engine', bare(settings.algorithm)]];
  // `auto` already reads left to right in the compiler's landscape render context.
  if (settings.direction === 'DOWN') attrs.push(['direction', bare('down')]);
  const keys = [...algorithm.controls, ...SHARED] as Array<keyof LayoutSettings>;
  for (const key of keys) {
    const attr = paramAttr(ENGINE_PARAMS, key),
      v = settings[key];
    if (!attr || v === LayoutLab.defaults[key] || v === '') continue;
    // `canvas` depends on the window, which a file must not.
    if (key === 'aspect' && v === 'canvas') continue;
    attrs.push([attr, value(v)]);
  }
  return attrs;
}

/** The `layout` line a scope would get for these settings, or the reason it cannot. */
export function recipeText(scope: string, settings: LayoutSettings): string {
  try {
    return printStatement(statement('layout', [bare(scope)], engineAttrs(settings)));
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The scope's current `layout` line in `source`, or null when it uses the default recipe. */
export function currentRecipe(source: string, scope: string): string | null {
  const s = layoutStatement(readSource(source), scope);
  return s ? printStatement({ ...s, comment: undefined }) : null;
}

/** What a scope's `layout` line says about the drawing, as the Arrange panel shows it. */
export interface LayoutShape {
  /** The built-in recipe, or the engine when the line names one. */
  recipe: string;
  engine: boolean;
  direction: 'auto' | 'right' | 'down';
  fit: Fit | null;
  gap: number | null;
  fold: 'auto' | 'never';
  /** A cells grid's `columns=`; null when the line does not say. */
  columns: number | null;
  /** A mind map's or org chart's `root=`. */
  root: string | null;
  /** A cells grid's `unit=`; null for plain cells. */
  unit: 'byte' | 'bit' | null;
  /** A byte or bit layout's `unit-width=`; null when the line does not say. */
  unitWidth: number | null;
  /** A byte or bit layout's ruler; on unless `ruler=off`. */
  ruler: boolean;
}

export type ShapeChange = Partial<
  Pick<
    LayoutShape,
    | 'recipe'
    | 'direction'
    | 'fit'
    | 'gap'
    | 'fold'
    | 'columns'
    | 'root'
    | 'unit'
    | 'unitWidth'
    | 'ruler'
  >
> & {
  /** Drop an engine for the scope's built-in recipe, keeping what the author said of the result. */
  builtin?: boolean;
};

const AXIS_RECIPES: Record<string, 'right' | 'down'> = { row: 'right', column: 'down' };

/** Read a scope's layout line. A scope without one uses the built-in recipe. */
export function layoutShape(source: string, scope: string): LayoutShape {
  const s = layoutStatement(readSource(source), scope),
    engine = s && getAttr(s, 'engine')?.value,
    recipe = engine ?? s?.args[1]?.value ?? (scope === 'root' ? 'flow' : 'column'),
    fit = s && getAttr(s, 'fit')?.value,
    gap = s && getAttr(s, 'gap')?.value,
    unit = s && getAttr(s, 'unit')?.value;
  return {
    recipe,
    engine: !!engine,
    direction:
      AXIS_RECIPES[recipe] ??
      ((s && getAttr(s, 'direction')?.value) as LayoutShape['direction'] | undefined) ??
      'auto',
    fit: fit && fit in FITS ? (fit as Fit) : null,
    gap: gap ? Number(gap) : null,
    fold: s && getAttr(s, 'fold')?.value === 'never' ? 'never' : 'auto',
    columns: Number((s && getAttr(s, 'columns')?.value) || 0) || null,
    root: (s && getAttr(s, 'root')?.value) || null,
    unit: unit === 'byte' || unit === 'bit' ? unit : null,
    unitWidth: Number((s && getAttr(s, 'unit-width')?.value) || 0) || null,
    ruler: !s || getAttr(s, 'ruler')?.value !== 'off',
  };
}

/** The built-in recipes the Editor switches between, and the attributes each one's line takes. */
const RECIPE_ATTRS: Record<string, string[]> = {
  flow: ['gap', 'fold', 'direction'],
  row: ['gap'],
  column: ['gap'],
  lanes: ['gap', 'direction'],
  cells: ['columns', 'unit', 'unit-width', 'ruler', 'direction'],
  mindmap: ['root', 'direction'],
  orgchart: ['root', 'leaves'],
};

/** The recipes a scope can switch to: lanes arrange the whole diagram, cells one group. */
export const recipesFor = (scope: string) =>
  Object.keys(RECIPE_ATTRS).filter(r => (scope === 'root' ? r !== 'cells' : r !== 'lanes'));

/**
 * Why `scope` cannot switch to `recipe` with the file as it is, or null when it can: the reason
 * the language gives, such as a lanes diagram whose box sits in no lane.
 */
export function recipeProblem(text: string, scene: Scene, scope: string, recipe: string) {
  try {
    const source = readSource(text);
    setLayoutShape(source, scene, scope, { recipe, builtin: true });
    parseModel(printSource(source));
    return null;
  } catch (error) {
    return (error instanceof Error ? error.message : String(error))
      .replace(/^Line \d+: /, '')
      .replace(/\bA orgchart\b/g, 'An org chart')
      .replace(/\ba orgchart\b/g, 'an org chart')
      .replace(/\b(a|A) mindmap\b/g, '$1 mind map');
  }
}

/**
 * The node a mind map or org chart starts from when the author named none: the first node in the
 * scope that no connection inside it points to, or its first node.
 */
function treeRoot(scene: Scene, scope: string): string | undefined {
  const ids = scope === 'root' ? new Set(scene.objects.map(o => o.id)) : inside(scene, scope),
    // The language takes only a direct child of the scope as the start.
    nodes = scene.objects.filter(o => o.type === 'node' && o.parent === scope),
    targets = new Set(scene.model.edges.filter(e => ids.has(e.source)).map(e => e.target));
  return (nodes.find(n => !targets.has(n.id)) ?? nodes[0])?.id;
}

/**
 * Switch a scope's line to another built-in recipe. It keeps each attribute the new recipe
 * takes (and the size and format the author asked for) and drops the rest, so the line never
 * carries a word its recipe ignores.
 */
function setRecipe(source: SourceDoc, scene: Scene, scope: string, recipe: string) {
  if (!RECIPE_ATTRS[recipe] || !recipesFor(scope).includes(recipe))
    throw new UnstorableLayout(`A ${recipe} layout cannot arrange ${scope}.`);
  // A lane's contents follow the diagram's lanes, so a line for the lane would draw nothing.
  const lane = scene.objects.find(o => o.id === scope);
  if (
    scope !== 'root' &&
    lane?.parent === 'root' &&
    layoutStatement(source, 'root')?.args[1]?.value === 'lanes'
  )
    throw new UnstorableLayout('A swim lane follows the lanes of the whole diagram.');
  const line = layoutLine(source, scope),
    keys = [
      ...RECIPE_ATTRS[recipe],
      'min-width',
      'min-height',
      ...(scope === 'root' ? ['fit'] : []),
    ],
    kept = keys.flatMap((key): Array<[string, Word]> => {
      const attr = getAttr(line, key);
      return attr ? [[key, attr]] : [];
    });
  if (['mindmap', 'orgchart'].includes(recipe) && !kept.some(([key]) => key === 'root')) {
    const root = treeRoot(scene, scope);
    if (!root)
      throw new UnstorableLayout(
        `${recipe === 'orgchart' ? 'An org chart' : 'A mind map'} needs a box to start from.`,
      );
    kept.unshift(['root', bare(root)]);
  }
  const next = statement('layout', [bare(scope), bare(recipe)], kept);
  next.comment = line.comment;
  source.lines[source.lines.indexOf(line)] = next;
}

/**
 * Change what a scope's `layout` line says, keeping its recipe or engine. A `row` or `column`
 * states its direction by name, so it swaps with the other. Soft refinements inside the scope are
 * removed so the new shape shows; the count is returned. With no change, that is all it does.
 */
export function setLayoutShape(
  source: SourceDoc,
  scene: Scene,
  scope: string,
  change: ShapeChange,
  keepPlaced = false,
): number {
  if (change.builtin) useBuiltIn(source, scope);
  if (change.recipe) setRecipe(source, scene, scope, change.recipe);
  const line = layoutLine(source, scope);
  const axis = AXIS_RECIPES[line.args[1]?.value ?? ''];
  if (change.direction && axis && change.direction !== 'auto')
    line.args[1] = bare(change.direction === 'right' ? 'row' : 'column');
  else if (change.direction)
    setAttr(line, 'direction', change.direction === 'auto' ? undefined : bare(change.direction));
  if ('fit' in change) setAttr(line, 'fit', change.fit ? bare(change.fit) : undefined);
  if (change.gap !== undefined) setAttr(line, 'gap', change.gap ? value(change.gap) : undefined);
  if (change.fold) setAttr(line, 'fold', change.fold === 'never' ? bare('never') : undefined);
  if (change.columns !== undefined)
    setAttr(
      line,
      'columns',
      change.columns && change.columns > 1 ? value(change.columns) : undefined,
    );
  if (change.unit !== undefined) {
    setAttr(line, 'unit', change.unit ? bare(change.unit) : undefined);
    if (!change.unit) for (const key of ['unit-width', 'ruler']) setAttr(line, key, undefined);
  }
  if (change.unitWidth !== undefined) {
    const unit = getAttr(line, 'unit')?.value as 'byte' | 'bit' | undefined,
      dflt = unit && UNIT_WIDTH[unit];
    setAttr(
      line,
      'unit-width',
      change.unitWidth && change.unitWidth !== dflt ? value(change.unitWidth) : undefined,
    );
  }
  if (change.ruler !== undefined) setAttr(line, 'ruler', change.ruler ? undefined : bare('off'));
  if (change.root) setAttr(line, 'root', bare(change.root));
  return removeRefinements(source, scene, scope, keepPlaced);
}

/** Replace an engine line with the built-in recipe. A root recipe keeps a stated direction. */
function useBuiltIn(source: SourceDoc, scope: string) {
  const line = layoutStatement(source, scope);
  if (!line || !getAttr(line, 'engine')) return;
  const keys = [...(scope === 'root' ? ['direction'] : []), 'fit', 'min-width', 'min-height'];
  const kept = keys.flatMap((key): Array<[string, Word]> => {
    const attr = getAttr(line, key);
    return attr ? [[key, attr]] : [];
  });
  const next = statement('layout', [bare(scope), bare(scope === 'root' ? 'flow' : 'column')], kept);
  next.comment = line.comment;
  source.lines[source.lines.indexOf(line)] = next;
}

/** A scope's `layout` line, added with the built-in recipe when it has none. */
function layoutLine(source: SourceDoc, scope: string) {
  const existing = layoutStatement(source, scope);
  if (existing) return existing;
  const line = statement('layout', [bare(scope), bare(scope === 'root' ? 'flow' : 'column')]);
  placeLayout(source, line);
  return line;
}

function placeLayout(source: SourceDoc, line: Statement) {
  if (statements(source).some(s => s.command === 'layout'))
    insertAfter(source, line, s => s.command === 'layout');
  else insertAfter(source, line, s => s.command === 'edge' || s.command === 'node');
}

/** Ids inside a scope's subtree (not the scope itself). */
function inside(scene: Scene, scope: string) {
  return new Set(
    scene.objects
      .filter(o => {
        for (let p = o.parent; ; p = scene.byId.get(p)!.parent) {
          if (p === scope) return true;
          if (p === 'root') return false;
        }
      })
      .map(o => o.id),
  );
}

const scopeIds = (scene: Scene, scope: string) =>
  scope === 'root' ? new Set(scene.objects.map(o => o.id)) : inside(scene, scope);

/**
 * The boxes a scope's own layout line places: its subtree, short of groups that have a `layout`
 * line of their own. A nested row keeps its own arrangement when the scope's shape changes, so its
 * refinements stay.
 */
function arranged(source: SourceDoc, scene: Scene, scope: string) {
  const own = (id: string) => id !== scope && !!layoutStatement(source, id);
  return new Set(
    [...scopeIds(scene, scope)].filter(id => {
      for (let p = scene.byId.get(id)?.parent; p && p !== scope && p !== 'root';)
        if (own(p)) return false;
        else p = scene.byId.get(p)?.parent;
      return true;
    }),
  );
}

/**
 * Remove soft position refinements in a scope, so its arrangement shows. Returns how many.
 * `keepPlaced` keeps the hand placements (`near`, `nudge`, `stay`), as Lay out again does.
 */
function removeRefinements(source: SourceDoc, scene: Scene, scope: string, keepPlaced = false) {
  const ids = arranged(source, scene, scope);
  return removeCounted(source, s => {
    if (['near', 'nudge', 'stay'].includes(s.command))
      return !keepPlaced && ids.has(s.args[0]?.value);
    if (s.command === 'align')
      return getAttr(s, 'strength')?.value !== 'required' && ids.has(s.args[1]?.value);
    return false;
  });
}

function removeCounted(source: SourceDoc, test: (s: Statement) => boolean) {
  const before = source.lines.length;
  removeWhere(source, test);
  return before - source.lines.length;
}

/** Lines that hold one box where it was put: a drag writes `stay`; `near`, `nudge` and `pin` too. */
const PLACEMENTS: Hint['type'][] = ['stay', 'near', 'nudge', 'pin'];

/** The boxes in a scope that a placement line holds, in file order, with those lines' numbers. */
export function handPlacements(scene: Scene, scope: string): Map<string, number[]> {
  const ids = scopeIds(scene, scope),
    held = new Map<string, number[]>();
  for (const h of scene.model.hints)
    if (PLACEMENTS.includes(h.type) && 'id' in h && ids.has(h.id))
      held.set(h.id, [...(held.get(h.id) ?? []), h.line]);
  return held;
}

/** Release boxes: remove every placement line that names one, so the layout places it. */
export function releasePlacements(source: SourceDoc, ids: Set<string>): number {
  return removeCounted(
    source,
    s => PLACEMENTS.includes(s.command as Hint['type']) && ids.has(s.args[0]?.value),
  );
}

/**
 * Arrange `scope` with the engine in `settings`. Its `layout` line is replaced, keeping what the
 * author said about the result: `fit`, `min-width`, `min-height` and `direction`, unless
 * `direction` asks for another. Soft position refinements inside it are removed so the engine's
 * arrangement shows. Pins, sizes and nested `layout` lines stay. Returns the number of
 * refinements removed.
 */
export function setLayoutRecipe(
  source: SourceDoc,
  scene: Scene,
  scope: string,
  settings: LayoutSettings,
  direction?: 'right' | 'down',
): number {
  const existing = layoutStatement(source, scope);
  const reads = direction ?? (existing && getAttr(existing, 'direction'));
  const attrs = engineAttrs(settings).filter(([key]) => !reads || key !== 'direction');
  if (reads) attrs.splice(1, 0, ['direction', typeof reads === 'string' ? bare(reads) : reads]);
  for (const key of ['fit', 'min-width', 'min-height']) {
    const kept = existing && getAttr(existing, key);
    if (kept) attrs.push([key, kept]);
  }
  const next = statement('layout', [bare(scope)], attrs);
  if (existing) {
    next.comment = existing.comment;
    source.lines[source.lines.indexOf(existing)] = next;
  } else placeLayout(source, next);
  return removeRefinements(source, scene, scope);
}

/** The `routing` statement for router settings, or null when they are all defaults. */
export function routingStatement(routing: RoutingSettings): Statement | null {
  const attrs: Array<[string, Word]> = [];
  for (const [attr, p] of Object.entries(ROUTING_PARAMS)) {
    const v = routing[p.key];
    if (v !== RouteLab.defaults[p.key]) attrs.push([attr, value(v)]);
  }
  return attrs.length ? statement('routing', [], attrs) : null;
}

/** Replace the file's router settings. Defaults are left out; all defaults removes the line. */
export function setRouting(source: SourceDoc, routing: RoutingSettings) {
  const next = routingStatement(routing),
    existing = statements(source).find(s => s.command === 'routing');
  if (existing && next) {
    next.comment = existing.comment;
    source.lines[source.lines.indexOf(existing)] = next;
  } else if (existing) removeWhere(source, s => s === existing);
  else if (next) {
    if (statements(source).some(s => s.command === 'layout'))
      insertAfter(source, next, s => s.command === 'layout');
    else addRefinement(source, next);
  }
}

/** Group recipes that say nothing about how the group is organized. */
const PLAIN = ['flow', 'column'];

/** What `releaseAll` removed from a scope. */
export interface HandArrangement {
  /** Boxes a placement line held. */
  positions: number;
  sizes: number;
  groupSizes: number;
  /** Lines with a `from=` or `to=` side. */
  sides: number;
  alignments: number;
}

/**
 * Take back everything in `scope` that records where or how big someone made things: placement,
 * `size` and `align` lines, `min-width=` and `min-height=` on `layout` lines, and the sides of
 * lines that start and end inside it. What says how the diagram is organized stays. A group's
 * `flow` or `column` line that held only a size goes with it; a `row`, `cells` or `table` line
 * stays, as it says how the group is organized.
 */
export function releaseAll(source: SourceDoc, scene: Scene, scope: string): HandArrangement {
  const ids = scopeIds(scene, scope),
    // The whole diagram takes every line, also one that names something not drawn here.
    has = (w: Word | undefined) =>
      scope === 'root' || (!!w && (ids.has(w.value) || ids.has(w.value.split('.')[0])));
  const held = new Set<string>(),
    done: HandArrangement = { positions: 0, sizes: 0, groupSizes: 0, sides: 0, alignments: 0 };
  removeWhere(source, s => {
    if (PLACEMENTS.includes(s.command as Hint['type']) && has(s.args[0])) {
      held.add(s.args[0].value);
      return true;
    }
    if (s.command === 'size' && has(s.args[0])) return !!++done.sizes;
    return s.command === 'align' && has(s.args[1]) && !!++done.alignments;
  });
  done.positions = held.size;
  const emptied = new Set<Statement>();
  for (const s of statements(source)) {
    let keys: string[] = [];
    if (s.command === 'layout' && (s.args[0]?.value === scope || has(s.args[0])))
      keys = ['min-width', 'min-height'];
    else if (s.command === 'edge' && has(s.args[1]) && has(s.args[3])) keys = ['from', 'to'];
    const set = keys.filter(k => getAttr(s, k) && getAttr(s, k)!.value !== 'auto');
    if (!set.length) continue;
    for (const key of set) setAttr(s, key, undefined);
    if (s.command !== 'layout') done.sides++;
    else {
      done.groupSizes++;
      if (s.args[0]?.value !== 'root' && !s.attrs.length && PLAIN.includes(s.args[1]?.value))
        emptied.add(s);
    }
  }
  removeWhere(source, s => emptied.has(s));
  return done;
}

/** "3 positions, 13 box sizes and sides on 2 lines", or '' when nothing was set by hand. */
export function describeArrangement(a: HandArrangement): string {
  const count = (n: number, one: string, many = `${one}s`) => n && `${n} ${n === 1 ? one : many}`;
  const parts = [
    count(a.positions, 'position'),
    count(a.sizes, 'box size'),
    count(a.groupSizes, 'group size'),
    a.sides && `sides on ${a.sides} ${a.sides === 1 ? 'line' : 'lines'}`,
    count(a.alignments, 'alignment'),
  ].filter(Boolean);
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
    : `${parts[0] ?? ''}`;
}

// --- Arrangements ----------------------------------------------------------------------------

/** Why the position tools stop in a sequence. */
export const LANES_HOLD =
  'A sequence keeps its lanes and rows, so layout tools have nothing to move.';

/** Set an object's soft `stay`, updating an existing one in place to keep the diff small. */
function setStay(source: SourceDoc, id: string, x: number, y: number) {
  const existing = statements(source).find(s => s.command === 'stay' && s.args[0]?.value === id);
  removeWhere(source, s => ['near', 'nudge'].includes(s.command) && s.args[0]?.value === id);
  if (existing) {
    setAttr(existing, 'x', num(x));
    setAttr(existing, 'y', num(y));
    setAttr(existing, 'when', undefined);
  } else {
    clearPosition(source, id);
    addRefinement(
      source,
      statement(
        'stay',
        [bare(id)],
        [
          ['x', num(x)],
          ['y', num(y)],
        ],
      ),
    );
  }
}

/**
 * Save a drawing that a layout pass, a timeline step or the brush produced. Such results depend
 * on the drawing they started from, so they cannot be recomputed from a recipe; instead each
 * object that moved gets a soft `stay` at its new position, relative to its parent.
 *
 * Groups are fitted to their contents first, as the compiler sizes them, so a group whose
 * children moved left or up moves with them instead of clipping them. Pinned objects never move.
 * Returns the ids that were given a position. A sequence draws from its lanes and rows, so it
 * takes no positions.
 */
export function writeArrangement(source: SourceDoc, drawn: Scene, after: Diagram): string[] {
  if (drawn.sequence) throw new UnsupportedEdit(LANES_HOLD);
  // Soft groups have no position; their members are placed in the container that lays them out.
  const scene = layoutView(drawn);
  const children = new Map<string, SceneObject[]>();
  for (const o of scene.objects) children.set(o.parent, [...(children.get(o.parent) ?? []), o]);
  const pinned = new Set(scene.model.hints.flatMap(h => (h.type === 'pin' ? [h.id] : [])));
  // A timeline places its rows by date: its group is one box, and nothing inside it takes a stay.
  const timelines = new Set(
    scene.model.layouts.filter(l => l.algorithm === 'timeline').map(l => l.scope),
  );
  const dated = (o: SceneObject) => timelines.has(o.parent);
  const fitted = new Map<string, Rect>(),
    header = (o: SceneObject) => groupHeaderFor(scene.look, o.titleLines),
    inset = scene.look.groupInset;
  const fit = (o: SceneObject): Rect => {
    const known = fitted.get(o.id);
    if (known) return known;
    const r = after.layout.nodes[o.id] ?? o,
      kids = (children.get(o.id) ?? []).map(fit);
    const rect = timelines.has(o.id)
      ? { x: r.x, y: r.y, w: o.w, h: o.h }
      : kids.length
        ? (() => {
            const x0 = Math.min(...kids.map(k => k.x)),
              y0 = Math.min(...kids.map(k => k.y)),
              x1 = Math.max(...kids.map(k => k.x + k.w)),
              y1 = Math.max(...kids.map(k => k.y + k.h));
            return {
              x: x0 - inset,
              y: y0 - header(o),
              w: x1 - x0 + 2 * inset,
              h: y1 - y0 + header(o) + inset,
            };
          })()
        : { x: r.x, y: r.y, w: o.w, h: o.h };
    fitted.set(o.id, rect);
    return rect;
  };
  scene.objects.forEach(fit);

  const placed: string[] = [];
  for (const o of scene.objects) {
    if (pinned.has(o.id) || dated(o)) continue;
    const r = fitted.get(o.id)!,
      origin =
        o.parent === 'root'
          ? { x: 0, y: 0 }
          : contentOrigin(fitted.get(o.parent)!, header(scene.byId.get(o.parent)!), inset);
    const x = Math.round(r.x - origin.x),
      y = Math.round(r.y - origin.y);
    if (Math.abs(x - o.localX) < 1 && Math.abs(y - o.localY) < 1) continue;
    setStay(source, o.id, x, y);
    placed.push(o.id);
  }
  return placed;
}
