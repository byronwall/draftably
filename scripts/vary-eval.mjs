#!/usr/bin/env node
/**
 * Ask whether `draftably vary` does net good: run it over the audit diagrams, and score the file
 * as written, the base ref's pick and this checkout's pick with the diagram audit.
 *
 *   node scripts/vary-eval.mjs [--part tune|holdout|all] [--base origin/main] [--only a,b]
 *                              [--sheet] [--jobs N] [--out tmp/vary-eval]
 *
 * `tune` (the default) is the corpus, the examples, the issue reproductions and every second
 * population diagram. `holdout` is the held-out set and the other half of the population: run it
 * once, at the end. `vary` ranks by its own numbers, so the verdict comes from the audit's defect
 * index (docs/intent/diagram-quality/RUBRIC.md), which `vary` never reads. A pick that changes the
 * drawing and moves the index by less than 0.5 either way counts as "only moved".
 *
 * Writes `<out>/<part>/report.md`, `results.json` and each pick's source under `picks/`; `--sheet`
 * adds a sheet of file, base pick and new pick for every diagram whose recommendation changed.
 * Audits are cached by source and by this checkout's drawing code, and the base picks by ref.
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const node = (argv, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, argv, { cwd: root, stdio: 'pipe', ...options });
    let text = '';
    child.stdout.on('data', d => (text += d));
    child.stderr.on('data', d => (text += d));
    child.on('close', code =>
      code ? reject(new Error(`${argv.join(' ')} failed:\n${text.slice(-2000)}`)) : resolve(text),
    );
  });

// ---------- worker: run one side's `vary` on a share of the files ----------
if (process.argv[2] === '--worker') {
  const job = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const { draw, tooWide, vary } = await import(pathToFileURL(job.bundle).href);
  const rows = [];
  for (const { slug, file } of job.files) {
    const source = fs.readFileSync(file, 'utf8');
    try {
      // The shape `draftably vary` ranks for when no `--fit` is given.
      const fit = tooWide((await draw(source)).metrics) ? 'slide' : undefined;
      const start = performance.now(),
        result = await vary(source, { fit }),
        ms = Math.round(performance.now() - start),
        pick = result.variants.find(v => v.id === result.recommended);
      rows.push({
        slug,
        fit,
        ms,
        title: pick.title,
        source: result.drawn.get(pick.id).source,
        metrics: pick.metrics,
        file: result.variants[0].metrics,
      });
    } catch (error) {
      rows.push({ slug, error: String(error.message ?? error) });
    }
  }
  fs.writeFileSync(job.out, JSON.stringify(rows));
  process.exit(0);
}

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args.splice(i, 2)[1];
};
const sheet = args.includes('--sheet') && args.splice(args.indexOf('--sheet'), 1).length > 0;
const part = option('--part', 'tune'),
  baseRef = option('--base', 'origin/main'),
  only = option('--only')?.split(','),
  jobs = Number(option('--jobs', Math.max(1, os.cpus().length - 2))),
  home = path.resolve(root, option('--out', 'tmp/vary-eval')),
  out = path.join(home, part);
if (args.length || !['tune', 'holdout', 'all'].includes(part)) {
  console.error(
    'Usage: node scripts/vary-eval.mjs [--part tune|holdout|all] [--base <ref>] [--only a,b] [--sheet] [--jobs N] [--out <dir>]',
  );
  process.exit(1);
}

// ---------- inputs ----------
const quality = path.join(root, 'docs/intent/diagram-quality');
const folders = set =>
  fs
    .readdirSync(path.join(quality, set))
    .sort()
    .map(slug => ({ slug, file: path.join(quality, set, slug, 'v0.draft') }))
    .filter(x => fs.existsSync(x.file));
const examples = fs
  .readdirSync(path.join(root, 'examples'))
  .filter(f => f.endsWith('.draft'))
  .sort()
  .map(f => ({
    slug: `example-${path.basename(f, '.draft')}`,
    file: path.join(root, 'examples', f),
  }));
const population = folders('population'),
  tune = [
    ...folders('corpus'),
    ...examples,
    ...folders('issues'),
    ...population.filter((_, i) => i % 2),
  ],
  holdout = [...folders('heldout'), ...population.filter((_, i) => !(i % 2))];
const files = { tune, holdout, all: [...tune, ...holdout] }[part].filter(
  f => !only || only.includes(f.slug),
);
if (!files.length) throw Error('No diagrams selected.');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// ---------- each side's picks ----------
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const sha = git('rev-parse', '--verify', `${baseRef}^{commit}`).slice(0, 10),
  baseRoot = path.join(root, 'tmp/audit-base', sha);
if (!fs.existsSync(path.join(baseRoot, 'package.json')))
  git('worktree', 'add', '--quiet', '--detach', '--force', baseRoot, sha);
const share = (list, n) =>
  Array.from({ length: n }, (_, i) => list.filter((_, j) => j % n === i)).filter(l => l.length);
async function picks(side, cwd) {
  const dist = path.join(out, 'bundle', side);
  await node(
    [
      path.join(root, 'node_modules/vite/bin/vite.js'),
      ...['build', '--ssr', 'src/cli/variants.ts', '--outDir', dist, '--emptyOutDir'],
      ...['--target', 'node22', '--logLevel', 'error'],
    ],
    { cwd },
  );
  const parts = await Promise.all(
    share(files, jobs).map(async (list, i) => {
      const job = path.join(out, 'bundle', `${side}-${i}.json`),
        rows = path.join(out, 'bundle', `${side}-${i}-rows.json`);
      fs.writeFileSync(
        job,
        JSON.stringify({ bundle: path.join(dist, 'variants.js'), files: list, out: rows }),
      );
      await node([fileURLToPath(import.meta.url), '--worker', job]);
      return JSON.parse(fs.readFileSync(rows, 'utf8'));
    }),
  );
  return new Map(parts.flat().map(r => [r.slug, r]));
}
// One side after the other, so both sides' times are taken under the same load. The base side is
// kept for the next run.
const inputs = crypto.createHash('sha1').update(String(jobs));
for (const f of files) inputs.update(f.slug).update(fs.readFileSync(f.file));
const known = path.join(home, `base-${sha}-${inputs.digest('hex').slice(0, 12)}.json`);
if (!fs.existsSync(known))
  fs.writeFileSync(known, JSON.stringify([...(await picks('base', baseRoot))]));
const base = new Map(JSON.parse(fs.readFileSync(known, 'utf8'))),
  head = await picks('head', root);

// ---------- audit every distinct source once ----------
const sha1 = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
const code = crypto.createHash('sha1');
for (const dir of ['src', 'scripts/lib', 'scripts/diagram-audit.mjs']) {
  const at = path.join(root, dir),
    list = fs.statSync(at).isDirectory()
      ? fs.readdirSync(at, { recursive: true }).map(f => path.join(at, f))
      : [at];
  // `vary` itself does not draw what the audit measures.
  for (const f of list.sort())
    if (fs.statSync(f).isFile() && !/src\/cli\/(vary|variants|moves)\.ts$/.test(f))
      code.update(fs.readFileSync(f));
}
const cache = path.join(home, 'audits', code.digest('hex').slice(0, 12)),
  saved = key => path.join(cache, `${key}.json`);
fs.mkdirSync(cache, { recursive: true });
const sources = new Map();
for (const f of files)
  for (const s of [
    fs.readFileSync(f.file, 'utf8'),
    base.get(f.slug).source,
    head.get(f.slug).source,
  ])
    if (s) sources.set(sha1(s), s);
execFileSync(process.execPath, [path.join(root, 'scripts/draftably.mjs'), '--help'], {
  stdio: 'ignore',
});
const missing = [...sources].filter(([key]) => !fs.existsSync(saved(key)));
await Promise.all(
  share(missing, jobs).map(async (list, i) => {
    const at = path.join(out, 'audit', String(i));
    for (const [key, source] of list) {
      fs.mkdirSync(path.join(at, 'in', key), { recursive: true });
      fs.writeFileSync(path.join(at, 'in', key, 'v0.draft'), source);
    }
    await node([
      path.join(root, 'scripts/diagram-audit.mjs'),
      path.join(at, 'in'),
      path.join(at, 'out'),
      '--no-shots',
    ]);
    for (const [key] of list) {
      const found = JSON.parse(fs.readFileSync(path.join(at, 'out', key, 'metrics.json'), 'utf8')),
        r = (Array.isArray(found) ? found : Object.values(found.renders ?? found))[0];
      const counts = {};
      for (const issue of r.issues) counts[issue.kind] = (counts[issue.kind] ?? 0) + 1;
      fs.writeFileSync(saved(key), JSON.stringify({ defects: r.defectIndex, counts }));
    }
  }),
);
const audited = source => JSON.parse(fs.readFileSync(saved(sha1(source)), 'utf8'));

// ---------- report ----------
const rows = files.map(f => {
  const b = base.get(f.slug),
    h = head.get(f.slug),
    source = fs.readFileSync(f.file, 'utf8');
  if (b.error || h.error) return { slug: f.slug, error: b.error ?? h.error };
  const side = r => ({ ...r, file: undefined, ...audited(r.source), kept: r.source === source });
  return {
    slug: f.slug,
    file: { metrics: h.file, ...audited(source) },
    base: side(b),
    head: side(h),
    changed: b.source !== h.source,
  };
});
const good = rows.filter(r => !r.error),
  mean = f => good.reduce((n, r) => n + f(r), 0) / good.length,
  at = (list, p) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * p)];
const verdict = (now, was) =>
  now.defects - was.defects <= -0.5
    ? 'better'
    : now.defects - was.defects >= 0.5
      ? 'worse'
      : 'only moved';
const tally = (list, now, was) => {
  const n = { better: 0, worse: 0, 'only moved': 0 };
  for (const r of list) n[verdict(now(r), was(r))]++;
  return `${n.better} | ${n.worse} | ${n['only moved']}`;
};
const line = m => `${m.crossings} / ${m.bends} / ${m.length} / ${m.width}×${m.height}`;
const changed = good.filter(r => r.changed);
const report = [
  `# vary eval: ${part}, ${good.length} diagrams, against ${baseRef} (${sha})`,
  '',
  '| Pick | Recommends a change | Better | Worse | Only moved | Mean defect index | Mean line length | Time p50 / p90 / max |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  `| File as written | | | | | ${mean(r => r.file.defects).toFixed(2)} | ${mean(r => r.file.metrics.length).toFixed(0)} px | |`,
  ...['base', 'head'].map(side => {
    const list = good.filter(r => !r[side].kept),
      ms = good.map(r => r[side].ms);
    return `| ${side === 'base' ? 'Base' : 'New'} vary | ${list.length} | ${tally(
      list,
      r => r[side],
      r => r.file,
    )} | ${mean(r => r[side].defects).toFixed(2)} | ${mean(r => r[side].metrics.length).toFixed(0)} px | ${at(ms, 0.5)} / ${at(ms, 0.9)} / ${at(ms, 1)} ms |`;
  }),
  '',
  `The recommendation changed on ${changed.length} diagrams. New pick against base pick (better | worse | only moved): ${tally(
    changed,
    r => r.head,
    r => r.base,
  )}.`,
  '',
  'Each drawing is crossings / bends / line length / size, then its defect index.',
  '',
  '| Diagram | File | Base pick | New pick | New against file | New against base | Audit changes from the file |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...changed
    .sort((a, b) => a.head.defects - a.file.defects - (b.head.defects - b.file.defects))
    .map(r => {
      const kinds = [...new Set([...Object.keys(r.file.counts), ...Object.keys(r.head.counts)])]
        .map(k => [k, (r.head.counts[k] ?? 0) - (r.file.counts[k] ?? 0)])
        .filter(([, n]) => n)
        .map(([k, n]) => `${k} ${n > 0 ? '+' : ''}${n}`);
      const cell = s => `${s.kept ? 'kept' : `${s.title}: ${line(s.metrics)}`}; ${s.defects}`;
      return `| ${r.slug} | ${line(r.file.metrics)}; ${r.file.defects} | ${cell(r.base)} | ${cell(r.head)} | ${r.head.kept ? 'kept' : verdict(r.head, r.file)} | ${verdict(r.head, r.base)} | ${kinds.join(', ')} |`;
    }),
  ...rows.filter(r => r.error).map(r => `\nNot scored: ${r.slug}: ${r.error}`),
  '',
].join('\n');
fs.writeFileSync(path.join(out, 'report.md'), report);
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(rows, null, 1));
const targets = [];
for (const r of changed) {
  const dir = path.join(out, 'picks', r.slug);
  fs.mkdirSync(dir, { recursive: true });
  const file = files.find(f => f.slug === r.slug).file;
  for (const [name, source, defects] of [
    ['file', fs.readFileSync(file, 'utf8'), r.file.defects],
    ['base', r.base.source, r.base.defects],
    ['new', r.head.source, r.head.defects],
  ]) {
    fs.writeFileSync(path.join(dir, `${name}.draft`), source);
    targets.push(`${r.slug} ${name} (${defects})::${path.join(dir, `${name}.draft`)}`);
  }
}
if (sheet)
  for (let i = 0; i * 24 < targets.length; i++)
    await node([
      path.join(root, 'scripts/shoot.mjs'),
      ...['--sheet', path.join(out, `sheet-${i + 1}.png`), '--cols', '3'],
      ...targets.slice(i * 24, (i + 1) * 24),
    ]);
for (const dir of ['bundle', 'audit'])
  fs.rmSync(path.join(out, dir), { recursive: true, force: true });
console.log(report.split('\n').slice(0, 9).join('\n'));
console.log(`\n${path.relative(process.cwd(), path.join(out, 'report.md'))}`);
if (good.length < rows.length) process.exitCode = 1;
