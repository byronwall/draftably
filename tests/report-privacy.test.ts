/**
 * What leaves a browser when a diagram is reported: from the /report page and from the editor.
 * The CLI's two ways out are held in cli-report.test.ts.
 */
import { runInNewContext } from 'node:vm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readPastedText } from '../site/reopen';
import { sendReport, stopAnalytics } from '../site/report/report';
import { STOPWORDS } from '../src/dsl/garble-words';
import { readReportLink } from '../src/lib/report-link';
import { hideWords, type Copy } from '../src/lib/report-words';
import { reportProblem } from '../src/state/report-problem';
import type { ConfirmRequest } from '../src/state/session';
import { analytics } from '../vite.config';

const SOURCE = `diagram "Quarterly invoice reconciliation"
# Finance owns the ledger.
node ledger "Ledger database"
node payments "Stripe webhooks"
edge settle ledger -> payments "reconciles nightly"
note "Retries every hour" near=payments
`;
const SYNTAX = new Set(['diagram', 'node', 'edge', 'note', 'near']);
const PRIVATE = [...new Set(SOURCE.toLowerCase().match(/[a-z]{4,}/g))].filter(
  w => !SYNTAX.has(w) && !STOPWORDS.has(w),
);
const leaked = (text: string) => {
  const words = new Set(text.toLowerCase().match(/[a-z]+/g));
  return PRIVATE.filter(w => words.has(w));
};

// One switch gives a hidden copy whose layout changed, which no small file gives on purpose.
const editor = vi.hoisted(() => ({
  changed: false,
  asked: undefined as ConfirmRequest | undefined,
  /** What the editor drew: the CLI's drawing, with `ledger` where an editor-only bug put it. */
  drawn: undefined as unknown,
}));
vi.mock('../src/dsl/garble', async importActual => {
  const real = await importActual<typeof import('../src/dsl/garble')>();
  return {
    garble: async (source: string) => {
      const g = await real.garble(source);
      return editor.changed ? { ...g, layout: { state: 'changed', moved: ['ledger'] } } : g;
    },
  };
});
vi.mock('../src/state/active-session', () => ({
  activeSession: () => ({
    currentSource: () => SOURCE,
    codeFiles: () => undefined,
    doc: { editor: true },
    sceneRects: () => new Map(),
    routes: () => [],
    // A diagram: no deck page on screen.
    deckPage: () => null,
    slideStep: () => 0,
    imageFiles: () => undefined,
  }),
}));
// The editor's session draws `editor.drawn`; the CLI layout, which the check uses, draws as it does.
vi.mock('../src/runtime/geometry', async importActual => {
  const real = await importActual<typeof import('../src/runtime/geometry')>();
  return {
    ...real,
    placedItems: (...args: Parameters<typeof real.placedItems>) =>
      (args[0] as { editor?: boolean }).editor ? editor.drawn : real.placedItems(...args),
  };
});

beforeAll(async () => {
  const { renderSvg } = await import('../src/runtime/render');
  const r = await renderSvg(SOURCE);
  if (!r.ok || !r.value.geometry) throw Error('SOURCE does not draw');
  const geo = structuredClone(r.value.geometry);
  geo.nodes.ledger.x += 400;
  editor.drawn = geo;
});
vi.mock('../src/state/launch', () => ({
  siteUrl: (path = '') => `https://site.test/${path}`,
}));
vi.mock('../src/state/ui', () => ({
  confirmAction: (request: ConfirmRequest) => (editor.asked = request),
}));
vi.mock('../src/state/toast', () => ({ toast: () => {}, dismissToast: () => {} }));

afterEach(() => {
  editor.changed = false;
  editor.asked = undefined;
  vi.unstubAllGlobals();
});

/** The body the page posts for `copy`. */
async function posted(copy: Copy) {
  const bodies: string[] = [];
  const sent = await sendReport(
    { ...copy, marks: [], note: '', version: '1.0.0' },
    'https://site.test',
    (async (url: string, init: RequestInit) => {
      expect(url).toBe('https://site.test/api/v1/reports');
      bodies.push(String(init.body));
      return new Response('{"id":"r1"}', { status: 201 });
    }) as typeof fetch,
  );
  expect([sent, bodies.length]).toEqual([{ id: 'r1' }, 1]);
  return JSON.parse(bodies[0]) as Copy;
}

