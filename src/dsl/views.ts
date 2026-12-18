/**
 * Views of a model (design: `docs/intent/slides/design.md`, "Views of a model"). In a deck, the
 * `node`, `group` and `edge` lines above the first slide are a model that every slide shares. A
 * slide's `show` lines pick part of it; this module turns that choice into the statements of the
 * slide's diagram, so the compiler sees an ordinary diagram and never knows about views:
 *
 * - the shown groups with their members, and the edges between what is drawn;
 * - a `collapse=` group as one node with a `count=` badge, its members' edges ending on it;
 * - `context=N` neighbours as pale stub nodes at the root;
 * - the model's refinements, notes, ranges and legend entries that name what is drawn.
 *
 * It is a filter on statements, so each kept line keeps its source line number for errors.
 */
import { NODE_SHADE } from '../model/appearance';
import { DslError, type Model, type ModelObject, type Statement, type Word } from './syntax';

/**
 * Most boxes one view may draw. A slide holds about 8 to 12 boxes at readable type, so a view
 * past this is crowded without a fit search, and `check` says so at once.
 */
export const MAX_VIEW = 60;

/** A slide's `show` lines, merged. */
export interface Show {
  ids: string[];
  collapse: string[];
  focus: string[];
  context: number;
  state?: string;
  like?: string;
  map: boolean;
  line: number;
}

export interface View extends Show {
  /** Model objects drawn as themselves; a collapsed group is one of them. */
  shown: string[];
  /** Collapsed groups and how many nodes each stands for. */
  collapsed: Map<string, number>;
  /** Objects drawn as pale stubs, `context=` edges away from the shown ones. */
  stubs: string[];
  /** Every model object the view stands for: the shown ones and the members of collapsed groups. */
  covers: Set<string>;
  /** Boxes drawn: nodes, collapsed groups and stubs. */
  boxes: number;
  /** Groups drawn as frames. */
  groups: number;
  /** `focus=` with each id in a collapsed group taken to that group. */
  emphasis: string[];
  /** Model edges the view draws: alone, merged into one line by a collapse, or to a stub. */
  edges: Set<string>;
  /**
   * Swatch families no drawn object wears but a drawn line carries. A slide keeps each row only
   * when a line on it draws in that color (`stepDoc`); `legend line` rows it checks by ink.
   */
  lineKeys: string[];
}

/** The lines above the first slide that describe objects, and their parsed model. */
export interface ModelSource {
  model: Model;
  lines: Statement[];
}

const fail = (message: string, line: number): never => {
  throw new DslError(message, line);
};

/** Read and merge a slide's `show` lines: ids add up, and so do `collapse=` and `focus=`. */
export function readShow(lines: Statement[]): Show {
  const show: Show = {
    ids: [],
    collapse: [],
    focus: [],
    context: 0,
    map: false,
    line: lines[0].line,
  };
  for (const s of lines) {
    for (const w of s.args)
      if (w.quoted)
        fail('show takes ids, not quoted text: show platform data collapse=data.', s.line);
    show.ids.push(...s.args.map(w => w.value));
    for (const [key, w] of s.attrs) {
      const list = () => w.value.split(',').filter(Boolean);
      if (key === 'collapse') show.collapse.push(...list());
      else if (key === 'focus') show.focus.push(...list());
      else if (key === 'context') {
        if (!['0', '1', '2'].includes(w.value))
          fail(`Expected context=0, 1 or 2; got context=${w.value}.`, s.line);
        show.context = Math.max(show.context, Number(w.value));
      } else if (key === 'map') {
        if (w.value !== 'on' && w.value !== 'off')
          fail(`Expected map=on or map=off; got map=${w.value}.`, s.line);
        show.map ||= w.value === 'on';
      } else if (key === 'state' || key === 'like') {
        if (show[key] !== undefined && show[key] !== w.value)
          fail(`A slide takes one ${key}=; it has ${key}=${show[key]} already.`, s.line);
        show[key] = w.value;
      } else
        fail(
          `Unknown show option: ${key}. show takes collapse=, focus=, context=, state=, like= and map=.`,
          s.line,
        );
    }
  }
  if (!show.ids.length)
    fail('show needs the ids to draw: show platform data, or show all.', show.line);
  return show;
}

