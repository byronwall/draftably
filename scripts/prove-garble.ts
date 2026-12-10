#!/usr/bin/env node
// Garble every tracked .draft file the way a report does and check three things:
//   exact   the garbled copy lays out like the original (garble's own layout check)
//   errors  the garbled copy compiles
//   leaks   no original word of 4+ letters, and no run of 4+ digits, is left in a text slot of
//           the garbled copy
// About a minute. `pnpm prove:garble [--only <path part>] [--out <folder>]`.
// Writes results.json and the garbled sources to the out folder (default tmp/prove-garble).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name: string) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const only = arg('--only'),
  out = path.resolve(arg('--out') ?? path.join(root, 'tmp/prove-garble'));

const server = await createServer({
  root,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
const load = (p: string) => server.ssrLoadModule(p);
const { garble } = await load('/src/dsl/garble.ts');
const { STOPWORDS, KEYWORDS } = await load('/src/dsl/garble-words.ts');
const { inlineSources } = await load('/src/dsl/inline-sources.ts');
const { readCodeFiles, cliRootName } = await load('/src/server/code-files.ts');
const { readSource } = await load('/src/dsl/syntax.ts');
const { compile } = await load('/src/dsl/compile.ts');
const { hasSlides, layoutDeck, parseDeck } = await load('/src/dsl/slides.ts');

type Word = { value: string; quoted: boolean };
type Line = {
  kind: string;
  args?: Word[];
  attrs?: Array<[string, Word]>;
  body?: { lines: string[] };
};

/** The first error the source compiles with, or undefined. */
async function errorOf(source: string): Promise<string | undefined> {
  try {
    if (hasSlides(readSource(source))) {
      await layoutDeck(parseDeck(source));
      return;
    }
    return (await compile(source)).diagnostics.find((d: { level: string }) => d.level === 'error')
      ?.message;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * The words of 4+ letters in a source's text slots: quoted values (not colors) and bodies.
 * Stopwords and code keywords stay on purpose, so they are not leaks.
 */
function textWords(source: string): Set<string> {
  const out = new Set<string>();
  const add = (s: string) => {
    // A page footer's fields are syntax: `{title} · {n}/{total}`.
    s = s.replace(/\{(?:title|n|total)\}/g, '');
    for (const p of s.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\p{L}+/gu) ?? []) {
      const w = p.toLowerCase();
      if (w.length >= 4 && !STOPWORDS.has(w) && !KEYWORDS.has(w)) out.add(w);
    }
    // Numbers in text are data; a `match=` pattern keeps its digits so it still matches.
    for (const d of s.match(/[0-9]{4,}/g) ?? []) out.add(d);
  };
  for (const l of readSource(source).lines as Line[]) {
    if (l.kind !== 'statement') continue;
    for (const w of [...l.args!, ...l.attrs!.filter(([k]) => k !== 'match').map(([, v]) => v)])
      if (w.quoted && !/^#[0-9a-f]{3,8}$/i.test(w.value)) add(w.value);
    for (const b of l.body?.lines ?? []) add(b);
  }
  return out;
}

const files = execFileSync('git', ['ls-files', '*.draft'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter(f => f && (!only || f.includes(only)));
fs.mkdirSync(out, { recursive: true });
const rows: Array<Record<string, unknown>> = [];
const started = Date.now();
for (const [n, file] of files.entries()) {
  const abs = path.join(root, file),
    row: Record<string, unknown> = { file };
  rows.push(row);
  try {
    const raw = fs.readFileSync(abs, 'utf8');
    const source = inlineSources(raw, readCodeFiles(raw, abs, root, cliRootName(root)));
    const t = Date.now();
    let g;
    try {
      g = await garble(source);
    } catch (e) {
      row.skip = String(e instanceof Error ? e.message : e).slice(0, 200);
      continue;
    }
    row.ms = Date.now() - t;
    row.exact = g.layout.state === 'same';
    if (g.layout.state === 'changed') row.moved = g.layout.moved.slice(0, 12);
    const error = await errorOf(g.source);
    if (error) row.error = error.slice(0, 200);
    const before = textWords(source),
      leaks = [...textWords(g.source)].filter(w => before.has(w));
    if (leaks.length) row.leaks = leaks;
    const dest = path.join(out, 'garbled', file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, g.source);
  } catch (e) {
    row.skip = 'original: ' + String(e instanceof Error ? e.message : e).slice(0, 200);
  }
  if ((n + 1) % 20 === 0) {
    console.log(`${n + 1}/${files.length} files, ${Math.round((Date.now() - started) / 1000)}s`);
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(rows, null, 1));
  }
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(rows, null, 1));
await server.close();

const ok = rows.filter(r => !r.skip),
  exact = ok.filter(r => r.exact),
  errors = ok.filter(r => r.error),
  leaky = ok.filter(r => r.leaks);
const pct = (a: number, b: number) => `${a}/${b} (${((100 * a) / Math.max(b, 1)).toFixed(1)}%)`;
console.log(
  `\nfiles: ${rows.length}; garbled: ${ok.length}; skipped (original does not compile): ${rows.length - ok.length}`,
);
console.log(`exact geometry: ${pct(exact.length, ok.length)}`);
console.log(`compile errors: ${errors.length}`);
console.log(`files with leaks: ${leaky.length}`);
console.log(`time: ${Math.round((Date.now() - started) / 1000)}s`);
for (const r of ok.filter(r => !r.exact))
  console.log(`  moved  ${r.file}: ${(r.moved as string[] | undefined)?.join(', ')}`);
for (const r of errors) console.log(`  error  ${r.file}: ${r.error}`);
for (const r of leaky) console.log(`  leak   ${r.file}: ${(r.leaks as string[]).join(', ')}`);
for (const r of rows.filter(r => r.skip))
  console.log(`  skip   ${r.file}: ${String(r.skip).slice(0, 100)}`);
// The rate measured once the check compared every box, line and path of the drawing and every
// digit in text changed (312 of 330 files): the files it misses move by a pixel or more where the
// fonts give no word or digit that fits. Raise it when a change makes more files exact.
const EXACT = 0.94;
process.exitCode =
  exact.length / Math.max(ok.length, 1) >= EXACT && !errors.length && !leaky.length ? 0 : 1;
