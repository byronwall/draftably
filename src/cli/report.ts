/**
 * `draftably report <file>`: send a badly drawn diagram to draftably with its words hidden. The
 * source is garbled here, on the sender's machine (`dsl/garble.ts`); the original text leaves
 * only with `--original`, or when the sender picks it after the layout changed. With `--send` it
 * is posted from here; without, it opens on the /report page in a link's fragment, to be marked.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { garble } from '../dsl/garble';
import type { ImageFiles } from '../model/image-file';
import { reportLink } from '../lib/report-link';
import { checkReport, type ReportBody } from '../model/report';
import { cliVersion } from './skill';

export interface ReportOptions {
  dry: boolean;
  send: boolean;
  note?: string;
  asIs: boolean;
  original: boolean;
  /** A deck's pictures, read beside the file: the layout check draws the sender's with them. */
  images?: ImageFiles;
  /** Print the /report link and leave the browser alone. */
  noOpen?: boolean;
  /** Print the result as JSON: with `dry`, the hidden copy and the ID map; with `send`, the ID. */
  json?: boolean;
  /** With `dry`, save the hidden copy to this file. */
  write?: string;
}

/** What `report` reaches outside itself; tests replace each one. */
export interface ReportIO {
  fetch: typeof fetch;
  /** The answer to a question, or undefined when no one can answer (not a terminal, or EOF). */
  ask: (question: string) => Promise<string | undefined>;
  print: (line: string) => void;
  /** A status line for a person, kept off the stdout a script reads. */
  warn: (line: string) => void;
  /** Save text to a file. */
  save: (file: string, text: string) => void;
  /** Show a page in the sender's browser, where this platform has a way to. */
  open: (url: string) => void;
  env: Record<string, string | undefined>;
}

export const reportIO = (): ReportIO => ({
  fetch: (...args) => fetch(...args),
  ask: async question => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return undefined;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      // Ctrl-D closes the input without an answer.
      return await new Promise<string | undefined>(resolve => {
        rl.once('close', () => resolve(undefined));
        rl.question(question).then(resolve, () => resolve(undefined));
      });
    } finally {
      rl.close();
    }
  },
  print: line => console.log(line),
  warn: line => console.error(line),
  save: (file, text) => fs.writeFileSync(file, text),
  open: url => {
    if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore' });
  },
  env: process.env,
});

const CHANGED = 'The layout changed when we hid your text. Sorry.';
const ANSWERS = new Map([
  ['a', 'as-is'],
  ['as-is', 'as-is'],
  ['o', 'original'],
  ['original', 'original'],
  ['c', 'cancel'],
  ['cancel', 'cancel'],
] as const);

/**
 * Garble `source` and print it (`dry`), send it (`send`), or open it on the /report page.
 * `source` must already have its `src=` files inlined. Returns the exit code.
 */
export async function report(source: string, opts: ReportOptions, io: ReportIO): Promise<number> {
  const g = await garble(source, { images: opts.images }),
    changed = g.layout.state === 'changed' ? g.layout.moved : undefined;
  if (opts.dry) {
    const text = g.source.trimEnd();
    if (opts.write) io.save(opts.write, text + '\n');
    if (opts.json)
      io.print(
        JSON.stringify({
          source: text,
          layout: { state: g.layout.state, moved: changed ?? [], checkedWith: g.checkedWith },
          ids: g.ids,
        }),
      );
    else if (!opts.write) io.print(text);
    io.warn(changed ? `layout: changed (${changed.join(', ')})` : 'layout: same');
    return 0;
  }
  let pick: 'garbled' | 'original' = opts.original ? 'original' : 'garbled';
  if (changed && !opts.original && !opts.asIs) {
    // Only an exact answer counts: `okay` must not send the original text.
    let choice: string | undefined;
    for (
      let question = `${CHANGED} Send it as is, send the original text, or cancel? [a/o/c] `;
      ;
    ) {
      const answer = (await io.ask(question))?.trim().toLowerCase();
      if (answer === undefined) break;
      choice = ANSWERS.get(answer as never);
      if (choice) break;
      question = 'Type a (as is), o (original) or c (cancel): ';
    }
    if (choice === undefined) {
      io.print(
        `${CHANGED} Not sent. Pass --as-is to send it anyway, or --original to send your text.`,
      );
      return 1;
    }
    if (choice === 'cancel') {
      io.print('Not sent.');
      return 1;
    }
    pick = choice === 'original' ? 'original' : 'garbled';
  }
  const text = pick === 'original' ? source : g.source,
    layout = pick === 'original' ? 'original' : changed ? 'changed' : 'same',
    base = (io.env.DRAFTABLY_API ?? 'https://draftably.dev').replace(/\/+$/, '');
  if (!opts.send) {
    const url = await reportLink(`${base}/report`, text, layout);
    // With --no-open the link is alone on stdout; the sentence goes to stderr.
    if (opts.noOpen) io.warn('Mark the problem and send it here:');
    else io.print('Mark the problem and send it here:');
    io.print(url);
    if (!opts.noOpen) io.open(url);
    return 0;
  }
  const body = checkReport({
    source: text,
    marks: [],
    note: opts.note ?? '',
    // The CLI build defines no __DRAFTABLY_BUILD__; the package version is the same number.
    version: cliVersion(),
    layout,
  } satisfies ReportBody);
  // Refuse here what the server would refuse, before anything leaves the machine.
  if (typeof body === 'string') {
    io.print(`Not sent: ${body}`);
    return 1;
  }
  let res: Response;
  try {
    res = await io.fetch(`${base}/api/v1/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    io.print(`Could not reach ${base}: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  if (res.status === 201) {
    const { id } = (await res.json().catch(() => ({}))) as { id?: string };
    io.print(opts.json ? JSON.stringify({ id }) : id ? `Sent: ${id}` : 'Sent.');
    return 0;
  }
  if (res.status === 404) {
    io.print('Reports are turned off right now.');
    return 1;
  }
  const answer = await res.text().catch(() => '');
  let error = answer;
  try {
    error = (JSON.parse(answer) as { error?: string }).error ?? answer;
  } catch {
    // Not JSON: print the text as it came.
  }
  io.print(`Not sent (${res.status}): ${error || res.statusText}`);
  return 1;
}
