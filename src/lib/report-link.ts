/**
 * What the CLI, the editor and the /report page share about reports from a browser: the handoff
 * link and whether reports are on.
 *
 * The CLI and the editor hide the words first, then open `<site>/report#s=…&layout=…`. A fragment
 * never reaches a server.
 */
import { LAYOUTS, type ReportBody } from '../model/report';
import { decodeSource, encodeSource } from './source-hash';

/** The /report page at `page`, holding `source` and what was done to its words. */
export async function reportLink(page: string, source: string, layout: ReportBody['layout']) {
  return `${page}#${await encodeSource(source)}&layout=${layout}`;
}

/**
 * The source in a fragment, or null when it holds none. `layout` is null for a bare `#s=` link,
 * whose words no one has hidden yet.
 */
export async function readReportLink(hash: string) {
  const source = await decodeSource(hash);
  if (source == null) return null;
  return { source, layout: LAYOUTS.find(l => hash.endsWith(`&layout=${l}`)) ?? null };
}

/** Whether `origin`'s service takes reports. Off, down and unreachable are all "no". */
export async function reportsEnabled(origin: string, io: typeof fetch = fetch) {
  try {
    const res = await io(new URL('/api/v1/reports/status', origin).href);
    return res.ok && ((await res.json()) as { enabled?: unknown }).enabled === true;
  } catch {
    return false;
  }
}
