/**
 * One paint per drawn line (#751), checked on product scope: every example, with no state and in
 * each of its states. Each reader must draw a line in the ink `linePaints` decides.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { projectScene } from '../src/dsl/project';
import { resolveAppearance } from '../src/model/appearance';
import { drawnSwatch } from '../src/model/colors';
import { linePaints } from '../src/model/paint';
import { edgeInk, isDiff, withState } from '../src/model/status';
import { timelineColor } from '../src/model/timeline';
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
    out.push({ name: file, doc });
    for (const s of doc.appearance.states ?? [])
      out.push({ name: `${file} --state ${s.id}`, doc: withState(doc, s.id) });
  }
  return out;
}

it('decides every line paint as the readers draw it', async () => {
  const differ: string[] = [];
  let lines = 0,
    links = 0;
  const all = await frames();
  for (const { name, doc } of all) {
    const look = resolveAppearance(doc.appearance),
      paints = linePaints(doc, look),
      timeline = new Map(doc.layout.timelines?.flatMap(t => t.edges.map(id => [id, t])) ?? []);
    for (const e of doc.graph.edges) {
      const paint = paints.get(e.id)!,
        t = timeline.get(e.id);
      if (!t) {
        lines++;
        const drawn = edgeInk(look, e, isDiff(doc));
        if (drawn !== paint.ink) differ.push(`${name} ${e.id}: ${drawn} != ${paint.ink}`);
        continue;
      }
      links++;
      const fill = t.scope === 'root' ? look.canvas : drawnSwatch(doc, look, t.scope, 'group').fill;
      for (const m of t.over.filter(m => m.id === e.id && m.ink !== 'canvas')) {
        const drawn = timelineColor(look, m.ink, fill);
        if (drawn !== paint.ink) differ.push(`${name} ${e.id} (link): ${drawn} != ${paint.ink}`);
      }
    }
  }
  expect(all.length).toBeGreaterThan(40);
  expect(lines).toBeGreaterThan(300);
  expect(links).toBeGreaterThan(0);
  expect(differ).toEqual([]);
});
