/**
 * Hide a diagram's words for a report made in a browser: the /report page and the editor. The
 * original text goes only when the sender picks it.
 */
import { garble } from '../dsl/garble';
import type { ReportBody } from '../model/report';

/** The source a report holds, and what was done to its words. */
export type Copy = Pick<ReportBody, 'source' | 'layout'>;

/**
 * `source` with its words hidden. When that changed the layout, `original` is the sender's own
 * text, to offer in its place. Throws when `source` does not compile.
 */
export async function hideWords(source: string): Promise<{ hidden: Copy; original?: Copy }> {
  const g = await garble(source);
  if (g.layout.state === 'same') return { hidden: { source: g.source, layout: 'same' } };
  return {
    hidden: { source: g.source, layout: 'changed' },
    original: { source, layout: 'original' },
  };
}