/** Edit distance between two ids, for "did you mean". */
function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const here = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = here;
    }
  }
  return row[b.length];
}

/** The id in `from` nearest to `id`, for an error message. */
export function nearest(id: string, from: Iterable<string>) {
  let best: string | undefined,
    score = Infinity;
  for (const x of from) {
    const d = distance(id.toLowerCase(), x.toLowerCase());
    if (d < score) [best, score] = [x, d];
  }
  return best;
}

/** `Unknown id x in show. The nearest model id is y.` */
export function unknown(id: string, where: string, from: Iterable<string>, kind = 'model id') {
  const near = nearest(id, from);
  return `Unknown id ${id} in ${where}.${near ? ` The nearest ${kind} is ${near}.` : ''}`;
}

/** The nodes inside a group, at any depth. */
export function membersOf(model: Model, id: string) {
  const kids = new Map<string, ModelObject[]>();
  for (const o of model.objects) {
    if (!kids.has(o.parent)) kids.set(o.parent, []);
    kids.get(o.parent)!.push(o);
  }
  const out: ModelObject[] = [];
  const walk = (p: string) => {
    for (const o of kids.get(p) ?? []) {
      out.push(o);
      walk(o.id);
    }
  };
  walk(id);
  return out;
}

const attr = (s: Statement, key: string) => s.attrs.find(([k]) => k === key)?.[1];
const bare = (value: string): Word => ({ value, quoted: false });
const withAttr = (s: Statement, key: string, value?: string): Statement => ({
  ...s,
  attrs: [
    ...s.attrs.filter(([k]) => k !== key),
    ...(value === undefined ? [] : [[key, bare(value)] as [string, Word]]),
  ],
});

/**
 * The view `show` makes of the model, and the statements of its diagram. `slide` names the slide
 * for messages; `earlier` lists the slides above it, which `like=` may name.
 */
