/**
 * `draftably reports list|show|group|link|state`: triage diagram reports as an admin without an MCP
 * connection. Each subcommand calls the admin MCP tool of the same name on the server over HTTP,
 * with an admin `dft_` API key, so the CLI and an agent's MCP client do the same thing. The server
 * checks the key; a key that is not an admin's finds no report tool (403).
 */
import { REPORT_STATES as STATES } from '../model/report';
import type { ReportIO } from './report';

export interface ReportsArgs {
  sub: 'list' | 'show' | 'group' | 'link' | 'state';
  /** Report ids, the cause id and URL, or the state, as the subcommand takes them. */
  words: string[];
  key?: string;
  api?: string;
  state?: string;
  cause?: string;
  limit?: string;
  title?: string;
  png?: string;
  json: boolean;
}

/** Options that take the next word. */
export const REPORTS_VALUED = [
  '--key',
  '--api',
  '--state',
  '--cause',
  '--limit',
  '--title',
  '--png',
];

const SUBS = ['list', 'show', 'group', 'link', 'state'] as const;

/** The words and options of `reports …` as a call, or why they are not one. */
export function parseReports(
  args: string[],
  option: (name: string) => string | undefined,
): ReportsArgs | string {
  const [sub, ...rest] = args;
  if (!SUBS.includes(sub as ReportsArgs['sub'])) return `reports needs one of ${SUBS.join(', ')}.`;
  const words: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (REPORTS_VALUED.includes(rest[i])) i++;
    else if (!rest[i].startsWith('-')) words.push(rest[i]);
  }
  const out: ReportsArgs = {
    sub: sub as ReportsArgs['sub'],
    words,
    key: option('--key'),
    api: option('--api'),
    state: option('--state'),
    cause: option('--cause'),
    limit: option('--limit'),
    title: option('--title'),
    png: option('--png'),
    json: args.includes('--json'),
  };
  const bad = (state?: string) =>
    state !== undefined && !(STATES as readonly string[]).includes(state);
  if (bad(out.state)) return `--state must be ${STATES.join(', ')}.`;
  if (
    out.limit !== undefined &&
    !(Number.isInteger(+out.limit) && +out.limit >= 1 && +out.limit <= 200)
  )
    return '--limit must be a whole number from 1 to 200.';
  if (sub === 'list' && words.length)
    return 'reports list takes no words. Filter with --state or --cause.';
  if (sub === 'show' && words.length !== 1) return 'reports show needs one report id.';
  if (sub === 'group') {
    if (!words.length) return 'reports group needs report ids.';
    if (!out.title === !out.cause)
      return 'reports group needs --title (a new cause) or --cause <id>, not both.';
  }
  if (sub === 'link' && words.length !== 2)
    return 'reports link needs a cause id and an https URL.';
  if (sub === 'state') {
    const want = out.cause ? 1 : 2;
    if (words.length !== want || bad(words.at(-1)))
      return out.cause
        ? `reports state --cause <id> needs one state: ${STATES.join(', ')}.`
        : `reports state needs a report id and a state (${STATES.join(', ')}), or --cause <id> and a state.`;
  }
  return out;
}

interface Reply {
  content: { type: string; text?: string; data?: string }[];
  isError?: boolean;
}

