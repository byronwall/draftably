/**
 * `draftably report <file>`: send a badly drawn diagram to draftably with its words hidden. The
 * source is garbled here, on the sender's machine (`dsl/garble.ts`); the original text leaves
 * only with `--original`, or when the sender picks it after the layout changed.
 */
import { createInterface } from 'node:readline/promises';
import { garble } from '../dsl/garble';
import { cliVersion } from './skill';

// TODO(report.ts): import Mark and ReportBody from src/model/report.ts once this layer sits on
// the service layer.
type Mark =
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'arrow'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'text'; x: number; y: number; text: string };
interface ReportBody {
  source: string;
  marks: Mark[];
  note: string;
  version: string;
  layout: 'same' | 'changed' | 'original';
}

export interface ReportOptions {
  dry: boolean;
  send: boolean;
  note?: string;
  asIs: boolean;
  original: boolean;
}

/** What `report` reaches outside itself; tests replace each one. */
export interface ReportIO {
  fetch: typeof fetch;
  /** The answer to a question, or undefined when no one can answer (not a terminal). */
  ask: (question: string) => Promise<string | undefined>;
  print: (line: string) => void;
  env: Record<string, string | undefined>;
}

export const reportIO = (): ReportIO => ({
  fetch: (...args) => fetch(...args),
  ask: async question => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return undefined;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  },
  print: line => console.log(line),
  env: process.env,
});

const CHANGED = 'The layout changed when we hid your text. Sorry.';

/**
 * Garble `source` and print it (`dry`), or send it. `source` must already have its `src=` files
 * inlined. Returns the exit code.
 */
export async function report(source: string, opts: ReportOptions, io: ReportIO): Promise<number> {
  const g = await garble(source),
    changed = g.layout.state === 'changed' ? g.layout.moved : undefined;
  if (opts.dry) {
    io.print(g.source.trimEnd());
    io.print(changed ? `layout: changed (${changed.join(', ')})` : 'layout: same');
    return 0;
  }
  let pick: 'garbled' | 'original' = opts.original ? 'original' : 'garbled';
  if (changed && !opts.original && !opts.asIs) {
    const answer = (
      await io.ask(`${CHANGED} Send it as is, send the original text, or cancel? [a/o/c] `)
    )
      ?.trim()
      .toLowerCase();
    if (answer === undefined) {
      io.print(
        `${CHANGED} Not sent. Pass --as-is to send it anyway, or --original to send your text.`,
      );
      return 1;
    }
    if (answer.startsWith('a')) pick = 'garbled';
    else if (answer.startsWith('o')) pick = 'original';
    else {
      io.print('Not sent.');
      return 1;
    }
  }
  const body: ReportBody = {
    source: pick === 'original' ? source : g.source,
    marks: [],
    note: opts.note ?? '',
    // The CLI build defines no __DRAFTABLY_BUILD__; the package version is the same number.
    version: cliVersion(),
    layout: pick === 'original' ? 'original' : changed ? 'changed' : 'same',
  };
  const base = (io.env.DRAFTABLY_API ?? 'https://draftably.dev').replace(/\/+$/, '');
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
    io.print('Thanks, sent.');
    return 0;
  }
  if (res.status === 404) {
    io.print('Reports are turned off right now.');
    return 1;
  }
  const text = await res.text().catch(() => '');
  let error = text;
  try {
    error = (JSON.parse(text) as { error?: string }).error ?? text;
  } catch {
    // Not JSON: print the text as it came.
  }
  io.print(`Not sent (${res.status}): ${error || res.statusText}`);
  return 1;
}
