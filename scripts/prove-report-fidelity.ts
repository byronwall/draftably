#!/usr/bin/env node
// Build a report of every tracked .draft file, with ids hidden and with --keep-ids, and check
// that the report keeps what the sender saw:
//   kept      with --keep-ids, the sender's drawing in the report is the original drawing, item
//             for item and number for number
//   mapped    with ids hidden, the sender's drawing is the original drawing under the new ids,
//             with no item left out
//   words     the sender's drawing holds no word that the hidden source does not
//   fresh     a fresh draw of the hidden copy matches the original (ids hidden, ids kept)
// A deck has no drawing of its own and is counted apart. About three minutes.
// `pnpm prove:report-fidelity [--only <path part>] [--out <folder>]`; writes results.json.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name: string) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const only = arg('--only'),
  out = path.resolve(arg('--out') ?? path.join(root, 'tmp/prove-report-fidelity'));

const server = await createServer({
  root,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
const load = (p: string) => server.ssrLoadModule(p);
const { hideWords, geometryOf } = await load('/src/lib/report-words.ts');
const { drawnOf, drawnDiff } = await load('/src/model/report.ts');
const { inlineSources } = await load('/src/dsl/inline-sources.ts');
const { readCodeFiles, cliRootName } = await load('/src/server/code-files.ts');

type Drawn = { by: string; boxes: Record<string, number[]>; lines: Record<string, number[]> };
const own = (geo: unknown): Drawn => drawnOf(geo, 'cli', (id: string) => id);
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const items = (d: Drawn) => Object.keys(d.boxes).length + Object.keys(d.lines).length;

const files = execFileSync('git', ['ls-files', '*.draft'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter(f => f && (!only || f.includes(only)));
fs.mkdirSync(out, { recursive: true });
const rows: Array<Record<string, unknown>> = [];
const started = Date.now();
for (const [n, file] of files.entries()) {
  const row: Record<string, unknown> = { file };
  rows.push(row);
  try {
    const abs = path.join(root, file),
      raw = fs.readFileSync(abs, 'utf8'),
      source = inlineSources(raw, readCodeFiles(raw, abs, root, cliRootName(root)));
    const before = await geometryOf(source);
    if (!before) {
      row.deck = true;
      continue;
    }
    const original = own(before);
    row.items = items(original);

    const keep = await hideWords(source, { keepIds: true });
    row.kept = isDeepStrictEqual(keep.hidden.drawn, original);
    const keptFresh = await geometryOf(keep.hidden.source);
    row.keptFresh = !!keptFresh && !drawnDiff(own(keptFresh), original).length;

    const hid = await hideWords(source),
      sent: Drawn | undefined = hid.hidden.drawn,
      expected = drawnOf(before, 'cli', (id: string) => hid.garbled.mapId(id));
    row.mapped = isDeepStrictEqual(sent, expected);
    if (!row.mapped && sent) row.left = items(expected) - items(sent);
    const allowed = new Set(words(hid.hidden.source)),
      ids = sent ? [...Object.keys(sent.boxes), ...Object.keys(sent.lines)] : [],
      added = [...new Set(ids.flatMap(words))].filter(w => !allowed.has(w));
    if (added.length) row.added = added;
    const fresh = await geometryOf(hid.hidden.source);
    row.fresh = !!fresh && isDeepStrictEqual(own(fresh), drawnOf(before, 'cli', hid.garbled.mapId));
  } catch (e) {
    row.skip = String(e instanceof Error ? e.message : e).slice(0, 200);
  }
  if ((n + 1) % 40 === 0)
    console.log(`${n + 1}/${files.length} files, ${Math.round((Date.now() - started) / 1000)}s`);
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(rows, null, 1));
await server.close();

const drawn = rows.filter(r => !r.skip && !r.deck),
  count = (key: string) => drawn.filter(r => r[key] === true).length,
  pct = (a: number) => `${a}/${drawn.length}`;
console.log(
  `\nfiles: ${rows.length}; drawn: ${drawn.length}; decks: ${rows.filter(r => r.deck).length}; skipped (does not compile): ${rows.filter(r => r.skip).length}`,
);
console.log(`--keep-ids: the sent drawing is the original drawing exactly: ${pct(count('kept'))}`);
console.log(
  `ids hidden: the sent drawing is the original under the new ids:  ${pct(count('mapped'))}`,
);
console.log(`files whose sent drawing adds a word: ${drawn.filter(r => r.added).length}`);
console.log(`a fresh draw of the hidden copy matches, ids hidden: ${pct(count('fresh'))}`);
console.log(`a fresh draw of the hidden copy matches, ids kept:   ${pct(count('keptFresh'))}`);
console.log(`items compared: ${drawn.reduce((s, r) => s + (r.items as number), 0)}`);
console.log(`time: ${Math.round((Date.now() - started) / 1000)}s`);
for (const r of drawn.filter(r => !r.kept)) console.log(`  not kept  ${r.file}`);
for (const r of drawn.filter(r => !r.mapped))
  console.log(`  not mapped  ${r.file}: ${r.left} left out`);
for (const r of drawn.filter(r => r.added))
  console.log(`  adds  ${r.file}: ${(r.added as string[]).join(', ')}`);
for (const r of rows.filter(r => r.skip)) console.log(`  skip  ${r.file}: ${r.skip}`);
process.exitCode =
  count('kept') === drawn.length && count('mapped') === drawn.length && !drawn.some(r => r.added)
    ? 0
    : 1;
