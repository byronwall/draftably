import { layoutDeck, type Deck, type DeckLayout } from '../dsl/slides';
import { readSource, DslError } from '../dsl/syntax';
import { readability } from './readability';

/** Only change layout directives in a copy. A source body can itself contain
 * the words "layout" or "order", so use parsed statement positions. */
export async function tryLayouts(
  source: string,
  original: DeckLayout,
  parse: (s: string) => Deck,
  width: number,
  minText?: number,
) {
  const slide = original.deck.slides[0];
  const removeLines = readSource(source).lines.flatMap(line =>
    line.kind === 'statement' &&
    line.line > slide.line &&
    line.command === 'layout' &&
    line.args[0]?.value === slide.id
      ? [line.line]
      : [],
  );
  const lines = source.split('\n');
  const trials = [];
  for (const mode of ['original', 'auto', 'row', 'column']) {
    const add = mode === 'original' || mode === 'auto' ? null : 'layout ' + slide.id + ' ' + mode;
    const draft =
      lines.filter((_, i) => !removeLines.includes(i + 1)).join('\n') +
      (add ? '\n' + add + '\n' : '');
    try {
      const result = mode === 'original' ? original : await layoutDeck(parse(draft));
      const pages = [];
      for (const l of result.slides) pages.push(await readability(l, undefined, width, minText));
      const problems = result.diagnostics.filter(
        d => d.code === 'overflow' || d.code === 'crowded-view' || d.level === 'error',
      );
      const fits =
        pages.length === 1 &&
        !problems.length &&
        pages.every(p => !p.clipped.length && !p.belowMinimum?.length);
      trials.push({
        mode,
        fits,
        problems,
        parts: pages.length,
        smallest: pages.reduce<number | null>(
          (size, p) => (p.smallest === null ? size : Math.min(size ?? Infinity, p.smallest)),
          null,
        ),
        overflow: result.slides.flatMap(l =>
          (l.overflow ?? []).map(({ stack, id, ...size }) => {
            const required = size.available + size.px;
            if (!stack) return { id, ...size, required };
            const block = l.blocks.find(b => b.id === id)!;
            return {
              scope: 'stack',
              ...size,
              required,
              block: {
                id,
                required: block.h,
                available: Math.max(0, l.region.y + l.region.h - block.y),
              },
            };
          }),
        ),
        clipped: pages.flatMap(p => p.clipped),
        belowMinimum: pages.flatMap(p => p.belowMinimum ?? []),
        add,
      });
    } catch (e) {
      if (!(e instanceof DslError) || mode === 'original') throw e;
      trials.push({ mode, fits: false, error: e.message, add });
    }
  }
  const best = trials.find(t => t.fits);
  return {
    fits: trials[0].fits,
    trials,
    suggestion:
      best && best.mode !== 'original' ? { mode: best.mode, removeLines, append: best.add } : null,
  };
}
