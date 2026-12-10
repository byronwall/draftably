import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli/main';
import { report, type ReportIO, type ReportOptions } from '../src/cli/report';
import { STOPWORDS } from '../src/dsl/garble-words';
import { REPORT_LIMITS } from '../src/model/report';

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

/** Run `report` with a fake server; returns what it printed and every body it sent. */
async function run(
  opts: Partial<ReportOptions>,
  { status = 201, answers = [] }: { status?: number; answers?: string[] } = {},
) {
  const sent: Array<Record<string, unknown>> = [],
    out: string[] = [];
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
    env: { DRAFTABLY_API: 'https://reports.test/' },
  };
  const code = await report(
    SOURCE,
    { dry: false, send: true, asIs: false, original: false, ...opts },
    io,
  );
  return { code, out: out.join('\n'), sent };
}

const words = (body: Record<string, unknown>) =>
  new Set(
    String(body.source)
      .toLowerCase()
      .match(/[a-z]+/g),
  );

describe('draftably report', () => {
  it('sends no word of the sender unless --original asks for it', async () => {
    const hidden = await run({ note: 'boxes overlap' });
    expect(hidden.code).toBe(0);
    expect(hidden.out).toBe('Thanks, sent.');
    expect(hidden.sent).toHaveLength(1);
    const body = hidden.sent[0];
    expect(body).toMatchObject({ marks: [], note: 'boxes overlap', layout: 'same' });
    expect(typeof body.version).toBe('string');
    expect(PRIVATE).toHaveLength(15);
    expect(PRIVATE.filter(w => words(body).has(w))).toEqual([]);

    const original = await run({ original: true });
    expect(original.sent[0]).toMatchObject({ source: SOURCE, layout: 'original' });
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

  it('prints the server answer', async () => {
    expect((await run({}, { status: 404 })).out).toBe('Reports are turned off right now.');
    const big = await run({}, { status: 413 });
    expect([big.code, big.out]).toEqual([1, 'Not sent (413): Too big.']);
    // What the server would refuse is refused before anything is sent.
    const long = await run({ note: 'x'.repeat(REPORT_LIMITS.note + 1) });
    expect([long.code, long.sent]).toEqual([1, []]);
    expect(long.out).toBe(`Not sent: The note holds at most ${REPORT_LIMITS.note} characters.`);
  });

  it('prints the hidden copy with --dry, and usage with neither flag', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draftably-report-'));
    const file = path.join(dir, 'a.draft');
    fs.writeFileSync(file, SOURCE);
    let out = '';
    vi.spyOn(console, 'log').mockImplementation((...parts) => void (out += parts.join(' ') + '\n'));
    expect(await main(['report', file, '--dry'])).toBe(0);
    expect(out.trimEnd().split('\n').at(-1)).toBe('layout: same');
    expect(PRIVATE.filter(w => new Set(out.toLowerCase().match(/[a-z]+/g)).has(w))).toEqual([]);
    out = '';
    expect(await main(['report', file])).toBe(1);
    expect(out).toContain('report <file> --send');
    vi.spyOn(console, 'error').mockImplementation((...parts) => void (out += parts.join(' ')));
    expect(await main(['report', path.join(dir, 'a.mmd'), '--send'])).not.toBe(0);
    expect(out).toContain('is not a draftably file');

    // The sender's deck draws its logo; the copy that is sent draws a placeholder in its place.
    out = '';
    expect(await main(['report', 'examples/slides/card.draft', '--dry'])).toBe(0);
    expect(out.trimEnd().split('\n').at(-1)).toMatch(/^layout: changed \(/);
  });
});
