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
import { projectScene, visibleRects } from '../src/dsl/project';
import { contrast, resolveAppearance } from '../src/model/appearance';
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

/** Every example in every state: the documents a reader draws. */
async function frames() {
  const out: Array<{ name: string; doc: Diagram }> = [];
  for (const file of examples) {
    const doc = projectScene(await compile(readFileSync(path.join(dir, file), 'utf8')));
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

it('draws every line in the paint linePaints decides, in the export and the viewer', async () => {
  const differ: string[] = [];
  let lines = 0,
    links = 0;
  const all = await frames();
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
          if (!drawn.length || drawn.some(x => x !== ink))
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
    }
  }
  expect(all.length).toBeGreaterThan(40);
  expect(lines).toBeGreaterThan(300);
  expect(links).toBeGreaterThan(0);
  expect(differ).toEqual([]);
});