export function viewOf(
  show: Show,
  src: ModelSource,
  slide: string,
  earlier: string[],
): { view: View; lines: Statement[] } {
  const { model } = src,
    line = show.line,
    objects = new Map(model.objects.map(o => [o.id, o])),
    edgeIds = new Set(model.edges.map(e => e.id)),
    ids = [...objects.keys()];
  const known = (id: string, where: string) => {
    if (objects.has(id)) return objects.get(id)!;
    if (edgeIds.has(id))
      fail(
        `${id} in ${where} is an edge. show draws nodes and groups; their edges come with them.`,
        line,
      );
    return fail(unknown(id, where, ids), line);
  };
  const all = show.ids.includes('all') && !objects.has('all');
  const picked = all
    ? model.objects.filter(o => o.parent === 'root')
    : show.ids.map(id => known(id, 'show'));
  // A shown group draws with everything in it.
  const shown = new Set<string>();
  for (const o of picked) {
    shown.add(o.id);
    for (const m of membersOf(model, o.id)) shown.add(m.id);
  }
  // A partial allocation would silently change counts. Keep a resource and its
  // populations together. Unshown queues fall back to inline waiting marks.
  const resources = new Set<string>();
  for (const id of shown) {
    const o = objects.get(id)!;
    const source = objects.get(o.overflowOf ?? o.freeOf ?? id)!;
    if (source.chart) resources.add(source.on ?? source.id);
  }
  for (const o of model.objects) if (resources.has(o.on ?? o.id)) shown.add(o.id);
  for (const id of show.collapse) {
    const o = known(id, 'collapse=');
    if (o.type !== 'group')
      fail(
        `collapse=${id} names a node. collapse= takes groups: collapse=${o.parent !== 'root' ? o.parent : 'group'}.`,
        line,
      );
    if (!shown.has(id))
      fail(
        `collapse=${id} names a group slide ${slide} does not show. Add it to show, or remove it from collapse=.`,
        line,
      );
  }
  // A group inside another collapsed group is hidden with it.
  const ancestors = (id: string) => {
    const out: string[] = [];
    for (let p = objects.get(id)?.parent; p && p !== 'root'; p = objects.get(p)?.parent)
      out.push(p);
    return out;
  };
  const folded = new Set(show.collapse),
    collapsed = new Map<string, number>();
  for (const id of folded)
    if (!ancestors(id).some(a => folded.has(a)))
      collapsed.set(id, membersOf(model, id).filter(o => o.type === 'node').length);
  const hidden = new Set<string>();
  for (const id of collapsed.keys()) for (const m of membersOf(model, id)) hidden.add(m.id);
  const drawn = new Set([...shown].filter(id => !hidden.has(id)));
  /** What stands for `id` on this slide: itself, or the collapsed group it is in. */
  const proxy = (id: string) => {
    if (!hidden.has(id)) return id;
    return [...ancestors(id)].reverse().find(a => collapsed.has(a))!;
  };
  // `context=N`: objects N edges away, by the model's edges, drawn as stubs.
  const layer = new Map<string, number>();
  let frontier = new Set(drawn);
  for (let k = 1; k <= show.context; k++) {
    const next = new Set<string>();
    for (const e of model.edges) {
      const a = proxy(e.source),
        b = proxy(e.target);
      for (const [x, y] of [
        [a, b],
        [b, a],
      ])
        if (frontier.has(x) && !drawn.has(y) && !layer.has(y) && objects.has(y)) next.add(y);
    }
    for (const id of next) layer.set(id, k);
    frontier = next;
  }
  const stubs = [...layer.keys()],
    on = (id: string) => drawn.has(id) || layer.has(id);
  for (const id of show.focus) {
    known(id, 'focus=');
    if (!on(proxy(id)))
      fail(`focus=${id} is not on slide ${slide}. Focus one of the objects it shows.`, line);
  }
  if (show.state !== undefined) {
    const states = model.appearance.states ?? [];
    if (!states.some(s => s.id === show.state))
      fail(
        states.length
          ? unknown(
              show.state,
              'state=',
              states.map(s => s.id),
              'model state',
            )
          : `state=${show.state} names a model state, but the model has no state lines. Write state ${show.state} "label" ids... above the first slide.`,
        line,
      );
  }
  if (show.like !== undefined) {
    if (show.like === slide) fail(`like=${slide} names this slide. Name the slide to match.`, line);
    if (!earlier.includes(show.like))
      fail(
        earlier.length
          ? unknown(show.like, 'like=', earlier, 'slide above this one')
          : `like=${show.like}: like= names a slide above this one, and ${slide} is the first slide.`,
        line,
      );
  }
  // A timeline places every row on one axis, and lanes give every node a lane: a part of either
  // is not the same drawing.
  const rootLayout = model.layouts.find(l => l.scope === 'root')?.algorithm;
  if ((rootLayout === 'timeline' || rootLayout === 'lanes') && !(all && !collapsed.size))
    fail(
      rootLayout === 'timeline'
        ? `A timeline draws whole: use show all, or zoom into a stretch with the timeline's zoom=START..END.`
        : `A lanes diagram draws whole: use show all, without collapse= or context=.`,
      line,
    );
  // The parent each drawn object keeps: its nearest drawn group, or the root.
  const parentOf = (id: string) =>
    ancestors(id).find(a => drawn.has(a) && !collapsed.has(a)) ?? 'root';
  const out: Statement[] = [],
    whole = all && !collapsed.size;
  const pairs = new Map<string, Statement>(),
    drawnEdges = new Set<string>(),
    edges = new Set<string>(),
    lineKeys = new Map<Statement, string>();
  for (const s of src.lines) {
    const id = s.args[0]?.value ?? '';
    switch (s.command) {
      case 'node':
      case 'milestone':
      case 'group': {
        if (layer.has(id)) out.push(stubOf(s, objects.get(id)!));
        else if (collapsed.has(id))
          out.push(collapsedOf(s, objects.get(id)!, collapsed.get(id)!, parentOf(id)));
        else if (drawn.has(id)) {
          const parent = parentOf(id);
          out.push(
            attr(s, 'in') && attr(s, 'in')!.value !== parent
              ? withAttr(s, 'in', parent === 'root' ? undefined : parent)
              : s,
          );
        }
        break;
      }
      case 'edge':
      case 'action': {
        const e = model.edges.find(x => x.id === id);
        if (!e) break;
        const a = proxy(e.source),
          b = proxy(e.target);
        if (!on(a) || !on(b)) break;
        // Two stubs: only a chain out from the view, never a line between two neighbours.
        if (!drawn.has(a) && !drawn.has(b) && Math.abs(layer.get(a)! - layer.get(b)!) !== 1) break;
        const moved = a !== e.source || b !== e.target;
        if (a === b && e.source !== e.target) break;
        // A sequence's action names its participant: inside a collapsed group it has none.
        if (s.command === 'action' && moved) break;
        const key = `${a}->${b}`,
          had = moved ? pairs.get(key) : undefined;
        edges.add(id);
        if (had) {
          // Edges a collapse makes into one keep a label only when they all say the same, and a
          // color only when they all wear the same.
          const label = had.args[4];
          if (label && label.value !== (s.args[4]?.value ?? '')) had.args = had.args.slice(0, 4);
          const paint = (x: Statement) =>
            `${attr(x, 'color')?.value}:${attr(x, 'shade')?.value ?? NODE_SHADE}`;
          if (paint(had) !== paint(s)) had.attrs = withAttr(withAttr(had, 'color'), 'shade').attrs;
          break;
        }
        const args = [...s.args];
        if (s.command === 'edge') {
          if (a !== e.source) args[1] = bare(a);
          if (b !== e.target) args[3] = bare(b);
        }
        const kept = { ...s, args };
        if (!pairs.has(key)) pairs.set(key, kept);
        drawnEdges.add(id);
        out.push(kept);
        break;
      }
      case 'stay':
      case 'pin':
      case 'nudge':
        // Positions belong to the whole model's drawing; a view lays out its part afresh.
        if (whole) out.push(s);
        break;
      case 'units':
      case 'size':
        if (drawn.has(id) && !collapsed.has(id)) out.push(s);
        break;
      case 'near':
        if (drawn.has(id) && drawn.has(s.args[1]?.value ?? '')) out.push(s);
        break;
      case 'align': {
        const keep = s.args.slice(1).filter(w => drawn.has(w.value));
        if (keep.length >= 2) out.push({ ...s, args: [s.args[0], ...keep] });
        break;
      }
      case 'order': {
        const keep = s.args.slice(1).filter(w => on(w.value));
        if ((id === 'root' || (drawn.has(id) && !collapsed.has(id))) && keep.length)
          out.push({ ...s, args: [s.args[0], ...keep] });
        break;
      }
      case 'layout': {
        if (id !== 'root' && (!drawn.has(id) || collapsed.has(id))) break;
        let kept = s;
        // The model's reading direction was chosen for the whole drawing. A part of it reads
        // whichever way fits the slide, so the fit search may turn a plain flow root.
        if (id === 'root' && !whole && s.args[1]?.value === 'flow' && attr(s, 'direction'))
          kept = withAttr(kept, 'direction', undefined);
        // A tree or mind map centred on a node the view leaves out centres on the first drawn node
        // no drawn edge leads into.
        const centre = attr(kept, 'root')?.value;
        if (centre && !drawn.has(centre)) {
          const into = new Set(
              model.edges
                .filter(e => drawn.has(e.source) && drawn.has(e.target))
                .map(e => e.target),
            ),
            nodes = model.objects.filter(
              o => o.type !== 'group' && drawn.has(o.id) && !collapsed.has(o.id),
            ),
            top = nodes.find(o => !into.has(o.id)) ?? nodes[0];
          kept = withAttr(kept, 'root', top?.id);
        }
        out.push(kept);
        break;
      }
      case 'range':
        if (drawn.has(id.split('.')[0])) out.push(s);
        break;
      case 'note': {
        const near = attr(s, 'near')?.value;
        if (near ? on(near) || drawn.has(near.split('.')[0]) : whole) out.push(s);
        break;
      }
      case 'footnote':
      case 'was-order':
        if (whole) out.push(s);
        break;
      case 'legend': {
        // A color's entry stays when a drawn object wears the color. Otherwise only a line can
        // wear it: it waits until every line is placed (below), and the slide decides by paint.
        const family =
          s.args[0]?.quoted || s.args[0]?.value === 'line' ? undefined : s.args[0]?.value;
        if (family && !model.objects.some(o => on(o.id) && !layer.has(o.id) && o.color === family))
          lineKeys.set(s, family);
        out.push(s);
        break;
      }
      case 'state': {
        if (id !== show.state) break;
        const keep = s.args
          .slice(1)
          .filter(
            w =>
              w.quoted ||
              drawn.has(w.value) ||
              drawnEdges.has(w.value) ||
              drawn.has(w.value.split('.')[0]),
          );
        if (keep.some(w => !w.quoted)) out.push({ ...s, args: [s.args[0], ...keep] });
        break;
      }
      case 'phase': {
        const names = s.args.slice(2);
        if (names.every(w => drawnEdges.has(w.value))) out.push(s);
        break;
      }
      default:
        out.push(s);
    }
  }
  // A color's entry that no drawn object wears goes when no line the view draws carries it.
  for (const [s, family] of lineKeys)
    if (
      !out.some(
        x => (x.command === 'edge' || x.command === 'action') && attr(x, 'color')?.value === family,
      )
    ) {
      out.splice(out.indexOf(s), 1);
      lineKeys.delete(s);
    }
  // A reply keeps `answers=` only while the message it answers is drawn.
  for (const [i, s] of out.entries()) {
    const to = attr(s, 'answers')?.value;
    if (to && !drawnEdges.has(to)) out[i] = withAttr(s, 'answers', undefined);
  }
  const covers = new Set<string>([...shown]);
  const groups = [...drawn].filter(
    id => objects.get(id)!.type === 'group' && !collapsed.has(id),
  ).length;
  return {
    view: {
      ...show,
      shown: [...drawn],
      collapsed,
      stubs,
      covers,
      boxes: drawn.size - groups + stubs.length,
      groups,
      emphasis: [...new Set(show.focus.map(proxy))],
      edges,
      lineKeys: [...new Set(lineKeys.values())],
    },
    lines: out,
  };
}

