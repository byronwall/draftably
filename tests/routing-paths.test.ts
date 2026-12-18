import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { projectScene, visibleRects } from '../src/dsl/project';
import { computeRoutes } from '../src/model/routes';

// Path choice on the reproductions of issues #595, #601 and #604: where a line runs between
// group borders and how it passes a group title.
async function route(issue: string) {
  const source = fs.readFileSync(`docs/intent/diagram-quality/issues/${issue}/v0.draft`, 'utf8'),
    doc = projectScene(await compile(source)),
    { vg, rects } = visibleRects(doc),
    { result } = computeRoutes(doc, vg, rects, { previous: [] });
  const byId = new Map(result.routes.map(r => [r.id, r]));
  return { rect: (id: string) => rects.get(id)!, line: (id: string) => byId.get(id)! };
}

describe('route paths', () => {
  // A detour on a compact drawing saves less than half the default crossing cost, because the
  // gap between its boxes is short; the shortcut still replaces it (#970). A raised crossing
  // cost then leaves the line no more than 1.3 times the route the default cost draws.
  it('takes a clear shortcut on a compact drawing at a raised crossing cost (#970)', async () => {
    const plain = fs.readFileSync('examples/hexagonal-billing.draft', 'utf8');
    const p2 = async (source: string) => {
      const doc = projectScene(await compile(source)),
        { vg, rects } = visibleRects(doc),
        { result } = computeRoutes(doc, vg, rects, { previous: [] }),
        points = result.routes.find(r => r.id === 'p2')!.points;
      return points
        .slice(1)
        .reduce((n, p, i) => n + Math.abs(p.x - points[i].x) + Math.abs(p.y - points[i].y), 0);
    };
    const raised = `${plain.replace(/^routing .*$/m, '')}\nrouting crossing-penalty=900\n`;
    expect(await p2(raised)).toBeLessThanOrEqual(1.3 * (await p2(plain)));
  });

  it('runs a lone line down the middle of the gap between two groups (#595)', async () => {
    const { rect, line } = await route('i595-gap-center');
    const left = rect('left'),
      right = rect('right'),
      run = line('sd').points.find((p, i, ps) => i > 0 && ps[i - 1].x === p.x)!;
    const a = run.x - (left.x + left.w),
      b = right.x - run.x;
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
  });

  it('crosses a title band beside the title, straight down (#601)', async () => {
    const { line } = await route('i601-down-detour');
    for (const id of ['ab', 'bc']) {
      const ps = line(id).points;
      expect(ps).toHaveLength(2);
      expect(ps[0].x).toBe(ps[1].x);
    }
  });

  it("keeps a line out of a soft group's title text (#604)", async () => {
    const { rect, line } = await route('i604-title-stroke');
    const batch = rect('batch'),
      last = line('e8').points.at(-1)!;
    // The title "Second row of sample steps" sits at the group's top left; the line enters I
    // past its end, not through it.
    expect(last.y).toBe(rect('I').y);
    expect(last.x).toBeGreaterThan(batch.x + 140);
  });
});