/** Press Report a problem, press `button` in its dialog, and read the page it opens. */
async function handoff(button: 'main' | 'other') {
  const opened: string[] = [];
  vi.stubGlobal('window', { open: (url: string) => opened.push(url) });
  await reportProblem();
  // Nothing opens until the sender presses a button.
  expect(opened).toEqual([]);
  if (button === 'main') editor.asked!.onConfirm();
  else editor.asked!.other!.run();
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  const url = new URL(opened[0]);
  expect(url.origin + url.pathname + url.search).toBe('https://site.test/report');
  return (await readReportLink(url.hash))!;
}

describe('a report from a browser', () => {
  it('posts hidden words from the page, and the original only when picked', async () => {
    const { hidden, original } = await hideWords(SOURCE);
    expect(original).toBeUndefined();
    expect(leaked((await posted(hidden)).source)).toEqual([]);

    editor.changed = true;
    const changed = await hideWords(SOURCE);
    expect(leaked((await posted(changed.hidden)).source)).toEqual([]);
    expect(await posted(changed.original!)).toMatchObject({ source: SOURCE, layout: 'original' });
  });

  it('opens the page from the editor with hidden words in the fragment', async () => {
    const hidden = await handoff('main');
    expect(hidden.layout).toBe('same');
    expect(leaked(hidden.source)).toEqual([]);
    expect(editor.asked!.other).toBeUndefined();
    // The editor's own drawing goes along under the hidden ids, with no word of the sender's.
    expect(hidden.drawn?.by).toBe('editor');
    expect(leaked(JSON.stringify(hidden))).toEqual([]);
    expect(Object.keys(hidden.drawn!.boxes)).toHaveLength(2);
    // The dialog names the layout path, and what this editor draws elsewhere.
    expect(editor.asked!.message).toContain('Checked with the CLI layout.');
    expect(editor.asked!.message).toContain(
      'draws 1 thing elsewhere than a fresh draw does (ledger)',
    );

    editor.changed = true;
    const asIs = await handoff('main');
    expect([asIs.layout, leaked(asIs.source)]).toEqual(['changed', []]);
    expect(await handoff('other')).toMatchObject({ source: SOURCE, layout: 'original' });
  });

  // Google's script reads the whole address, and a handed-over diagram is in the fragment.
  it('never runs Google Analytics on /report', () => {
    const tags = (
      analytics('G-TEST')!.transformIndexHtml as unknown as () => { children: string }[]
    )();
    /** Load a page at `pathname`: how many scripts the tag adds, and its `window`. */
    const load = (pathname: string) => {
      const added: unknown[] = [];
      const document = {
        createElement: () => ({}),
        head: { appendChild: (n: unknown) => added.push(n) },
      };
      const page: Record<string, unknown> = { location: { pathname }, document };
      // In a browser `window` is the global object, so `window.gtag` is also `gtag`.
      runInNewContext(`var window=globalThis;${tags[0].children}`, page);
      return { scripts: added.length, page };
    };
    const paths = ['/report', '/report/', '/draftably/report', '/Report'];
    expect(paths.map(p => load(p).scripts)).toEqual([0, 0, 0, 0]);

    // Reached inside the site: the first page loaded the tag, so /report switches it off.
    const { scripts, page } = load('/docs/report-a-diagram');
    expect(scripts).toBe(1);
    stopAnalytics(page);
    expect(page['ga-disable-G-TEST']).toBe(true);
  });

  // The page takes pasted text only when it knows it for a diagram, and then hides its words.
  it('knows pasted .draft text from ordinary text', async () => {
    const drafts = [SOURCE, `# no diagram line\n${SOURCE.split('\n').slice(2).join('\n')}`];
    expect(await Promise.all(drafts.map(readPastedText))).toEqual(drafts);
    const other = ['Meeting moved to 3pm.\nSee you there.', '## Only a heading', 'node server.js'];
    expect(await Promise.all(other.map(readPastedText))).toEqual([null, null, null]);
  });
});
