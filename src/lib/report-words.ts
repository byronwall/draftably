/**
 * Hide a diagram's words for a report, and build what the sender's side drew under the hidden
 * copy's ids. The CLI, the /report page and the editor all call `hideWords`. The original text
 * goes only when the sender picks it.
 */
import { garble, type Garbled } from '../dsl/garble';
import type { ImageFiles } from '../model/image-file';
import {
  drawnDiff,
  drawnOf,
  type Drawn,
  type DrawnGeometry,
  type Mark,
  type ReportBody,
} from '../model/report';
import { renderWithScene } from '../runtime/render';
import type { Geometry } from '../runtime/geometry';

/**
 * The source a report holds, what was done to its words, the sender's drawing and marks. A page
 * that hides the words again also carries whether ids were kept and the note typed so far.
 */
export type Copy = Pick<ReportBody, 'source' | 'layout' | 'drawn' | 'app' | 'slide'> & {
  marks?: Mark[];
  keptIds?: boolean;
  note?: string;
  /**
   * A deck's page to show, by its place in the deck (`deckPages`): hiding the words again renames
   * the pages, and keeps their order.
   */
  pageAt?: number;
};

/** The layout path `garble` checks a hidden copy with: the CLI's, which the page and service use. */
export const CHECKED_WITH = 'CLI layout';

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * What the sender's side drew (`seen`), under the ids of `g.source`. An item whose new id holds a
 * word that the hidden source does not is left out, so the drawing adds no word to the report.
 */
export function sentDrawing(seen: DrawnGeometry, by: Drawn['by'], g: Garbled): Drawn | null {
  const words = new Set(wordsOf(g.source));
  return drawnOf(seen, by, id => {
    const name = g.mapId(id);
    return wordsOf(name).every(w => words.has(w)) ? name : null;
  });
}

/**
 * `source` drawn the way the CLI, the /report page and the service draw it, or null. A compare
 * gives each id where its first panel draws it.
 */
export async function geometryOf(source: string): Promise<Geometry | null> {
  try {
    const r = await renderWithScene(source);
    return r.result.ok ? (r.drawn ?? null) : null;
  } catch {
    return null;
  }
}

/** A deck page's name (`why~2@3`) as the hidden copy names it: its id renamed, its step kept. */
export const slideIn = (target: string, g: Pick<Garbled, 'mapId'>) => {
  const [name, step] = target.split('@');
  return g.mapId(name) + (step ? `@${step}` : '');
};

/**
 * `source` with its words hidden, and the sender's drawing under the hidden ids. `seen` is the
 * sender's own drawing (from the editor or the Playground); without it the CLI layout draws
 * `source`. The Playground uses the CLI layout but can pass the exact geometry on screen. When hiding changed the layout, `original` is the sender's own
 * text, to offer in its place. `elsewhere` lists the ids `seen` puts somewhere other than the CLI
 * layout does, in the sender's own names. Throws when `source` does not compile.
 */
export async function hideWords(
  source: string,
  opts: {
    keepIds?: boolean;
    seen?: DrawnGeometry;
    by?: Drawn['by'];
    slide?: string;
    images?: ImageFiles;
  } = {},
): Promise<{ hidden: Copy; original?: Copy; elsewhere: string[]; garbled: Garbled }> {
  // A deck's own pictures draw on the sender's side of the layout check; the copy has none.
  const g = await garble(source, { keepIds: opts.keepIds, images: opts.images });
  const cli = await geometryOf(source),
    seen = opts.seen ?? cli,
    by = opts.by ?? (opts.seen ? 'editor' : 'cli'),
    own = (geo: DrawnGeometry, b: Drawn['by']) => drawnOf(geo, b, id => id);
  const mine = opts.seen && own(opts.seen, by),
    fresh = cli && own(cli, 'cli'),
    elsewhere = mine && fresh ? drawnDiff(mine, fresh) : [];
  const drawn = (seen && sentDrawing(seen, by, g)) ?? undefined,
    hidden: Copy = {
      source: g.source,
      layout: g.layout.state,
      ...(drawn ? { drawn } : {}),
      ...(opts.slide ? { slide: slideIn(opts.slide, g) } : {}),
    };
  if (g.layout.state === 'same') return { hidden, elsewhere, garbled: g };
  const kept = (seen && own(seen, by)) ?? undefined;
  return {
    hidden,
    original: {
      source,
      layout: 'original',
      ...(kept ? { drawn: kept } : {}),
      ...(opts.slide ? { slide: opts.slide } : {}),
    },
    elsewhere,
    garbled: g,
  };
}
