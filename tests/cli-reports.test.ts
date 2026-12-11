import { describe, expect, it } from 'vitest';
import type { ReportIO } from '../src/cli/report';
import { parseReports, reports, type ReportsArgs } from '../src/cli/reports';

const KEY = 'dft_aaaaaaaaaaaa.secret';
const option = (args: string[]) => (name: string) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
};
const parse = (...args: string[]) => parseReports(args, option(args));

/** A server that answers each tool call with `reply`, and every call it saw. */
function run(a: ReportsArgs, reply: object | number, env: Record<string, string> = {}) {
  const calls: {
      url: string;
      auth: string | null;
      body: { params: { name: string; arguments: object } };
    }[] = [],
    out: string[] = [],
    warned: string[] = [];
  const io: ReportIO = {
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        auth: new Headers(init.headers).get('authorization'),
        body: JSON.parse(String(init.body)),
      });
      return typeof reply === 'number'
        ? new Response('', { status: reply })
        : new Response(JSON.stringify({ result: reply }));
    }) as typeof fetch,
    ask: async () => undefined,
    print: line => out.push(line),
    warn: line => warned.push(line),
    save: () => {},
    open: () => {},
    env: { DRAFTABLY_API_KEY: KEY, ...env },
  };
  return reports(a, io).then(code => ({ code, calls, out, warned }));
}
const said = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

describe('reports arguments', () => {
  it('refuses what the tools would not take, before any call', () => {
    expect(parse()).toMatch(/needs one of/);
    expect(parse('show')).toMatch(/one report id/);
    expect(parse('group', 'a1')).toMatch(/--title .* or --cause/);
    expect(parse('group', 'a1', '--title', 't', '--cause', 'c')).toMatch(/not both/);
    expect(parse('state', 'a1', 'done')).toMatch(/needs a report id and a state/);
    expect(parse('state', '--cause', 'c1', 'fixed')).toMatchObject({
      words: ['fixed'],
      cause: 'c1',
    });
    expect(parse('list', '--state', 'open')).toMatch(/--state must be/);
    expect(parse('list', '--limit', '500')).toMatch(/--limit/);
  });
});

describe('reports', () => {
  it('lists reports with every cause, and keeps a sender’s control characters off the terminal', async () => {
    const list = {
      total: 1,
      counts: { new: 0, grouped: 1, fixed: 0, wontfix: 0 },
      causes: [
        {
          id: 'c1',
          title: 'Detour',
          issue_url: 'https://github.com/x/y/issues/1',
          state: 'grouped',
          reports: 1,
        },
        { id: 'c2', title: 'Gap', issue_url: null, state: 'grouped', reports: 1 },
      ],
      reports: [
        {
          id: 'r1',
          state: 'grouped',
          app: 'cli 0.25.0',
          version: '0.17.0',
          marks: 2,
          causes: ['c1', 'c2'],
          note: 'bad\u001b[2J\nline',
        },
      ],
    };
    const { code, calls, out } = await run(
      parse('list', '--state', 'grouped') as ReportsArgs,
      said(list),
    );
    expect(code).toBe(0);
    expect(calls[0]).toMatchObject({
      url: 'https://draftably.dev/mcp',
      auth: `Bearer ${KEY}`,
      body: { params: { name: 'list_reports', arguments: { state: 'grouped' } } },
    });
    const row = out.find(l => l.startsWith('r1'))!;
    expect(row).toContain('[Detour | Gap]');
    expect(row).not.toContain('\u001b');
    expect(row).not.toContain('\n');
  });

  it('sends group and state as the tools take them', async () => {
    const group = await run(
      parse('group', 'r1', 'r2', '--title', 'New cause') as ReportsArgs,
      said({ id: 'c9', added: 2 }),
    );
    expect(group.calls[0].body.params).toEqual({
      name: 'group_reports',
      arguments: { report_ids: ['r1', 'r2'], title: 'New cause' },
    });
    const cause = await run(parse('state', '--cause', 'c9', 'fixed') as ReportsArgs, {
      content: [{ type: 'text', text: 'ok' }],
    });
    expect(cause.calls[0].body.params).toEqual({
      name: 'set_state',
      arguments: { cause: 'c9', state: 'fixed' },
    });
    expect(cause.out).toEqual(['ok']);
  });

  it('says why a key is refused, and never sends it in the clear', async () => {
    const none = await run(parse('list') as ReportsArgs, 200, { DRAFTABLY_API_KEY: '' });
    expect([none.code, none.calls.length]).toEqual([1, 0]);
    const plain = await run(parse('list') as ReportsArgs, 200, {
      DRAFTABLY_API: 'http://example.com',
    });
    expect([plain.code, plain.calls.length]).toEqual([1, 0]);
    const local = await run(parse('list') as ReportsArgs, 403, {
      DRAFTABLY_API: 'http://127.0.0.1:8787',
    });
    expect(local.calls[0].url).toBe('http://127.0.0.1:8787/mcp');
    expect([local.code, local.warned.join()]).toEqual([
      1,
      expect.stringMatching(/not an admin key/),
    ]);
  });
});
