import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { directionNotes } from '../src/cli/direction-note';
import { penaltyNotes } from '../src/cli/penalty-note';
import { draw } from '../src/cli/variants';

const down = `node a "Start"
group first "First collection"
node b "Middle" in=first
group last "Additional collection"
node c "Finish" in=last
size b width=100 height=72
edge ab a -> b
edge bc b -> c kind=async
layout root engine=compound-flow direction=down fit=slide`;

describe('check --metrics direction note', () => {
  it('names the other direction when it removes most bends, and stays quiet when it does not', async () => {
    const [note] = await directionNotes(down, await draw(down));
    expect(note?.message).toMatch(/^direction=right draws 0 bends instead of \d+/);
    const right = down.replace('direction=down', 'direction=right');
    expect(await directionNotes(right, await draw(right))).toEqual([]);
  });

  it('names the rightward compound-flow line for a chain through groups with no direction (#601)', async () => {
    const spring = `node a "First step"
group middle "Middle group"
node b "Second step" in=middle
group last "Last group"
node c "Final step" in=last
size a width=164 height=72
size b width=212 height=71
size c width=264 height=71
edge ab a -> b
edge bc b -> c kind=async
layout root engine=compound-spring aspect=1.6 fit=slide`;
    const [note] = await directionNotes(spring, await draw(spring));
    expect(note?.message).toMatch(
      /`layout root engine=compound-flow aspect=1\.6 direction=right` draws it straight: 0 bends instead of [2-9]/,
    );
    const branched = `${spring}\nnode d "Side"\nedge ad a -> d`;
    expect(await directionNotes(branched, await draw(branched))).toEqual([]);
  });
});

describe('check --metrics crossing-penalty note', () => {
  it('has nothing to name once the router takes the crossing itself (#608, #879)', async () => {
    // At crossing-penalty=900, e7 went round other lines at 1046px where the default takes 430px.
    // Over 1.75 times the direct route, the router now takes the crossing, so no note is due.
    const source = fs.readFileSync(
      'docs/intent/diagram-quality/issues/i608-detour-vs-crossing/v0.draft',
      'utf8',
    );
    const drawn = await draw(source),
      e7 = drawn.routes.find(r => r.id === 'e7')!;
    expect(e7.points.length - 2).toBeLessThanOrEqual(2);
    expect(await penaltyNotes(source, drawn)).toEqual([]);
  });

  it('names a line that still detours past the other lines as drawn (#879)', async () => {
    // The crossing route for m7 runs along other lines, so m7 keeps its detour round them. The
    // docs promise this note for such a line. Source: heldout chess-practice-modules e1.
    const source = fs.readFileSync('tests/fixtures/crossing-detour-1200.draft', 'utf8');
    const [note] = await penaltyNotes(source, await draw(source));
    expect(note?.message).toMatch(
      /^crossing-penalty=1200 sends m7 \(runner -> board\) round other lines/,
    );
  });
});
