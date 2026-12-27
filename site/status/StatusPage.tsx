import { createSignal, onCleanup, onMount } from 'solid-js';
import { Footer, Nav } from '../landing/Landing';
import './status.css';

type Status =
  | { state: 'checking' }
  | { state: 'good'; detail: string; version: string; ms: number; at: Date }
  | { state: 'bad'; detail: string; at: Date };

const TIMEOUT = 8000;

const HEADLINES = {
  checking: 'Checking the service…',
  good: 'Draftably is up',
  bad: 'Something is wrong',
};

/** Asks the live service once. Anything but its own `{ok: true}` is bad. */
async function checkHealth(signal: AbortSignal): Promise<Status> {
  const start = performance.now();
  try {
    const res = await fetch('/api/health', {
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]),
    });
    const body = await res.json().catch(() => null);
    const at = new Date();
    if (res.ok && body?.ok === true)
      return {
        state: 'good',
        detail: 'The hosted API is answering.',
        version: String(body.version ?? '–'),
        ms: Math.round(performance.now() - start),
        at,
      };
    const detail = res.ok
      ? 'The hosted API answered, but did not report that it is healthy.'
      : `The hosted API answered with an error (HTTP ${res.status}).`;
    return { state: 'bad', detail, at };
  } catch (error) {
    const slow = error instanceof DOMException && error.name === 'TimeoutError';
    const detail = slow
      ? `The hosted API did not answer within ${TIMEOUT / 1000} seconds.`
      : 'This page could not reach the hosted API. Check your own connection too.';
    return { state: 'bad', detail, at: new Date() };
  }
}

/** The hosted service's status right now, in words. There is no history to show. */
export function StatusPage() {
  const [status, setStatus] = createSignal<Status>({ state: 'checking' });
  const leave = new AbortController();
  const check = async () => {
    setStatus({ state: 'checking' });
    const next = await checkHealth(leave.signal);
    if (!leave.signal.aborted) setStatus(next);
  };
  onMount(() => {
    document.title = 'Service status · draftably';
    void check();
  });
  onCleanup(() => leave.abort());

  const detail = () => {
    const s = status();
    return s.state === 'checking' ? 'This takes a moment.' : s.detail;
  };
  const good = () => {
    const s = status();
    return s.state === 'good' ? s : undefined;
  };
  const checkedAt = () => {
    const s = status();
    return s.state === 'checking' ? '–' : s.at.toLocaleTimeString();
  };

  return (
    <div class="page">
      <Nav />
      <main id="main" class="status">
        <p class="status-label">Service status</p>
        <section class="status-card" data-state={status().state}>
          <div class="status-now" role="status">
            <svg class="status-mark" viewBox="0 0 48 48" aria-hidden="true">
              <circle cx="24" cy="24" r="24" />
              <path
                d={
                  { checking: 'M15 24h18', good: 'M14 25l7 7 14-15', bad: 'M24 12v15M24 34v1' }[
                    status().state
                  ]
                }
              />
            </svg>
            <div>
              <h1>{HEADLINES[status().state]}</h1>
              <p>{detail()}</p>
            </div>
          </div>
          <dl class="status-facts">
            <div>
              <dt>Answered in</dt>
              <dd>{good() ? `${good()!.ms} ms` : '–'}</dd>
            </div>
            <div>
              <dt>Version</dt>
              <dd>{good()?.version ?? '–'}</dd>
            </div>
            <div>
              <dt>Checked at</dt>
              <dd>{checkedAt()}</dd>
            </div>
          </dl>
        </section>
        <div class="status-foot">
          <button
            type="button"
            class="button"
            disabled={status().state === 'checking'}
            onClick={() => void check()}
          >
            Check again
          </button>
          <p>
            One live check from your browser. The CLI and editor run on your machine and work even
            when the hosted API is down.
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