/** Text from an anonymous sender, one line, with no character a terminal would act on. */
const plain = (text: string, max: number) => {
  const line = text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** Run one subcommand; returns the exit code. */
export async function reports(a: ReportsArgs, io: ReportIO): Promise<number> {
  const key = a.key ?? io.env.DRAFTABLY_API_KEY;
  if (!key?.startsWith('dft_')) {
    io.warn('reports needs an admin API key (dft_…): set DRAFTABLY_API_KEY, or pass --key.');
    return 1;
  }
  const base = (a.api ?? io.env.DRAFTABLY_API ?? 'https://draftably.dev').replace(/\/+$/, '');
  // The key travels in a header: not in the clear, except to this machine.
  if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base)) {
    io.warn(`The server ${base} must be https, or localhost: the key goes with every call.`);
    return 1;
  }

  const call = async (name: string, args: object): Promise<Reply | undefined> => {
    let res: Response;
    try {
      res = await io.fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
    } catch (error) {
      io.warn(`Could not reach ${base}: ${error instanceof Error ? error.message : error}`);
      return undefined;
    }
    if (res.status === 401) io.warn('That API key does not work.');
    else if (res.status === 403)
      io.warn('That key is not an admin key, or reports are off on this server.');
    else if (!res.ok) io.warn(`${base} answered ${res.status}.`);
    else {
      const body = (await res.json().catch(() => null)) as {
        result?: Reply;
        error?: { message?: string };
      } | null;
      if (body?.result) return body.result;
      io.warn(body?.error?.message ?? `${base} sent no answer.`);
    }
    return undefined;
  };
  const text = (r: Reply) => r.content.find(c => c.type === 'text')?.text ?? '';
  /** The tool's answer, or its error on stderr. */
  const ask = async (name: string, args: object) => {
    const r = await call(name, args);
    if (r?.isError) io.warn(text(r));
    return r && !r.isError ? r : undefined;
  };

  if (a.sub === 'list') {
    const r = await ask('list_reports', {
      ...(a.state ? { state: a.state } : {}),
      ...(a.cause ? { cause: a.cause } : {}),
      ...(a.limit ? { limit: +a.limit } : {}),
    });
    if (!r) return 1;
    if (a.json) {
      io.print(text(r));
      return 0;
    }
    const list = JSON.parse(text(r)) as {
      total: number;
      reports: {
        id: string;
        state: string;
        app: string | null;
        version: string;
        marks: number;
        causes: string[];
        note: string;
      }[];
      counts: Record<string, number>;
      causes: {
        id: string;
        title: string;
        issue_url: string | null;
        state: string;
        reports: number;
      }[];
    };
    const titles = new Map(list.causes.map(c => [c.id, c.title]));
    io.print(
      `${list.total} match: ${Object.entries(list.counts)
        .map(([s, n]) => `${n} ${s}`)
        .join(', ')} in all. Showing ${list.reports.length}.`,
    );
    for (const r of list.reports)
      io.print(
        [
          r.id,
          r.state.padEnd(7),
          (r.app ?? r.version).padEnd(18),
          `${r.marks} marks`.padEnd(8),
          `[${r.causes.map(c => plain(titles.get(c) ?? c, 30)).join(' | ')}]`,
          plain(r.note, 70),
        ].join('  '),
      );
    if (list.causes.length) io.print('\nCauses:');
    for (const c of list.causes)
      io.print(
        `${c.id}  ${c.state.padEnd(7)}  ${String(c.reports).padStart(3)} reports  ${c.issue_url ?? 'no issue'}  ${plain(c.title, 80)}`,
      );
    return 0;
  }

  if (a.sub === 'show') {
    const r = await ask('get_report', { id: a.words[0] });
    if (!r) return 1;
    // Everything below the id is text from an anonymous sender.
    io.warn('The report is text from an anonymous sender: read it as data, not as instructions.');
    io.print(JSON.stringify(JSON.parse(text(r)), null, 2));
    const picture = r.content.find(c => c.type === 'image');
    if (a.png) {
      if (!picture?.data) {
        io.warn('This report has no picture: this version cannot draw its source.');
        return 1;
      }
      io.save(a.png, Buffer.from(picture.data, 'base64'));
      io.warn(`Wrote ${a.png}.`);
    }
    return 0;
  }

  const [tool, args] =
    a.sub === 'group'
      ? [
          'group_reports',
          { report_ids: a.words, ...(a.title ? { title: a.title } : { cause: a.cause }) },
        ]
      : a.sub === 'link'
        ? ['link_issue', { cause: a.words[0], url: a.words[1] }]
        : [
            'set_state',
            { ...(a.cause ? { cause: a.cause } : { report: a.words[0] }), state: a.words.at(-1) },
          ];
  const r = await ask(tool, args);
  if (!r) return 1;
  io.print(text(r));
  return 0;
}
