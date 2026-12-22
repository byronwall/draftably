import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertResults,
  baselineCache,
  publishRun,
  runDir,
  selectedInputs,
  unknownSlugs,
} from '../scripts/lib/audit-cache.mjs';

test('a base that cannot read a newer drawing keeps its other results', async () => {
  const cache = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-cache-test-')), 'cache');
  const load = at => JSON.parse(fs.readFileSync(path.join(at, 'metrics.json'), 'utf8'));
  const write = error => async () => {
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, 'summary.md'), 'summary');
    fs.writeFileSync(
      path.join(cache, 'metrics.json'),
      JSON.stringify([
        { slug: 'a', defectIndex: 1 },
        { slug: 'b', error },
      ]),
    );
  };
  // The CLI's report, then the audit's own line about the failed command.
  await baselineCache(
    cache,
    write('error   Line 6: Unknown statement units.\nCommand failed'),
    load,
  );
  assert.equal(load(cache).length, 2);
  fs.rmSync(cache, { recursive: true });
  await assert.rejects(
    baselineCache(
      cache,
      write('error   Line 6: Unknown statement units.\nerror   a overlaps b'),
      load,
    ),
    /Baseline contains render errors/,
  );
});

test('failed base removes invalid cache; retry rerenders', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-cache-test-'));
  const cache = path.join(dir, 'cache');
  const load = at => JSON.parse(fs.readFileSync(path.join(at, 'metrics.json'), 'utf8'));
  const write = metrics => {
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, 'summary.md'), 'summary');
    fs.writeFileSync(path.join(cache, 'metrics.json'), JSON.stringify(metrics));
  };
  try {
    // A drawing that fails to render passes the result check, so the error names it and its cause.
    await assert.rejects(
      baselineCache(
        cache,
        async () => write([{ slug: 'sample', file: 'v0.draft', error: 'a overlaps b' }]),
        at => assertResults(load(at), ['sample/v0.draft']),
      ),
      /Baseline contains render errors[\s\S]*sample\/v0\.draft: a overlaps b/,
    );
    assert.equal(fs.existsSync(cache), false);
    let calls = 0;
    assert.equal(
      await baselineCache(
        cache,
        async () => {
          calls++;
          write([{ defectIndex: 1 }]);
        },
        load,
      ),
      false,
    );
    assert.equal(calls, 1);
    assert.equal(
      await baselineCache(
        cache,
        async () => {
          calls++;
        },
        load,
      ),
      true,
    );
    assert.equal(calls, 1);
    write([{ error: 'cached failure' }]);
    assert.equal(
      await baselineCache(
        cache,
        async () => {
          calls++;
          write([{ defectIndex: 1 }]);
        },
        load,
      ),
      false,
    );
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects missing, duplicated, and partial results on either side', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-input-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'input', 'sample'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'input/sample/v0.draft'), '');
    fs.writeFileSync(path.join(dir, 'input/sample/e1.draft'), '');
    const expected = selectedInputs(path.join(dir, 'input'));
    const complete = [
      { slug: 'sample', file: 'v0.draft' },
      { slug: 'sample', file: 'e1.draft' },
    ];
    assert.doesNotThrow(() => assertResults(complete, expected));
    assert.throws(() => assertResults(complete.slice(0, 1), expected), /selected inputs/);
    assert.throws(() => assertResults([complete[0], complete[0]], expected), /selected inputs/);
    const cache = path.join(dir, 'cache');
    fs.mkdirSync(cache);
    fs.writeFileSync(path.join(cache, 'summary.md'), 'old summary');
    let renders = 0;
    const load = () => assertResults(renders ? complete : complete.slice(0, 1), expected);
    assert.equal(
      await baselineCache(
        cache,
        async () => {
          renders++;
          fs.mkdirSync(cache);
          fs.writeFileSync(path.join(cache, 'summary.md'), 'new');
        },
        load,
      ),
      false,
    );
    assert.equal(renders, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('names --only slugs that match no drawing in any selected set (#768)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-only-test-'));
  try {
    for (const slug of ['corpus/alpha', 'heldout/beta'])
      fs.mkdirSync(path.join(dir, slug), { recursive: true });
    const dirs = [path.join(dir, 'corpus'), path.join(dir, 'heldout')];
    assert.deepEqual(unknownSlugs(dirs, ['alpha', 'beta']), []);
    assert.deepEqual(unknownSlugs(dirs, ['alpha', 'btea']), ['btea']);
    assert.deepEqual(unknownSlugs(dirs, undefined), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('each compare run writes its own folder and publishes it whole (#771)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-run-test-'));
  const out = path.join(dir, 'compare');
  try {
    const [first, second] = [runDir(out), runDir(out)];
    assert.notEqual(first, second);
    for (const [run, sha] of [
      [first, 'aaa'],
      [second, 'bbb'],
    ]) {
      fs.mkdirSync(path.join(run, 'base/corpus'), { recursive: true });
      fs.writeFileSync(path.join(run, 'base/corpus/metrics.json'), sha);
      fs.writeFileSync(path.join(run, 'compare.md'), sha);
    }
    fs.writeFileSync(path.join(second, 'review.html'), 'bbb');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'notes.md'), 'kept');
    publishRun(second, out);
    publishRun(first, out);
    // The last run to finish wins: its report and its base results, no report of the other.
    assert.equal(fs.readFileSync(path.join(out, 'compare.md'), 'utf8'), 'aaa');
    assert.equal(fs.readFileSync(path.join(out, 'base/corpus/metrics.json'), 'utf8'), 'aaa');
    assert.equal(fs.existsSync(path.join(out, 'review.html')), false);
    assert.equal(fs.existsSync(first), false);
    // A file the runs don't write stays.
    assert.equal(fs.readFileSync(path.join(out, 'notes.md'), 'utf8'), 'kept');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a second publish waits for the first, so one folder never holds both runs (#831)', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-publish-test-'));
  const out = path.join(dir, 'out');
  const names = ['base', 'compare.md', 'head'];
  const [a, b] = ['a', 'b'].map(id => {
    const run = runDir(out);
    for (const name of names) fs.writeFileSync(path.join(run, name), id);
    return run;
  });
  const lib = new URL('../scripts/lib/audit-cache.mjs', import.meta.url).href;
  const rename = fs.renameSync;
  let second;
  t.mock.method(fs, 'renameSync', (from, to) => {
    rename(from, to);
    // Right after the first run's first file lands, start the second run and give it time.
    if (second || from !== path.join(a, names[0])) return;
    const code = `import(${JSON.stringify(lib)}).then(m => m.publishRun(${JSON.stringify(b)}, ${JSON.stringify(out)}))`;
    second = spawn(process.execPath, ['-e', code]);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
  });
  try {
    publishRun(a, out);
    t.mock.restoreAll();
    const [exit] = await once(second, 'close');
    assert.equal(exit, 0);
    assert.deepEqual(
      names.map(name => fs.readFileSync(path.join(out, name), 'utf8')),
      ['b', 'b', 'b'],
    );
    assert.equal(fs.existsSync(`${out}.lock`), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a run with no renders removes the last run’s base/ and head/ (#832)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-publish-test-'));
  const out = path.join(dir, 'out');
  try {
    for (const side of ['base', 'head']) fs.mkdirSync(path.join(out, side), { recursive: true });
    fs.writeFileSync(path.join(out, 'mine.txt'), 'kept');
    const run = runDir(out);
    fs.writeFileSync(path.join(run, 'compare.md'), 'Incomplete');
    publishRun(run, out);
    assert.deepEqual(fs.readdirSync(out).sort(), ['compare.md', 'mine.txt']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
