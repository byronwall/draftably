/**
 * Report a problem: hide the words of the open diagram, then open it on draftably.dev/report to
 * be marked and sent, with this editor's own drawing of it under the hidden ids. A bug in the
 * editor's layout path then reaches triage, though the page and the service draw the source again.
 */
import { createRoot, createSignal } from 'solid-js';
import { inlineSources } from '../dsl/inline-sources';
import { reportLink, reportsEnabled } from '../lib/report-link';
import type { Copy } from '../lib/report-words';
import { placedItems } from '../runtime/geometry';
import { activeSession } from './active-session';
import { siteUrl } from './launch';
import { dismissToast, toast } from './toast';
import { confirmAction } from './ui';

const [enabled, setEnabled] = createRoot(() => createSignal(false));
let asked = false;

/** Whether the service takes reports: false until `askReports` has its answer. */
export const reportsOn = enabled;

/**
 * Ask the site when something that would show the entry opens, so an editor that is only drawing
 * sends nothing. A "no" is asked again, in case the site could not be reached.
 */
export function askReports() {
  if (asked) return;
  asked = true;
  void reportsEnabled(new URL(siteUrl()).origin).then(on => {
    asked = on;
    setEnabled(on);
  });
}

export async function reportProblem() {
  const page = siteUrl('report');
  const open = async (copy: Copy) => {
    window.open(await reportLink(page, copy), '_blank', 'noopener');
  };
  toast('Hiding your words…');
  try {
    // The source and the drawing are read now: an edit made while the words are hidden is not
    // the diagram the sender saw.
    const session = activeSession(),
      source = inlineSources(session.currentSource(), session.codeFiles()),
      page = session.deckPage(),
      // A deck reports the page on screen, at its step; a page has no drawing to compare.
      slide = page ? page.name + (session.slideStep() ? `@${session.slideStep()}` : '') : undefined,
      seen = page ? undefined : placedItems(session.doc, session.sceneRects(), session.routes());
    const { hideWords, CHECKED_WITH } = await import('../lib/report-words');
    // Hiding the words holds the main thread: let the toast show first.
    await new Promise(resolve => setTimeout(resolve, 30));
    const { hidden, original, elsewhere } = await hideWords(source, {
      seen,
      slide,
      images: session.imageFiles(),
    });
    dismissToast();
    const n = elsewhere.length,
      shown = elsewhere.slice(0, 5).join(', ') + (n > 5 ? ` and ${n - 5} more` : '');
    // The new tab opens from a press in the dialog, so a browser does not block it.
    confirmAction({
      title: original ? 'The layout changed when we hid your text. Sorry.' : 'Report a problem?',
      message:
        (original
          ? 'Choose what the report page gets.'
          : 'draftably.dev/report opens in a new tab with this diagram, its words hidden.') +
        ` Checked with the ${CHECKED_WITH}.` +
        (n
          ? ` This editor draws ${n === 1 ? '1 thing' : `${n} things`} elsewhere than a fresh draw does (${shown}). The report carries this editor's drawing, so we see what you see.`
          : '') +
        ' Nothing is sent until you press Send there.',
      confirmLabel: original ? 'Send as is' : 'Open report page',
      onConfirm: () => void open(hidden),
      ...(original
        ? { other: { label: 'Send the original text', run: () => void open(original) } }
        : {}),
    });
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error));
  }
}
