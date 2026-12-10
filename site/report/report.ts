/** The /report page's one request: send the report the sender sees. */
import { checkReport, type ReportBody } from '../../src/model/report';

/** Send the report. Resolves the stored report's `id`, or what to tell the sender (`error`). */
export async function sendReport(
  report: ReportBody,
  origin: string,
  io: typeof fetch = fetch,
): Promise<{ id: string } | { error: string }> {
  // Refuse here what the service would refuse, before anything leaves the machine.
  const body = checkReport(report);
  if (typeof body === 'string') return { error: body };
  let res: Response;
  try {
    res = await io(new URL('/api/v1/reports', origin).href, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { error: 'The report did not reach draftably. Check your connection and send again.' };
  }
  if (res.status === 201) {
    const { id } = (await res.json().catch(() => ({}))) as { id?: unknown };
    return { id: typeof id === 'string' ? id : '' };
  }
  if (res.status === 404) return { error: 'Reports are turned off right now.' };
  const { error } = (await res.json().catch(() => ({}))) as { error?: string };
  return { error: error || `The report was not sent (${res.status}).` };
}

/**
 * Switch Google Analytics off in this document, for a visitor who reached /report without a full
 * load: the tag that the first page loaded is still there. `ga-disable-<id>` is Google's switch.
 */
export function stopAnalytics(page: object) {
  const flags = page as Record<string, unknown>;
  if (typeof flags.GA_ID === 'string') flags[`ga-disable-${flags.GA_ID}`] = true;
}
