/**
 * Report a problem: hide the words of the open diagram, then open it on draftably.dev/report to
 * be marked and sent, with this editor's own drawing of it under the hidden ids. A bug in the
 * editor's layout path then reaches triage, though the page and the service draw the source again.
 */
import { createRoot, createSignal } from 'solid-js';
import { inlineSources } from '../dsl/inline-sources';
import { reportsEnabled } from '../lib/report-link';
import { openReportPage, prepareReport } from '../lib/report-handoff';
import { placedItems } from '../runtime/geometry';
import { activeSession, hasActiveSession } from './active-session';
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

/** A native source and its drawing are required, but a disk save is not. */
export const reportBlocked = () =>
  hasActiveSession() ? activeSession().reportBlocked() : 'Open a diagram first.';

const [preparing, setPreparing] = createSignal(false);
export const canReport = () => reportsOn() && !preparing() && !reportBlocked();

/** A blocked popup leaves a way to open the exact copy the sender chose, without leaving
 * the unsaved diagram or copying private text to the clipboard without another click. */
function open(url: string) {
  if (openReportPage(url)) return;
  confirmAction({
    title: 'The report tab was blocked',
    message: 'Allow popups and try again, or copy the report link and open it in another tab.',
    confirmLabel: 'Try again',
    onConfirm: () => open(url),
    other: {
      label: 'Copy report link',
      run: async () => {
        try {
          await navigator.clipboard.writeText(url);
          toast('Report link copied. Open it in a new tab.');
        } catch {
          toast('Could not copy the link. Allow popups and try reporting again.');
        }
      },
    },
  });
}

export async function reportProblem() {
  if (!canReport()) return;
  setPreparing(true);
  toast('Hiding your words…');
  try {
    // The source, images and drawing are read now: an edit made while the words are hidden
    // is not the diagram the sender saw.
    const session = activeSession(),
      source = inlineSources(session.currentSource(), session.codeFiles()),
      page = session.deckPage(),
      // A deck reports the page on screen, at its step; a page has no drawing to compare.
      slide = page ? page.name + (session.slideStep() ? `@${session.slideStep()}` : '') : undefined,
      seen = page ? undefined : placedItems(session.doc, session.sceneRects(), session.routes());
    const offer = await prepareReport(siteUrl('report'), source, {
      seen,
      slide,
      images: session.imageFiles(),
    });
    dismissToast();
    confirmAction({
      title: offer.title,
      message: offer.message,
      confirmLabel: offer.confirmLabel,
      onConfirm: () => open(offer.hiddenUrl),
      ...(offer.originalUrl
        ? { other: { label: 'Send the original text', run: () => open(offer.originalUrl!) } }
        : {}),
    });
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error));
  } finally {
    setPreparing(false);
  }
}
