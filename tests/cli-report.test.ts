import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli/main';
import { report, type ReportIO, type ReportOptions } from '../src/cli/report';
import { STOPWORDS } from '../src/dsl/garble-words';
import { readReportLink } from '../src/lib/report-link';
import { REPORT_LIMITS } from '../src/model/report';
import { garble } from '../src/dsl/garble';
import { deckPageName, deckPages, layoutDeck, parseDeck } from '../src/dsl/slides';
import { hideWords, slideIn } from '../src/lib/report-words';
import { readImageFiles } from '../src/server/code-files';
import { fromWire, toWire } from '../src/model/image-file';

// One switch lets a test see a garbled copy whose layout changed, which no small file gives on
// purpose.
const force = vi.hoisted(() => ({ changed: false }));
vi.mock('../src/dsl/garble', async importActual => {
  const real = await importActual<typeof import('../src/dsl/garble')>();
  return {
    ...real,
    garble: async (...args: Parameters<typeof real.garble>) => {
      const g = await real.garble(...args);
      return force.changed ? { ...g, layout: { state: 'changed', moved: ['ledger'] } } : g;
    },
  };
});

afterEach(() => {
  force.changed = false;
  vi.restoreAllMocks();
});

const SOURCE = `diagram "Quarterly invoice reconciliation"
# Finance owns the ledger.
node ledger "Ledger database"
node payments "Stripe webhooks"
edge settle ledger -> payments "reconciles nightly"
note "Retries every hour" near=payments
`;
// Every word of four or more letters the sender wrote, ids and the comment included. The
// language's own words stay, and so do function words (`every`, `with`): the garbler keeps them
// so a label still reads like a sentence, and they say nothing about the diagram.
const SYNTAX = new Set(['diagram', 'node', 'edge', 'note', 'near']);
const PRIVATE = [...new Set(SOURCE.toLowerCase().match(/[a-z]{4,}/g))].filter(
  w => !SYNTAX.has(w) && !STOPWORDS.has(w),
);

/** An io that answers nothing and sends nowhere. */
const fakeIO = (): ReportIO => ({
  fetch: (async () => new Response('{}', { status: 201 })) as typeof fetch,
  ask: async () => undefined,
  print: () => {},
  warn: () => {},
  save: () => {},
  open: () => {},
  env: {},
});

/** Run `report` with a fake server; returns what it printed and every body it sent. */
async function run(
  opts: Partial<ReportOptions>,
  {
    status = 201,
    answers = [],
    source = SOURCE,
  }: { status?: number; answers?: string[]; source?: string } = {},
) {
  const sent: Array<Record<string, unknown>> = [],
    out: string[] = [],
    opened: string[] = [];
  const io: ReportIO = {
    fetch: (async (url: string, init: RequestInit) => {
      expect(url).toBe('https://reports.test/api/v1/reports');
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(status === 201 ? { id: 'r1' } : { error: 'Too big.' }), {
        status,
      });
    }) as typeof fetch,
    // Past the last answer the input is closed.
    ask: async () => answers.shift(),
    print: line => out.push(line),
    warn: () => {},
    save: () => {},
    open: url => opened.push(url),
    env: { DRAFTABLY_API: 'https://reports.test/' },
  };
  const code = await report(
    source,
    { dry: false, send: true, asIs: false, original: false, ...opts },
    io,
  );
  return { code, out: out.join('\n'), sent, opened };
}

/** Every word a body or a link holds: its source, its marks and the sender's drawing. */
const words = (body: object) =>
  new Set(
    JSON.stringify(body)
      .toLowerCase()
      .match(/[a-z]+/g),
  );

