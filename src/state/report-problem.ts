/**
 * Report a problem: hide the words of the open diagram, then open it on draftably.dev/report to
 * be marked and sent. Only the diagram as it was opened can be reported.
 */
import { createRoot, createSignal } from 'solid-js';
import { inlineSources } from '../dsl/inline-sources';
import { reportLink, reportsEnabled } from '../lib/report-link';
import type { Copy } from '../lib/report-words';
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
    window.open(await reportLink(page, copy.source, copy.layout), '_blank', 'noopener');
  };
  toast('Hiding your words…');
  try {
    // The source is read now: an edit made while the words are hidden is not the diagram opened.
    const source = inlineSources(activeSession().currentSource(), activeSession().codeFiles());
    const { hideWords } = await import('../lib/report-words');
    // Hiding the words holds the main thread: let the toast show first.
    await new Promise(resolve => setTimeout(resolve, 30));
    const { hidden, original } = await hideWords(source);
    dismissToast();
    // The new tab opens from a press in the dialog, so a browser does not block it.
    confirmAction({
      title: original ? 'The layout changed when we hid your text. Sorry.' : 'Report a problem?',
      message:
        (original
          ? 'Choose what the report page gets.'
          : 'draftably.dev/report opens in a new tab with this diagram, its words hidden.') +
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
