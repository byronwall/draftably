// @vitest-environment jsdom
/**
 * One paint per drawn line (#751), checked on product scope: every example, with no state and in
 * each of its states. The SVG export and the viewer's scene must draw each line's stroke,
 * arrowhead and label in the ink `linePaints` decides, and so must the timeline's links.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from 'solid-js/web';
import { expect, it } from 'vitest';
import { renderSvg } from '../src/cli/svg';
import { StaticScene } from '../src/components/scene/StaticScene';
import { compile } from '../src/dsl/compile';
import { layoutDeck, parseDeck, slideSvg, stepDoc, type PlacedDiagram } from '../src/dsl/slides';
import { projectScene, visibleRects } from '../src/dsl/project';
import { contrast, lineInk, resolveAppearance, type LegendEntry } from '../src/model/appearance';
import { drawnSwatch } from '../src/model/colors';
import { linePaints } from '../src/model/paint';
import { computeRoutes } from '../src/model/routes';
import { buildStaticScene } from '../src/model/static-scene';
import { withState } from '../src/model/status';
import type { Diagram } from '../src/model/types';

const dir = path.join(__dirname, '../examples');
const examples = readdirSync(dir)
  .filter(f => f.endsWith('.draft'))
  .sort();

/**
 * The colored pass: every edge takes a color (rose 700, blue, amber in turn), every group without
 * one takes rose 700, so a link sits on a fill of its own color, and each family gets a key row.
 */
function colorAll(src: string) {
  // A deck colors its model, above the first slide; a slide's own lines keep theirs.
  const at = src.search(/^(slide|panel) /m),
    model = at < 0 ? src : src.slice(0, at),
    rest = at < 0 ? '' : src.slice(at);
  if (at >= 0 && !/^\s*(node|group)\s/m.test(model)) return src;
  const paints = ['rose shade=700', 'blue', 'amber'];
  let i = 0;
  const out = model
    // An edge from a text line (`why.p1`) takes no color.
    .replace(/^(\s*edge\s.*)$/gm, l =>
      /\scolor=|^\s*edge\s+\S+\s+\S+\./.test(l) ? l : `${l} color=${paints[i++ % 3]}`,
    )
    .replace(/^(\s*group\s.*)$/gm, l => (/\scolor=/.test(l) ? l : `${l} color=rose shade=700`));
  const rows = ['rose', 'blue', 'amber']
    .filter(f => !new RegExp(`^legend ${f}\\b`, 'm').test(src))
    .map(f => `legend ${f} "Lines in ${f}"`)
    // Line rows: one every rose 700 line draws in, one in a shade no line draws.
    .concat([
      'legend line solid "Rose 700 lines" color=rose shade=700',
      'legend line solid "Rose 300 lines" color=rose shade=300',
    ])
    .join('\n');
  return `${out}\n${rows}\n${rest}`;
}

const passes = { plain: (s: string) => s, colored: colorAll };
type Pass = keyof typeof passes;

/** Every example in every state: the documents a reader draws. */
async function frames(pass: Pass) {
  const out: Array<{ name: string; doc: Diagram }> = [];
  for (const file of examples) {
    const doc = projectScene(
      await compile(passes[pass](readFileSync(path.join(dir, file), 'utf8'))),
    );
    if (doc.appearance.compare) continue; // two panels: render-parity covers them
    out.push({ name: file, doc });
    for (const s of doc.appearance.states ?? [])
      out.push({ name: `${file} --state ${s.id}`, doc: withState(doc, s.id) });
  }
  return out;
}

