import { describe, expect, it } from 'vitest';
import { drawSource } from '../site/draw';

// The Playground draws whatever a .draft file holds: a diagram, a deck, a single slide, or a
// print page. A deck draws one page at a time.
const DECK = `deck "Refunds"
page 16:9

slide open "Refunds move to their own service"
subtitle "Platform team"

slide flow "A refund now has one path"
node api "API gateway"
node refunds "Refunds"
edge e1 api -> refunds
`;

const POSTER = `deck "Refunds move to their own service"
page a1 landscape columns=2
subtitle "What changed in checkout this quarter"

panel why "Why we split refunds out"
text <<MD
  - Refunds blocked checkout deploys
MD

panel change "What changed"
compare "Before" "After"
node api "API gateway"
+node refunds "Refunds"
-node hook "Legacy webhook"
+edge refund api -> refunds
-edge notify api -> hook
`;

// The Playground has no files: an image draws a placeholder, and the rest of the slide draws.
const IMAGE = `deck "Failures"
page 16:9

slide chart "Failed checkouts fell"
image "Failed checkouts per day" src="img/failures.png" alt="Line chart"
`;

describe('Playground drawing', () => {
  it('draws a plain diagram', async () => {
    const d = await drawSource('node a "A"\nnode b "B"\nedge e a -> b\n');
    expect(d.svg).toContain('<svg');
    expect(d.pages).toBeUndefined();
  });

  for (const [name, source, pages] of [
    ['a deck', DECK, ['open', 'flow']],
    ['a poster', POSTER, ['p1']],
    ['a slide with an image and no files', IMAGE, ['chart']],
  ] as const)
    it(`draws ${name}, one page at a time`, async () => {
      const d = await drawSource(source);
      expect(d.diagnostics.filter(x => x.level === 'error')).toEqual([]);
      expect(d.pages).toEqual(pages);
      expect(d.svg).toContain('<svg');
      const last = await drawSource(source, pages.at(-1));
      expect(last.svg).toContain('<svg');
    });

  it('draws the page asked for', async () => {
    const first = await drawSource(DECK, 'open');
    const second = await drawSource(DECK, 'flow');
    expect(first.svg).toContain('Platform team');
    expect(second.svg).toContain('A refund now has one path');
    expect(second.svg).not.toContain('Platform team');
  });

  it('shows a deck error on its line', async () => {
    const d = await drawSource('deck "x"\nslide a "A"\nnode a "A" bogus=1\n');
    expect(d.svg).toBeNull();
    expect(d.diagnostics[0]).toMatchObject({ level: 'error', line: 3 });
  });
});