describe('draftably report', () => {
  it('sends no word of the sender unless --original asks for it', async () => {
    const hidden = await run({ note: 'boxes overlap' });
    expect(hidden.code).toBe(0);
    expect(hidden.out).toBe('Sent: r1');
    expect(hidden.sent).toHaveLength(1);
    const body = hidden.sent[0];
    expect(body).toMatchObject({ marks: [], note: 'boxes overlap', layout: 'same' });
    expect(typeof body.version).toBe('string');
    expect(body.app).toBe(`cli ${body.version}`);
    expect(PRIVATE).toHaveLength(15);
    expect(PRIVATE.filter(w => words(body).has(w))).toEqual([]);

    expect((await run({ json: true })).out).toBe('{"id":"r1"}');

    // The sender's drawing comes along, under the hidden ids.
    expect(body.drawn).toMatchObject({ by: 'cli' });
    expect(Object.keys((body.drawn as { boxes: object }).boxes)).toHaveLength(2);

    const original = await run({ original: true });
    expect(original.sent[0]).toMatchObject({ source: SOURCE, layout: 'original' });
    expect(Object.keys(original.sent[0].drawn as object)).toContain('boxes');
    expect((original.sent[0].drawn as { lines: object }).lines).toHaveProperty('settle');
  });

  it('boxes --mark ids of a compare diagram, where a panel draws them', async () => {
    const source =
      'diagram "t"\ncompare "before" "after"\nnode a "A"\n+node b "B"\n-node c "C"\n+edge e1 a -> b\n';
    const r = await run({ mark: ['a', 'b', 'c', 'e1'], send: true }, { source });
    expect(r.code).toBe(0);
    const marks = (r.sent[0] as { marks: Array<{ kind: string }> }).marks;
    expect(marks).toHaveLength(4);
  });

  it('boxes --mark ids, named as the sender wrote them, in the copy that is sent', async () => {
    const marked = await run({ mark: ['payments', 'settle'] });
    expect(marked.code).toBe(0);
    const body = marked.sent[0] as { marks: Array<Record<string, number>>; source: string };
    expect(body.marks.map(m => m.kind)).toEqual(['rect', 'rect']);
    expect(PRIVATE.filter(w => words(body).has(w))).toEqual([]);
    // Each rect holds its box in the hidden copy's drawing, with room to spare.
    const { renderSvg } = await import('../src/runtime/render');
    const geo = (await renderSvg(body.source)) as {
      ok: true;
      value: { geometry: { nodes: Record<string, { x: number; y: number }> } };
    };
    const [, payments] = Object.entries(geo.value.geometry.nodes).sort(([, a], [, b]) => a.x - b.x);
    expect(body.marks[0].x).toBeLessThan(payments[1].x);
    expect(body.marks[0].y).toBeLessThan(payments[1].y);

    // Without --send the link opens with the marks on it.
    const link = await run({ send: false, mark: ['ledger'] });
    expect(link.code).toBe(0);
    const opened = (await readReportLink(new URL(link.opened[0]).hash))!;
    expect(opened.marks).toHaveLength(1);
    // The link says which CLI made it, for the page to send on.
    expect(opened.app).toMatch(/^cli \d+\.\d+\.\d+$/);
    expect(PRIVATE.filter(w => words(opened).has(w))).toEqual([]);

    // An id the file does not draw sends nothing.
    let err = '';
    const unknown = await report(
      SOURCE,
      { dry: false, send: true, asIs: false, original: false, mark: ['nope'] },
      { ...fakeIO(), warn: line => (err += line) },
    );
    expect([unknown, err]).toEqual([
      2,
      'No node, edge or group named nope. --mark takes an id from your file.',
    ]);
  });

  it('keeps ids only with --keep-ids, and still hides the words', async () => {
    const kept = (await run({ keepIds: true })).sent[0] as { source: string; drawn: object };
    expect(kept.source).toMatch(/node ledger /);
    expect(kept.source).toMatch(/edge settle ledger -> payments /);
    const ids = new Set(['ledger', 'payments', 'settle']);
    expect(PRIVATE.filter(w => !ids.has(w) && words(kept).has(w))).toEqual([]);
    expect(Object.keys((kept.drawn as { boxes: object }).boxes).sort()).toEqual([
      'ledger',
      'payments',
    ]);
  });

  it('asks before it sends a copy whose layout changed', async () => {
    force.changed = true;
    // Off a terminal no one can answer, so nothing is sent.
    const off = await run({});
    expect(off.code).toBe(1);
    expect(off.sent).toEqual([]);
    expect(off.out).toContain('The layout changed when we hid your text. Sorry.');

    const cancel = await run({}, { answers: ['c'] });
    expect([cancel.code, cancel.sent]).toEqual([1, []]);

    const asIs = await run({}, { answers: ['a'] });
    expect(asIs.sent[0].layout).toBe('changed');
    expect(PRIVATE.filter(w => words(asIs.sent[0]).has(w))).toEqual([]);

    const own = await run({}, { answers: ['o'] });
    expect(own.sent[0]).toMatchObject({ source: SOURCE, layout: 'original' });

    expect((await run({ asIs: true })).sent[0].layout).toBe('changed');

    // Only an exact answer counts; anything else asks again, and closed input cancels.
    const loose = await run({}, { answers: ['okay', 'yes'] });
    expect([loose.code, loose.sent]).toEqual([1, []]);
    const again = await run({}, { answers: ['okay', ' As-Is '] });
    expect(again.sent[0].layout).toBe('changed');
  });

  it('opens /report with only hidden words in the link', async () => {
    const link = async (opts: Partial<ReportOptions>, answer?: string) => {
      const ran = await run({ send: false, ...opts }, { answers: answer ? [answer] : [] });
      expect([ran.code, ran.sent, ran.opened.length]).toEqual([0, [], 1]);
      expect(ran.out).toContain(ran.opened[0]);
      const url = new URL(ran.opened[0]);
      expect(url.origin + url.pathname).toBe('https://reports.test/report');
      // All of the diagram is after the #, which a browser keeps to itself.
      expect(url.search).toBe('');
      return (await readReportLink(url.hash))!;
    };
    const hidden = await link({});
    expect(hidden.layout).toBe('same');
    expect(PRIVATE.filter(w => words(hidden).has(w))).toEqual([]);

    force.changed = true;
    const asIs = await link({}, 'a');
    expect(asIs.layout).toBe('changed');
    expect(PRIVATE.filter(w => words(asIs).has(w))).toEqual([]);
    expect(await link({}, 'o')).toMatchObject({ source: SOURCE, layout: 'original' });
    const cancel = await run({ send: false }, { answers: ['c'] });
    expect([cancel.code, cancel.opened]).toEqual([1, []]);
  });

  it('prints the server answer', async () => {
    expect((await run({}, { status: 404 })).out).toBe('Reports are turned off right now.');
    const big = await run({}, { status: 413 });
    expect([big.code, big.out]).toEqual([1, 'Not sent (413): Too big.']);
    // What the server would refuse is refused before anything is sent.
    const long = await run({ note: 'x'.repeat(REPORT_LIMITS.note + 1) });
    expect([long.code, long.sent]).toEqual([1, []]);
    expect(long.out).toBe(`Not sent: The note holds at most ${REPORT_LIMITS.note} characters.`);
  });

  it('prints the hidden copy with --dry, and its status apart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draftably-report-'));
    const file = path.join(dir, 'a.draft');
    fs.writeFileSync(file, SOURCE);
    let out = '',
      err = '';
    vi.spyOn(console, 'log').mockImplementation((...parts) => void (out += parts.join(' ') + '\n'));
    vi.spyOn(console, 'error').mockImplementation(
      (...parts) => void (err += parts.join(' ') + '\n'),
    );
    expect(await main(['report', file, '--dry'])).toBe(0);
    // The copy alone is on stdout; the layout line is on stderr.
    expect(out).not.toContain('layout:');
    expect(err.trim()).toMatch(/^layout: same \(CLI layout, (curated|all) words\)$/);
    expect(PRIVATE.filter(w => new Set(out.toLowerCase().match(/[a-z]+/g)).has(w))).toEqual([]);

    out = err = '';
    expect(await main(['report', file, '--dry', '--json'])).toBe(0);
    const json = JSON.parse(out);
    expect(json.layout).toMatchObject({ state: 'same', moved: [] });
    expect(['curated', 'all']).toContain(json.layout.checkedWith);
    expect(json.layout.path).toBe('CLI layout');
    expect(Object.keys(json.ids)).toContain('ledger');
    expect(json.source).not.toContain('ledger');
    expect(Object.keys(json.drawn.boxes)).toContain(json.ids.ledger);

    const saved = path.join(dir, 'copy.draft');
    out = '';
    expect(await main(['report', file, '--dry', '--write', saved])).toBe(0);
    expect([out, fs.readFileSync(saved, 'utf8')]).toEqual(['', json.source + '\n']);

    out = err = '';
    expect(await main(['report', path.join(dir, 'a.mmd'), '--send'])).not.toBe(0);
    expect(err).toContain('is not a draftably file');

    // The sender's deck draws its logo; the copy that is sent draws a placeholder in its place.
    out = err = '';
    expect(await main(['report', 'examples/slides/card.draft', '--dry'])).toBe(0);
    expect(err).toMatch(/^layout: changed \(/);
  });

  it('sends one deck page, named as the copy that is sent names it', async () => {
    const deck = fs.readFileSync('examples/slides/deck.draft', 'utf8');
    const g = await garble(deck),
      mine = deckPages(await layoutDeck(parseDeck(deck))),
      theirs = deckPages(await layoutDeck(parseDeck(g.source)));
    // Every page and step the sender can name is the same page in the hidden copy.
    expect(mine.map(p => theirs.indexOf(slideIn(p, g)))).toEqual(mine.map((_, i) => i));

    const sent: Array<Record<string, unknown>> = [];
    const io = {
      ...fakeIO(),
      fetch: (async (_url: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)));
        return new Response('{"id":"r1"}', { status: 201 });
      }) as typeof fetch,
    };
    const opts = { dry: false, send: true, asIs: true, original: false, slide: 'why@1' };
    expect(await report(deck, opts, io)).toBe(0);
    expect(await report(deck, { ...opts, original: true }, io)).toBe(0);
    expect(sent.map(b => b.slide)).toEqual([slideIn('why@1', g), 'why@1']);
    // A page the deck does not have, or a page of a diagram, is refused before anything is sent.
    expect(await report(deck, { ...opts, slide: 'nope' }, io)).toBe(2);
    expect(await report(SOURCE, { ...opts, slide: 'why' }, io)).toBe(2);
    expect(sent).toHaveLength(2);

    // The report page's Page list names every page a link can name: a print panel names its sheet.
    const handout = await layoutDeck(
      parseDeck(fs.readFileSync('examples/slides/handout.draft', 'utf8')),
    );
    const names = handout.slides.flatMap(l => [
      l.name,
      ...(l.panels ?? []).map(p => p.layout.name),
    ]);
    expect(names.length).toBeGreaterThan(handout.slides.length);
    for (const name of names) expect(deckPages(handout)).toContain(deckPageName(handout, name));
  });

  it('names the hidden page and its step in --dry --json (#966)', async () => {
    const deck = fs.readFileSync('examples/slides/deck.draft', 'utf8');
    let out = '';
    vi.spyOn(console, 'log').mockImplementation((...parts) => void (out += parts.join(' ') + '\n'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['report', 'examples/slides/deck.draft#why@2', '--dry', '--json'])).toBe(0);
    const { garbled } = await hideWords(deck, { slide: 'why@2' });
    // A dry run prints the hidden copy, so its page is the hidden name, with the step kept.
    expect(JSON.parse(out).slide).toBe(slideIn('why@2', garbled));
    expect(JSON.parse(out).slide).not.toBe('why@2');
  });

  it("gives the editor's layout check the CLI's answer on a deck with a picture", async () => {
    const file = path.resolve('examples/slides/card.draft'),
      source = fs.readFileSync(file, 'utf8');
    let out = '';
    vi.spyOn(console, 'log').mockImplementation((...parts) => void (out += parts.join(' ') + '\n'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['report', `${file}#card`, '--dry', '--json'])).toBe(0);
    const cli = JSON.parse(out).layout;
    // The editor gets the pictures as the file server sends them.
    const images = fromWire(toWire(readImageFiles(source, file, process.cwd())));
    const { garbled } = await hideWords(source, { slide: 'card', images });
    expect(cli.state).toBe('changed');
    expect(garbled.layout).toMatchObject({ state: cli.state, moved: cli.moved });
  });

  it('exits 2 on an option it does not know, and names the closest', async () => {
    let err = '';
    vi.spyOn(console, 'error').mockImplementation((...parts) => void (err += parts.join(' ')));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(['report', 'a.draft', '--dyr'])).toBe(2);
    expect(err).toBe('Unknown option --dyr. Did you mean --dry?');
    // `-m` takes a word; the word is not an option.
    expect(await main(['report', 'a.draft', '--send', '-m', '--orignal'])).toBe(1);
    expect(log).not.toHaveBeenCalled();
  });
});
