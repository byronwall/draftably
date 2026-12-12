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
import { CHECKED_WITH, geometryOf, sentDrawing, slideIn, type Copy } from '../lib/report-words';
import { hasSlides, layoutDeck, parseDeck, pickLayout } from '../dsl/slides';
import { DslError, readSource } from '../dsl/syntax';
import { checkReport, drawnOf, markAround, type Mark, type ReportBody } from '../model/report';
import { itemBox, type Geometry } from '../runtime/geometry';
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
  /** Keep the ids as written: the sender chose to send them. */
  keepIds?: boolean;
  /** The sender's ids of the nodes, edges and groups to box in the report. */
  mark?: string[];
  /** The deck page the report is about (`file.draft#why`). A deck sent without one is about its first page. */
  slide?: string;
}

/** What `report` reaches outside itself; tests replace each one. */
export interface ReportIO {
  fetch: typeof fetch;
  /** The answer to a question, or undefined when no one can answer (not a terminal, or EOF). */
  ask: (question: string) => Promise<string | undefined>;
  print: (line: string) => void;
  /** A status line for a person, kept off the stdout a script reads. */
  warn: (line: string) => void;
  /** Save text or bytes to a file. */
  save: (file: string, data: string | Uint8Array) => void;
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
  save: (file, data) => fs.writeFileSync(file, data),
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
  if (opts.slide) {
    if (!hasSlides(readSource(source))) {
      io.warn(`This file has no slides; report it without #${opts.slide}.`);
      return 2;
    }
    try {
      pickLayout(await layoutDeck(parseDeck(source, undefined, opts.images)), opts.slide);
    } catch (error) {
      if (!(error instanceof DslError)) throw error;
      io.warn(error.message);
      return 2;
    }
  }
  const g = await garble(source, { images: opts.images, keepIds: opts.keepIds }),
    changed = g.layout.state === 'changed' ? g.layout.moved : undefined,
    /** The page in the copy that is sent: renamed with the words, or as written in the original. */
    slideOf = (own: boolean) =>
      opts.slide ? { slide: own ? opts.slide : slideIn(opts.slide, g) } : {};
  // What the sender sees: the CLI layout of their own file.
  const seen = await geometryOf(source);
  const unknown = (opts.mark ?? []).filter(id => !seen || !itemBox(seen, id));
  if (unknown.length) {
    io.warn(
      `No node, edge or group named ${unknown.join(', ')}. --mark takes an id from ${seen ? 'your file' : 'a diagram (a deck has none)'}.`,
    );
    return 2;
  }
  /** The marks and the sender's drawing for `text`, the source that is sent. */
  const extras = async (text: string, own: boolean) => {
    const drawn = seen && (own ? drawnOf(seen, 'cli', id => id) : sentDrawing(seen, 'cli', g)),
      there: Geometry | null = opts.mark?.length ? await geometryOf(text) : null,
      marks: Mark[] = [],
      missed: string[] = [];
    for (const id of opts.mark ?? []) {
      const box = there && itemBox(there, own ? id : g.mapId(id));
      if (box) marks.push(markAround(box));
      else missed.push(id);
    }
    const out: Pick<Copy, 'marks' | 'drawn'> = {
      ...(drawn ? { drawn } : {}),
      ...(marks.length ? { marks } : {}),
    };
    return { ...out, missed };
  };
  const checked = `${CHECKED_WITH}, ${g.checkedWith === 'curated' ? 'curated words' : 'all words'}`;
  if (opts.dry) {
    const text = g.source.trimEnd(),
      { marks, drawn, missed } = await extras(g.source, false);
    if (opts.write) io.save(opts.write, text + '\n');
    if (opts.json)
      io.print(
        JSON.stringify({
          source: text,
          layout: {
            state: g.layout.state,
            moved: changed ?? [],
            checkedWith: g.checkedWith,
            path: CHECKED_WITH,
          },
          ids: g.ids,
          marks: marks ?? [],
          drawn: drawn ?? null,
          slide: slideOf(false).slide ?? null,
        }),
      );
    else if (!opts.write) io.print(text);
    io.warn(
      changed
        ? `layout: changed (${changed.join(', ')}) (${checked})`
        : `layout: same (${checked})`,
    );
    if (opts.slide) io.warn(`slide: ${slideOf(false).slide}`);
    if (missed.length) io.warn(`Not marked: ${missed.join(', ')} is not drawn in the hidden copy.`);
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
    base = (io.env.DRAFTABLY_API ?? 'https://draftably.dev').replace(/\/+$/, ''),
    { marks, drawn, missed } = await extras(text, pick === 'original');
  if (missed.length) {
    io.print(`Not sent: ${missed.join(', ')} is not drawn in the copy that would be sent.`);
    return 1;
  }
  if (!opts.send) {
    const url = await reportLink(`${base}/report`, {
      source: text,
      layout,
      app: `cli ${cliVersion()}`,
      ...(drawn ? { drawn } : {}),
      ...(marks ? { marks } : {}),
      ...slideOf(pick === 'original'),
    });
    // With --no-open the link is alone on stdout; the sentence goes to stderr.
    if (opts.noOpen) io.warn('Mark the problem and send it here:');
    else io.print('Mark the problem and send it here:');
    io.print(url);
    if (!opts.noOpen) io.open(url);
    return 0;
  }
  const body = checkReport({
    source: text,
    marks: marks ?? [],
    note: opts.note ?? '',
    // The CLI build defines no __DRAFTABLY_BUILD__; the package version is the same number.
    version: cliVersion(),
    app: `cli ${cliVersion()}`,
    layout,
    ...(drawn ? { drawn } : {}),
    ...slideOf(pick === 'original'),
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
