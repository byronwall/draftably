/**
 * What leaves a browser when a diagram is reported: from the /report page and from the editor.
 * The CLI's two ways out are held in cli-report.test.ts.
 */
import { runInNewContext } from 'node:vm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readPastedText } from '../site/reopen';
import { sendReport, stopAnalytics } from '../site/report/report';
import { STOPWORDS } from '../src/dsl/garble-words';
import { readReportLink, reportLink } from '../src/lib/report-link';
import { hideWords, slideIn, type Copy } from '../src/lib/report-words';
import { readFileSync } from 'node:fs';
import { askReports, canReport, reportProblem } from '../src/state/report-problem';
import { prepareReport } from '../src/lib/report-handoff';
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
  source: '',
  blocked: null as string | null,
  asked: undefined as ConfirmRequest | undefined,
  /** The deck page on screen and its build step, or none for a diagram. */
  page: null as { name: string } | null,
  step: 0,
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
  hasActiveSession: () => true,
  activeSession: () => ({
    reportBlocked: () => editor.blocked,
    currentSource: () => editor.source,
    codeFiles: () => undefined,
    doc: { editor: true },
    sceneRects: () => new Map(),
    routes: () => [],
    deckPage: () => editor.page,
    slideStep: () => editor.step,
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
  editor.source = SOURCE;
  vi.stubGlobal('fetch', async () => new Response('{"enabled":true}'));
  askReports();
  await vi.waitFor(() => expect(canReport()).toBe(true));
  vi.unstubAllGlobals();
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
  editor.source = SOURCE;
  editor.blocked = null;
  editor.asked = undefined;
  editor.page = null;
  editor.step = 0;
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
  const tab = { opener: {}, location: { replace: (url: string) => opened.push(url) } };
  const open = vi.fn(() => tab);
  vi.stubGlobal('window', { open });
  await reportProblem();
  // Nothing opens until the sender presses a button.
  expect(open).not.toHaveBeenCalled();
  expect(opened).toEqual([]);
  if (button === 'main') editor.asked!.onConfirm();
  else editor.asked!.other!.run();
  // The tab must be opened synchronously on the button press.
  expect(opened).toHaveLength(1);
  expect(tab.opener).toBeNull();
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
      'places 1 thing elsewhere than a fresh draw does (ledger)',
    );

    editor.changed = true;
    const asIs = await handoff('main');
    expect([asIs.layout, leaked(asIs.source)]).toEqual(['changed', []]);
    expect(await handoff('other')).toMatchObject({ source: SOURCE, layout: 'original' });
  });

  it('does not start a handoff when the source has no matching drawing', async () => {
    editor.blocked = 'Fix the source error';
    expect(canReport()).toBe(false);
    await reportProblem();
    expect(editor.asked).toBeUndefined();
  });

  it('captures unsaved source at command time, and retries a blocked popup with that copy', async () => {
    const snapshot = SOURCE + 'size ledger width=203 height=91\n';
    editor.source = snapshot;
    const open = vi.fn(() => null);
    vi.stubGlobal('window', { open });
    const preparation = reportProblem();
    editor.source = SOURCE;
    await preparation;
    expect(open).not.toHaveBeenCalled();
    editor.asked!.onConfirm();
    expect(open).toHaveBeenCalledTimes(1);
    expect(editor.asked!.title).toBe('The report tab was blocked');
    const urls: string[] = [];
    const tab = { opener: {}, location: { replace: (url: string) => urls.push(url) } };
    vi.stubGlobal('window', { open: () => tab });
    editor.asked!.onConfirm();
    expect(tab.opener).toBeNull();
    expect(urls).toHaveLength(1);
    const copy = await readReportLink(new URL(urls[0]).hash);
    expect(copy!.source).toContain('width=203 height=91');
    expect(leaked(JSON.stringify(copy))).toEqual([]);
  });

  it('copies the selected report link only on a separate click when the popup is blocked', async () => {
    const writeText = vi.fn(async (_url: string) => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('window', { open: () => null });
    await reportProblem();
    editor.asked!.onConfirm();
    expect(writeText).not.toHaveBeenCalled();
    expect(editor.asked!.other!.label).toBe('Copy report link');
    await editor.asked!.other!.run();
    expect(writeText).toHaveBeenCalledTimes(1);
    const copy = await readReportLink(new URL(writeText.mock.calls[0][0]).hash);
    expect(leaked(JSON.stringify(copy))).toEqual([]);
  });

  it('keeps a slide in the link when the copy holds nothing else extra (#966)', async () => {
    // No marks, no drawing, no app: the page alone must still write the extra data.
    const url = await reportLink('https://site.test/report', {
      source: 'node a "A"',
      layout: 'same',
      app: '',
      slide: 'why@2',
    });
    expect(url).toContain('&d=');
    expect(await readReportLink(new URL(url).hash)).toMatchObject({ slide: 'why@2' });
  });

  it('names the deck page and its step on the hidden copy and on the original (#966)', async () => {
    const deck = readFileSync('examples/slides/deck.draft', 'utf8');
    editor.source = deck;
    editor.page = { name: 'why' };
    editor.step = 2;
    editor.changed = true;
    // The hidden copy names the page by its hidden id and keeps the step; the original names it
    // as the sender does. Both come back from the link the page opens.
    const { garbled } = await hideWords(deck, { slide: 'why@2' });
    expect((await handoff('main')).slide).toBe(slideIn('why@2', garbled));
    expect(slideIn('why@2', garbled)).not.toBe('why@2');
    expect((await handoff('other')).slide).toBe('why@2');
    // At step 0 the page draws whole, and no copy names a step.
    editor.step = 0;
    expect((await handoff('main')).slide).toBe(slideIn('why', garbled));
    expect((await handoff('other')).slide).toBe('why');
    // Four handoffs of a whole deck take about 5 s on a CI runner.
  }, 20_000);

  it('prepares the Playground handoff with hidden IDs, geometry, and site attribution', async () => {
    const before = SOURCE + 'size ledger width=203 height=91\n';
    const offer = await prepareReport(
      'https://site.test/report',
      before,
      { seen: editor.drawn as NonNullable<Parameters<typeof hideWords>[1]>['seen'], by: 'cli' },
      'site 1.0.0',
    );
    const copy = await readReportLink(new URL(offer.hiddenUrl).hash);
    expect(copy!.source).toContain('width=203 height=91');
    expect(copy!.app).toBe('site 1.0.0');
    expect(copy!.drawn?.by).toBe('cli');
    expect(Object.keys(copy!.drawn!.boxes)).toHaveLength(2);
    expect(leaked(JSON.stringify(copy))).toEqual([]);
    editor.changed = true;
    const changed = await prepareReport('https://site.test/report', before, {}, 'site 1.0.0');
    const original = await readReportLink(new URL(changed.originalUrl!).hash);
    expect(original).toMatchObject({ source: before, layout: 'original' });
  });

  // Google's script reads the whole address, and a handed-over diagram is in the fragment.
  it('never runs Google Analytics on reports or diagram fragments', () => {
    const tags = (
      analytics('G-TEST')!.transformIndexHtml as unknown as () => { children: string }[]
    )();
    /** Load a page at `pathname`: how many scripts the tag adds, and its `window`. */
    const load = (pathname: string, hash = '') => {
      const added: unknown[] = [];
      const document = {
        createElement: () => ({}),
        head: { appendChild: (n: unknown) => added.push(n) },
      };
      const page: Record<string, unknown> = { location: { pathname, hash }, document };
      // In a browser `window` is the global object, so `window.gtag` is also `gtag`.
      runInNewContext(`var window=globalThis;${tags[0].children}`, page);
      return { scripts: added.length, page };
    };
    const paths = ['/report', '/report/', '/draftably/report', '/Report'];
    expect(paths.map(p => load(p).scripts)).toEqual([0, 0, 0, 0]);

    for (const route of ['/app/', '/play', '/app/index.html']) {
      expect(load(route, '#s=example&copy=1').scripts).toBe(0);
      expect(load(route, '#other').scripts).toBe(1);
    }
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
