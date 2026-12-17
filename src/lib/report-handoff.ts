/** Prepare the existing report page handoff before asking the sender which copy to open. */
import { reportLink } from './report-link';
import type { hideWords } from './report-words';

export interface ReportOffer {
  title: string;
  message: string;
  confirmLabel: string;
  hiddenUrl: string;
  originalUrl?: string;
}

export async function prepareReport(
  page: string,
  source: string,
  opts: Parameters<typeof hideWords>[1],
  app?: string,
): Promise<ReportOffer> {
  const { hideWords, CHECKED_WITH } = await import('./report-words');
  // Give the caller's working message a frame before hiding words on the main thread.
  await new Promise(resolve => setTimeout(resolve, 30));
  const { hidden, original, elsewhere } = await hideWords(source, opts);
  const n = elsewhere.length,
    shown = elsewhere.slice(0, 5).join(', ') + (n > 5 ? ` and ${n - 5} more` : '');
  // Compression is async. Do it now, not from the confirmation click, which needs to
  // open the tab while the browser still recognizes a user gesture.
  const link = (copy: typeof hidden) => reportLink(page, { ...copy, app });
  return {
    title: original ? 'The layout changed when we hid your text. Sorry.' : 'Report a problem?',
    message:
      (original
        ? 'Choose what the report page gets.'
        : 'draftably.dev/report opens in a new tab with this diagram, its words hidden.') +
      ` Checked with the ${CHECKED_WITH}.` +
      (n
        ? ` This drawing places ${n === 1 ? '1 thing' : `${n} things`} elsewhere than a fresh draw does (${shown}). The report carries this drawing, so we see what you see.`
        : '') +
      ' Nothing is sent until you press Send there.',
    confirmLabel: original ? 'Send as is' : 'Open report page',
    hiddenUrl: await link(hidden),
    ...(original ? { originalUrl: await link(original) } : {}),
  };
}

/** Open from the user's confirmation click. Noopener on window.open returns null even on
 * success; open a blank tab, sever its opener before navigating, and detect a blocked popup. */
export function openReportPage(url: string): boolean {
  let tab: Window | null = null;
  try {
    tab = window.open('', '_blank');
    if (!tab) return false;
    tab.opener = null;
    tab.location.replace(url);
    return true;
  } catch {
    tab?.close();
    return false;
  }
}
