/**
 * What the /report page will send. A diagram's words are hidden here, in the browser, before
 * anything leaves it; the original text goes only when the sender picks it.
 */
import { garble } from '../../src/dsl/garble';
import { checkReport, type ReportBody } from '../../src/model/report';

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

/** Send the report. Resolves null when it is stored, or what to tell the sender. */
export async function sendReport(
  report: ReportBody,
  origin: string,
  io: typeof fetch = fetch,
): Promise<string | null> {
  // Refuse here what the service would refuse, before anything leaves the machine.
  const body = checkReport(report);
  if (typeof body === 'string') return body;
  let res: Response;
  try {
    res = await io(new URL('/api/v1/reports', origin).href, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return 'The report did not reach draftably. Check your connection and send again.';
  }
  if (res.status === 201) return null;
  if (res.status === 404) return 'Reports are turned off right now.';
  const { error } = (await res.json().catch(() => ({}))) as { error?: string };
  return error || `The report was not sent (${res.status}).`;
}
