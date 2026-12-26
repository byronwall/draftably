import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { projectScene, visibleRects } from '../src/dsl/project';
import { computeRoutes, lackingLabels } from '../src/model/routes';

const Q = 'docs/intent/diagram-quality';
/** The labels that lack room on the routed drawing: a line through one, or one off its line. */
async function lacking(file: string) {
  const doc = projectScene(await compile(readFileSync(file, 'utf8'))),
    { vg, rects } = visibleRects(doc);
  return lackingLabels(computeRoutes(doc, vg, rects, { previous: [] }).routes).map(l => l.id);
}

it('gives a label room on one side of a fan run that splits its gap (#973)', async () => {
  expect(await lacking(`${Q}/population/plan-viewer-7594c88295/v0.draft`)).toEqual([]);
});

it('gives a lane handoff room for its label beside the leg (#890)', async () => {
  expect(await lacking(`${Q}/issues/i890-lane-handoff-label/v0.draft`)).toEqual([]);
});

it('moves columns apart for labels beside upright two-way lines (#1177, #976)', async () => {
  expect(await lacking('tests/fixtures/population-51f64997.draft')).toEqual([]);
});
