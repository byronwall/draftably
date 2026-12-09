/** The /report page's one request: send the report the sender sees. */
import { checkReport, type ReportBody } from '../../src/model/report';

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
