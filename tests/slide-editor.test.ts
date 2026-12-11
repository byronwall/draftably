import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { slideSvg } from '../src/dsl/slides';
import { layoutDeckView } from '../src/state/session/deck';

const decks = readdirSync('examples/slides')
  .filter(f => f.endsWith('.draft'))
  .map(f => `examples/slides/${f}`);

/**
 * The editor draws a slide's diagram from its scene, at the scene's own coordinates, and puts the
 * page at `origin`. The CLI draws the same diagram nested in the page at the block's place. Each
 * box must land on the same page point in both: here, each node's box in the CLI's SVG.
 */
describe('slide geometry in the editor', () => {
  it('puts every box of every example deck where the CLI draws it', async () => {
    let checked = 0;
    for (const file of decks)
      for (const page of (await layoutDeckView(readFileSync(file, 'utf8'))).pages) {
        if (!page.diagram) continue;
        const svg = slideSvg(page.layout),
          nest =
            /<g data-block="[^"]+"><svg x="([-\d.]+)" y="([-\d.]+)" width="[\d.]+" height="[\d.]+" viewBox="([-\d.]+) ([-\d.]+)/.exec(
              svg,
            )!;
        const [x, y, vx, vy] = nest.slice(1).map(Number);
        for (const o of page.diagram.scene.objects) {
          if (o.type !== 'node') continue;
          // Where the CLI puts the box's corner on the page, and where the editor does.
          const cli = { x: x + o.x - vx, y: y + o.y - vy },
            editor = { x: o.x - page.origin.x, y: o.y - page.origin.y };
          expect(editor.x).toBeCloseTo(cli.x, 1);
          expect(editor.y).toBeCloseTo(cli.y, 1);
          checked++;
        }
      }
    expect(checked).toBeGreaterThan(40);
  });

  it('draws the page under the diagram and the badges over it, and together the whole', async () => {
    const view = await layoutDeckView(readFileSync('examples/slides/deck.draft', 'utf8')),
      why = view.pages.find(p => p.name === 'why')!;
    const under = slideSvg(why.layout, '', undefined, undefined, 'under'),
      over = slideSvg(why.layout, '', undefined, undefined, 'over');
    expect(under).not.toContain('data-id="orders"');
    expect(under).toContain('A failed charge');
    expect(over).not.toContain('A failed charge');
    // Three references: a badge in the text, under, and one on each box, over; the whole has both.
    const badges = (svg: string) => svg.match(/data-badge=/g)?.length ?? 0;
    expect(badges(over)).toBe(3);
    expect(badges(under) + badges(over)).toBe(badges(slideSvg(why.layout)));
  });
});