/** Each routed line's stroke, arrowhead stroke and label ink, as one renderer drew them. */
function drawnInks(root: ParentNode, line: string, label: string) {
  const out = new Map<string, string[]>();
  for (const el of root.querySelectorAll(line)) {
    const g = el.closest('[data-id]')!,
      id = g.getAttribute('data-id')!,
      inks = [el.getAttribute('stroke')!];
    const marker = /url\(#([^)]+)\)/.exec(el.getAttribute('marker-end') ?? '')?.[1];
    if (marker) inks.push(root.querySelector(`[id="${marker}"] path`)!.getAttribute('stroke')!);
    for (const t of g.querySelectorAll(label)) inks.push(t.getAttribute('fill')!);
    out.set(id, inks);
  }
  return out;
}

/** A timeline link's drawn inks: its line and arrowhead strokes or fills, and its label. */
const linkInks = (root: ParentNode, id: string) =>
  [...root.querySelectorAll(`.timeline [data-id="${id}"]`)]
    .flatMap(el => [el, ...el.querySelectorAll('*')])
    .filter(el => ['line', 'path', 'text'].includes(el.tagName))
    .map(el =>
      el.tagName === 'text'
        ? el.getAttribute('fill')
        : (el.getAttribute('stroke') ?? el.getAttribute('fill')),
    )
    .filter((c): c is string => !!c && c !== 'transparent' && c !== 'none');

function viewer(doc: Diagram) {
  const { vg, rects } = visibleRects(doc);
  const scene = buildStaticScene(doc, computeRoutes(doc, vg, rects, { previous: [] }).result);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const dispose = render(() => StaticScene({ scene, idPrefix: '' }), svg);
  const out = drawnInks(svg, '.edge-line', '.edge-label');
  const root = svg.cloneNode(true) as Element;
  dispose();
  return { inks: out, root, blocked: new Set(scene.routes.filter(r => r.blocked).map(r => r.id)) };
}

it.each(Object.keys(passes) as Pass[])(
  'draws every line in the paint linePaints decides, in the export and the viewer (%s)',
  async pass => {
    const differ: string[] = [];
    let lines = 0,
      links = 0;
    const all = await frames(pass);
    for (const { name, doc } of all) {
      const look = resolveAppearance(doc.appearance),
        paints = linePaints(doc, look),
        timeline = new Map(doc.layout.timelines?.flatMap(t => t.edges.map(id => [id, t])) ?? []),
        exportRoot = new DOMParser().parseFromString(renderSvg(doc), 'image/svg+xml'),
        exported = drawnInks(exportRoot, '.edge-stroke', 'text'),
        solid = viewer(doc);
      for (const e of doc.graph.edges) {
        const ink = paints.get(e.id)!.ink,
          t = timeline.get(e.id);
        if (t) {
          links++;
          // A link reads on the timeline's fill, or on the casing its paint carries.
          const fill =
              t.scope === 'root' ? look.canvas : drawnSwatch(doc, look, t.scope, 'group').fill,
            backing = paints.get(e.id)!.backing;
          if (contrast(ink, fill) < 4.5 && !(backing && contrast(ink, backing) >= 3))
            differ.push(`${name} ${e.id} link: ${ink} is hidden on ${fill}`);
          for (const [who, root] of [
            ['export', exportRoot],
            ['viewer', solid.root],
          ] as const) {
            const drawn = linkInks(root, e.id);
            // The ink, and the casing under it where the paint has a backing.
            if (!drawn.includes(ink) || drawn.some(x => x !== ink && x !== backing))
              differ.push(`${name} ${e.id} link ${who}: ${drawn.join(' ')} != ${ink}`);
          }
          continue;
        }
        if (solid.blocked.has(e.id) || !solid.inks.has(e.id)) continue;
        lines++;
        for (const [who, drawn] of [
          ['export', exported.get(e.id)],
          ['viewer', solid.inks.get(e.id)],
        ] as const)
          if (!drawn || drawn.some(x => x !== ink))
            differ.push(`${name} ${e.id} ${who}: ${drawn?.join(' ')} != ${ink}`);
        // Both renderers case the same lines.
        if (
          !!exportRoot.querySelector(`[data-id="${e.id}"] .edge-casing`) !==
          !!solid.root.querySelector(`[data-id="${e.id}"] .edge-casing`)
        )
          differ.push(`${name} ${e.id}: the export and the viewer disagree on its casing`);
        // Each end mark the export draws is defined.
        for (const el of exportRoot.querySelectorAll(`[data-id="${e.id}"] path`))
          for (const end of ['marker-end', 'marker-start']) {
            const ref = /url\(#([^)]+)\)/.exec(el.getAttribute(end) ?? '')?.[1];
            if (ref && !exportRoot.querySelector(`marker[id="${ref}"]`))
              differ.push(`${name} ${e.id}: ${end} ${ref} is not defined`);
          }
        // A change mark, a ring or a fade keeps its own line, with no casing.
        if (!['color', 'theme'].includes(paints.get(e.id)!.by)) {
          if (exportRoot.querySelector(`[data-id="${e.id}"] .edge-casing`))
            differ.push(`${name} ${e.id}: a ${paints.get(e.id)!.by} line has a casing`);
          continue;
        }
        // A colored or plain line reads on the drawn fill of each group its ends sit in, or on a
        // casing both renderers draw (#978).
        // A routed line's casing is the canvas (`routeBacking`).
        const backing = look.canvas,
          hidden = [e.from, e.to].some(end => {
            const parent = doc.graph.nodes.find(n => n.id === end)?.parentId;
            const fill = parent
              ? exportRoot.querySelector(`[data-id="${parent}"] .shape`)?.getAttribute('fill')
              : look.canvas;
            return !!fill && fill.startsWith('#') && contrast(ink, fill) < 4.5;
          });
        if (!hidden) continue;
        for (const [who, root] of [
          ['export', exportRoot],
          ['viewer', solid.root],
        ] as const) {
          const casing = root.querySelector(`[data-id="${e.id}"] .edge-casing`),
            line = root.querySelector(
              `[data-id="${e.id}"] .edge-stroke, [data-id="${e.id}"] .edge-line`,
            );
          if (!backing || contrast(ink, backing) < 3 || casing?.getAttribute('stroke') !== backing)
            differ.push(`${name} ${e.id} ${who}: ${ink} is hidden with no casing`);
          // Each end mark gets its casing too, or it sits on the fill that hides it.
          for (const end of ['marker-end', 'marker-start'])
            if (!!line?.getAttribute(end) !== !!casing?.getAttribute(end))
              differ.push(`${name} ${e.id} ${who}: ${end} has no casing`);
        }
      }
    }
    expect(all.length).toBeGreaterThan(40);
    expect(lines).toBeGreaterThan(300);
    expect(links).toBeGreaterThan(0);
    expect(differ).toEqual([]);
  },
  30_000,
);

const decks = readdirSync(path.join(dir, 'slides'))
  .filter(f => f.endsWith('.draft'))
  .sort();

it.each(Object.keys(passes) as Pass[])(
  'draws every slide page and build step with one key and one frame (%s)',
  async pass => {
    const differ: string[] = [];
    let pages = 0,
      keyed = 0;
    for (const file of decks) {
      const deck = parseDeck(passes[pass](readFileSync(path.join(dir, 'slides', file), 'utf8')));
      for (const l of (await layoutDeck(deck)).slides) {
        const b = l.blocks.find((x): x is PlacedDiagram => x.kind === 'diagram');
        if (!b?.drawn.doc) continue;
        const { doc, view, steps = [] } = b.drawn,
          look = resolveAppearance(doc.appearance),
          name = `${file}#${l.name}`,
          swatches = new Set(view?.lineKeys ?? []),
          // A row a line decides: a colored line row by its ink, a swatch by its family.
          decided = (e: LegendEntry): string[] =>
            e.line
              ? e.color
                ? [`line ${lineInk(look, e.color, e.shade)}`]
                : []
              : e.family && swatches.has(e.family)
                ? [`swatch ${e.family}`]
                : [],
          worn = new Set<string>(),
          boxes = new Set<string>();
        let kept: string[] = [];
        for (const k of [0, ...steps.map((_, i) => i + 1)]) {
          pages++;
          const page = stepDoc(doc, view, steps, k ? steps[k - 1] : undefined),
            paints = linePaints(page, look),
            svg = slideSvg(l, '', k || undefined);
          for (const p of paints.values())
            if (p.by === 'color') worn.add(`line ${p.ink}`).add(`swatch ${p.family}`);
          // Every page draws one key; every colored line's ink is on the page.
          const rows = (page.appearance.legend ?? []).flatMap(decided);
          if (k && rows.join() !== kept.join())
            differ.push(`${name} step ${k}: key ${rows} != ${kept}`);
          kept = rows;
          for (const [id, p] of paints)
            if (p.by === 'color' && !svg.includes(p.ink))
              differ.push(`${name}/${k} ${id}: no ${p.ink}`);
          // Nothing moves between steps: the drawing keeps its box.
          boxes.add([...svg.matchAll(/<svg[^>]*viewBox="([^"]+)"/g)].map(m => m[1]).join('|'));
        }
        keyed += kept.length;
        // A row a line decides stays exactly when a line on some page draws in it.
        for (const f of new Set((doc.appearance.legend ?? []).flatMap(decided)))
          if (kept.includes(f) !== worn.has(f))
            differ.push(`${name}: key ${f} kept=${kept.includes(f)} worn=${worn.has(f)}`);
        if (boxes.size > 1) differ.push(`${name}: the drawing moves between steps`);
      }
    }
    expect(pages).toBeGreaterThan(20);
    expect(differ).toEqual([]);
    if (pass === 'colored') expect(keyed).toBeGreaterThan(0);
  },
  30_000,
);

it('keys on each part of a continued slide only the lines that part draws (#1074)', async () => {
  const filler = Array.from(
    { length: 6 },
    (_, k) =>
      `- Extra point ${k} adds enough words to this slide that the text no longer fits beside the diagram on one page`,
  );
  const source = [
    'node api "API gateway"',
    'node orders "Orders"',
    'node payments "Payments"',
    'edge e1 api -> orders "create" color=blue',
    'edge e2 orders -> payments "retry" color=rose',
    'legend line solid "a retry" color=rose',
    '',
    'slide why "Why the retry matters"',
    'show api orders payments focus=api',
    'build',
    'text <<MD',
    '- The gateway takes every order request first and checks the caller',
    '- It hands a valid request to [orders](@orders) at once with no queue in front',
    '- Orders writes the row and returns its id before anything else runs at all',
    '- The gateway answers the caller as soon as the order id comes back to it',
    '- Nothing here waits on the payment provider or its slow network call path',
    '- The provider may time out under load during a busy sale in the evening',
    '- A timeout leaves the order open with no charge recorded against it yet',
    '- Orders then [retries](@orders) the [charge](@payments) with the same key',
    '- The retry runs three times with a back-off that doubles each time it fails',
    '- After the last retry the order is marked failed and the caller is told',
    ...filler,
    'MD',
  ].join('\n');
  const parts = (await layoutDeck(parseDeck(source))).slides;
  expect(parts.map(l => l.name)).toEqual(['why', 'why~2']);
  for (const l of parts) {
    const {
        doc,
        view,
        steps = [],
      } = l.blocks.find((x): x is PlacedDiagram => x.kind === 'diagram')!.drawn,
      look = resolveAppearance(doc!.appearance),
      worn = new Set<string>();
    for (const step of [undefined, ...l.steps])
      for (const p of linePaints(stepDoc(doc!, view, steps, step), look).values())
        if (p.by === 'color') worn.add(p.ink);
    const keyed = (stepDoc(doc!, view, steps).appearance.legend ?? []).map(e =>
      lineInk(look, e.color!, e.shade),
    );
    // Part 1 draws the rose retry line and keys it; part 2 draws no colored line and keys none.
    expect(keyed).toEqual([...worn]);
  }
});
