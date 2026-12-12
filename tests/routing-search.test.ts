import { describe, expect, it } from 'vitest';
import { pairTerms } from '../src/engines/routing/conflicts.ts';
import { STANDOFF_WEIGHT, standoffCost, standoffRuns } from '../src/engines/routing/cost.ts';
import { blocked, blockedRuns } from '../src/engines/routing/geometry.ts';
import { search } from '../src/engines/routing/search.ts';
import { defaults } from '../src/engines/routing/settings.ts';
import type { NearBox, Obstacle, Route } from '../src/engines/routing/types.ts';

const line = (id: string, x: number) =>
  ({
    id,
    points: [
      { x, y: -30 },
      { x, y: 30 },
    ],
  }) as unknown as Route;

describe('route search', () => {
  // Two lines with one id (the API accepts repeated ids) cross a grid line at one point once,
  // even with another line listed between them.
  it('counts a crossing once per id, however the lines are listed', () => {
    const s = { ...defaults, crossingPenalty: 50, bendPenalty: 28 };
    const path = search(
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      [],
      [line('dup', 50), line('mid', 70), line('dup', 50)],
      s,
    );
    expect(path).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
    ]);
  });

  // The search costs a whole grid line at once (`blockedRuns`, `standoffRuns`). Each run must
  // get the very answer the one-segment checks give: `blocked` and `standoffCost`.
  it('costs every run of a grid line as the one-segment checks do', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1664525 + 1013904223) >>> 0) % n;
    for (let round = 0; round < 40; round++) {
      const obs: Obstacle[] = [],
        near: NearBox[] = [];
      for (let i = 0; i < 8; i++) {
        const r = { x: rnd(300), y: rnd(300), w: 1 + rnd(120), h: 1 + rnd(120) };
        obs.push({
          ...r,
          ...(i % 3 === 0 ? { across: true } : {}),
          ...(i === 6 ? { gates: [r.x + 5] } : {}),
        });
        near.push({
          ...r,
          id: 'n' + i,
          band: 20,
          ...(i % 4 === 1 ? { border: true, weight: 2 } : {}),
        });
      }
      // Grid lines on the boxes' sides and bands, as the search lays them, and some between.
      const lines = [
        ...new Set([
          ...obs.flatMap(r => [r.x, r.x + r.w, r.y, r.y + r.h, r.x - 20, r.y + r.h + 20, r.x + 5]),
          rnd(400),
          rnd(400),
          rnd(400) + 0.5,
        ]),
      ].sort((a, b) => a - b);
      for (const h of [true, false])
        for (const at of lines) {
          const walled = new Uint8Array(lines.length),
            standoff = new Float64Array(lines.length);
          blockedRuns(h, at, lines, obs, walled);
          standoffRuns(h, at, lines, near, standoff);
          for (let i = 0; i + 1 < lines.length; i++) {
            const a = h ? { x: lines[i], y: at } : { x: at, y: lines[i] },
              b = h ? { x: lines[i + 1], y: at } : { x: at, y: lines[i + 1] };
            expect(walled[i] === 1).toBe(blocked(a, b, obs));
            expect(standoff[i] * STANDOFF_WEIGHT).toBe(standoffCost([a, b], near));
          }
        }
    }
  });

  // `metrics` keeps each pair's terms; lines that cannot meet must keep nothing, so a sparse
  // drawing's cache grows with the pairs that conflict, not with every pair.
  it('keeps nothing for lines that cannot meet', () => {
    const at = (x: number) => [
      { x, y: 0 },
      { x: x + 10, y: 0 },
    ];
    const a = pairTerms(at(0), at(100), 16),
      b = pairTerms(at(200), at(300), 16);
    expect(a).toBe(b);
    expect(a.crossings + a.shared.length + a.deficits.length).toBe(0);
  });
});