/** A collapsed group as one box: its title, its color, and its member count as a badge. */
function collapsedOf(s: Statement, o: ModelObject, count: number, parent: string): Statement {
  return {
    kind: 'statement',
    command: 'node',
    args: [bare(o.id), { value: o.label, quoted: true }],
    attrs: [
      ...(count >= 2 ? [['count', bare(String(count))] as [string, Word]] : []),
      // The group's family, or slate: a neutral fill, so the box reads as a frame closed up.
      ['color', bare(o.color !== 'auto' ? o.color : 'slate')] as [string, Word],
      ['shade', bare('100')] as [string, Word],
      ...(o.icon ? [['icon', bare(o.icon)] as [string, Word]] : []),
      ...(parent !== 'root' ? [['in', bare(parent)] as [string, Word]] : []),
    ],
    line: s.line,
  };
}

/** A stub: the object's title in a dashed, neutral box at the root. */
function stubOf(s: Statement, o: ModelObject): Statement {
  return {
    kind: 'statement',
    command: 'node',
    args: [bare(o.id), { value: o.label, quoted: true }],
    // Dashed by `paintView`, so its label keeps one line.
    attrs: [
      ['color', bare('slate')],
      ['shade', bare('50')],
    ],
    line: s.line,
  };
}

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a view draws, for `outline`: `2 groups, 5 nodes, 1 collapsed group (3 nodes), 3 stubs`. */
export function viewSummary(view: View) {
  const folded = [...view.collapsed.values()].reduce((a, b) => a + b, 0),
    nodes = view.boxes - view.stubs.length - view.collapsed.size;
  return [
    ...(view.groups ? [counted(view.groups, 'group')] : []),
    counted(nodes, 'node'),
    ...(view.collapsed.size
      ? [`${counted(view.collapsed.size, 'collapsed group')} (${counted(folded, 'node')})`]
      : []),
    ...(view.stubs.length ? [counted(view.stubs.length, 'stub')] : []),
    ...(view.emphasis.length ? [`focus on ${view.emphasis.join(', ')}`] : []),
    ...(view.state ? [`state ${view.state}`] : []),
    ...(view.like ? [`like ${view.like}`] : []),
    ...(view.map ? ['map'] : []),
  ].join(', ');
}
