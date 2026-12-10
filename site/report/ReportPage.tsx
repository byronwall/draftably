import { A } from '@solidjs/router';
import { createEffect, createResource, createSignal, onCleanup, onMount, Show } from 'solid-js';
import { readReportLink, reportsEnabled } from '../../src/lib/report-link';
import { hideWords, type Copy } from '../../src/lib/report-words';
import type { Mark } from '../../src/model/report';
import { Logo } from '../Logo';
import { ImportCancelled, readDiagramFile, setIntake, unreadableFile } from '../reopen';
import { SiteNav } from '../SiteNav';
import { Review } from './Review';
import { stopAnalytics } from './report';
import './report.css';

const NOT_CARRIED =
  'This image does not carry its diagram. Export it from draftably and try again.';

/**
 * `/report`: send a badly drawn diagram with its words hidden. It opens from a dropped or pasted
 * export, or from a link the CLI or the editor made, whose words are hidden already.
 */
export function ReportPage() {
  const [enabled] = createResource(() => reportsEnabled(location.origin));
  const [copy, setCopy] = createSignal<Copy | null>(null);
  const [choice, setChoice] = createSignal<{ hidden: Copy; original: Copy } | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal('');
  const [keepIds, setKeepIds] = createSignal(false);
  /** The source this page hid the words of, kept on this device so Keep IDs can hide them again. */
  const [raw, setRaw] = createSignal<string | null>(null);

  // Only the newest file or link wins, whatever order the work ends in.
  let ticket = 0;
  const begin = () => {
    setProblem('');
    setChoice(null);
    return ++ticket;
  };

  /**
   * Hide the words of a diagram this page has been handed as written. A copy on screen, with its
   * marks and note, stays until the new one is ready. `marks` carry over to the new copy.
   */
  const take = async (source: string, mine = begin(), marks?: Mark[]) => {
    setBusy(true);
    // Hiding the words holds the main thread: let the page say so first.
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const { hidden, original } = await hideWords(source, { keepIds: keepIds() });
      if (mine !== ticket) return;
      const keep = (c: Copy): Copy => (marks?.length ? { ...c, marks } : c);
      setRaw(source);
      if (original) setChoice({ hidden: keep(hidden), original: keep(original) });
      else setCopy(keep(hidden));
    } catch (error) {
      if (mine === ticket) setProblem(error instanceof Error ? error.message : String(error));
    }
    if (mine === ticket) setBusy(false);
  };

  const takeFile = async (file: File) => {
    // A file that holds no diagram leaves the page as it is, with a reason.
    const mine = begin();
    try {
      const source = await readDiagramFile(file);
      if (mine !== ticket) return;
      if (source != null) return void take(source, mine);
      setProblem(file.type.startsWith('image/') ? NOT_CARRIED : unreadableFile(file.name));
    } catch (error) {
      if (!(error instanceof ImportCancelled))
        setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };

  const fromLink = async () => {
    const link = await readReportLink(location.hash);
    if (!link) return;
    // A link from the CLI or the editor says what was done to the words; a bare one does not.
    if (!link.layout) return void take(link.source);
    begin();
    setBusy(false);
    setRaw(null);
    setCopy({ ...link, layout: link.layout });
  };
  onMount(() => {
    stopAnalytics(window);
    void fromLink();
    const onHash = () => void fromLink();
    window.addEventListener('hashchange', onHash);
    onCleanup(() => window.removeEventListener('hashchange', onHash));
  });

  // While reports are on, files dropped or pasted on this page stay here.
  createEffect(() => {
    if (!enabled()) return;
    setIntake({
      hint: 'Drop a draftably PNG, SVG or .draft file to report it',
      file: file => void takeFile(file),
      source: source => void take(source),
    });
    onCleanup(() => setIntake(null));
  });

  const reset = () => {
    begin();
    setCopy(null);
    setRaw(null);
    setBusy(false);
    history.replaceState(history.state, '', location.pathname);
  };
  // Cancel drops the new diagram only, when one is on screen already.
  const cancel = () => (copy() ? setChoice(null) : reset());
  const pick = (picked: Copy) => {
    setChoice(null);
    setCopy(picked);
  };

  let fileInput!: HTMLInputElement;

  return (
    <div class="report">
      <header class="report-head">
        <a class="wordmark" href={import.meta.env.BASE_URL}>
          <Logo />
          draftably
        </a>
        <SiteNav current="report" class="play-nav" />
      </header>
      <Show when={!enabled.loading}>
        <Show
          when={enabled()}
          fallback={
            <main class="report-empty">
              <h1>Reports are turned off right now.</h1>
              <p>Nothing on this page is sent.</p>
            </main>
          }
        >
          <Show
            when={copy()}
            keyed
            fallback={
              <main class="report-empty">
                <h1>Report a badly drawn diagram</h1>
                <p>
                  Drop or paste a draftably PNG, SVG or <code>.draft</code> file. Its words are
                  replaced on this device before anything is sent.
                </p>
                <button
                  type="button"
                  class="tool primary"
                  disabled={busy()}
                  onClick={() => fileInput.click()}
                >
                  {busy() ? 'Hiding your words…' : 'Choose a file'}
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  hidden
                  accept=".draft,.png,.svg,image/png,image/svg+xml"
                  onChange={e => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (file) void takeFile(file);
                  }}
                />
                <label class="report-keep">
                  <input
                    type="checkbox"
                    checked={keepIds()}
                    onChange={e => setKeepIds(e.currentTarget.checked)}
                  />
                  Keep IDs (they may hold private words)
                </label>
                <p class="report-problem" role="alert">
                  {problem()}
                </p>
                <A href="/docs/report-a-diagram">
                  What is hidden, the three ways to send, and what happens next
                </A>
              </main>
            }
          >
            {shown => (
              <Review
                copy={shown}
                refused={problem()}
                onReset={reset}
                keepIds={
                  raw()
                    ? {
                        on: keepIds(),
                        set: (on, marks) => {
                          setKeepIds(on);
                          void take(raw()!, begin(), marks);
                        },
                      }
                    : undefined
                }
              />
            )}
          </Show>
        </Show>
      </Show>
      <Show when={choice()}>
        {offer => (
          <dialog
            class="report-dialog"
            aria-labelledby="report-changed"
            ref={dialog => queueMicrotask(() => dialog.showModal())}
            onCancel={cancel}
          >
            <h2 id="report-changed">The layout changed when we hid your text. Sorry.</h2>
            <p>Choose what the report holds. Nothing is sent until you press Send.</p>
            <div class="report-choices">
              <button type="button" class="tool quiet" onClick={cancel}>
                Cancel
              </button>
              <button type="button" class="tool" onClick={() => pick(offer().original)}>
                Send the original text
              </button>
              <button type="button" class="tool primary" onClick={() => pick(offer().hidden)}>
                Send as is
              </button>
            </div>
          </dialog>
        )}
      </Show>
    </div>
  );
}
