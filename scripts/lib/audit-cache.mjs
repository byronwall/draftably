import fs from 'node:fs';
import path from 'node:path';

/** Report files a compare run writes; a published run that doesn't write one removes the stale copy. */
const REPORTS = ['compare.md', 'coverage.md', 'review.html', 'review.pdf'];
/** The folders of renders a compare run writes, one per side. */
export const SIDES = ['base', 'head'];

/**
 * True when a base render failed only because the base's `check` refused lines of the source. The
 * working tree draws the same source, so the base's language is older than the drawing: it has no
 * "before". Any other failure (a crash, a layout error) is a broken baseline.
 */
export const baseCannotRead = r => {
  const errors = (r.error ?? '').split('\n').filter(l => /^error\s/.test(l));
  return errors.length > 0 && errors.every(l => /^error\s+Line \d+[:,]/.test(l));
};

export async function baselineCache(dir, render, load) {
  const valid = () => {
    try {
      return (
        fs.existsSync(path.join(dir, 'summary.md')) &&
        !load(dir).some(r => r.error && !baseCannotRead(r))
      );
    } catch {
      return false;
    }
  };
  if (valid()) return true;
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    await render();
    if (!valid()) {
      let errors;
      try {
        errors = load(dir)
          .filter(r => r.error && !baseCannotRead(r))
          .map(r => `${r.slug ?? ''}/${r.file ?? ''}: ${r.error}`)
          .join('\n');
      } catch {
        errors = 'missing or invalid metrics';
      }
      throw new Error(`Baseline contains render errors: ${dir}\n${errors}`);
    }
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return false;
}

// Match the audit's selected slug and variant rules. A summary alone does not prove completion.
export function selectedInputs(dir, only) {
  return fs
    .readdirSync(dir)
    .filter(slug => fs.statSync(path.join(dir, slug)).isDirectory())
    .filter(slug => !only || only.includes(slug))
    .flatMap(slug =>
      fs
        .readdirSync(path.join(dir, slug))
        .filter(file => /^(v0|e\d+)\.draft$/.test(file))
        .map(file => `${slug}/${file}`),
    );
}

export function assertResults(results, expected) {
  const keys = results.map(r => `${r.slug}/${r.file}`);
  const actual = new Set(keys);
  if (
    actual.size !== keys.length ||
    actual.size !== expected.length ||
    expected.some(key => !actual.has(key))
  )
    throw new Error('Audit results do not match selected inputs');
  return results;
}

/** `--only` slugs that name no drawing folder in any of the given set folders (#768). */
export function unknownSlugs(dirs, only) {
  if (!only) return [];
  const known = new Set(
    dirs.flatMap(dir =>
      fs.readdirSync(dir).filter(slug => fs.statSync(path.join(dir, slug)).isDirectory()),
    ),
  );
  return only.filter(slug => !known.has(slug));
}

/**
 * A folder of its own for one compare run, beside the output folder, so two runs that share an
 * output folder never read each other's base results or reports (#771).
 */
export function runDir(outDir) {
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  return fs.mkdtempSync(`${outDir}.run-`);
}

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Run `body` while holding `<outDir>.lock`, so one publish into `outDir` finishes before the next
 * starts (#831). Synchronous, because a run publishes as it exits. A run killed while publishing
 * leaves the lock, so a wait of `patience` ends in an error that names it.
 */
function locked(outDir, body, patience = 60_000) {
  const lock = `${outDir}.lock`;
  const until = Date.now() + patience;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() > until)
        throw new Error(`Another run holds ${lock}. If none is running, delete that folder.`, {
          cause: error,
        });
      sleep(20);
    }
  }
  try {
    body();
  } finally {
    fs.rmdirSync(lock);
  }
}

/**
 * Move a finished run's files into the output folder, each replacing the one of the same name,
 * and drop reports the run did not write. Other files in the output folder stay.
 */
export function publishRun(run, outDir) {
  locked(outDir, () => publish(run, outDir));
}

function publish(run, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const written = fs.readdirSync(run);
  // The renders go with the reports: a failed run has none, and the last run's must not stand in.
  for (const name of [...written, ...[...REPORTS, ...SIDES].filter(r => !written.includes(r))]) {
    const at = path.join(outDir, name),
      old = `${run}.old-${name}`;
    if (fs.existsSync(at)) {
      fs.renameSync(at, old);
      fs.rmSync(old, { recursive: true, force: true });
    }
    if (written.includes(name)) fs.renameSync(path.join(run, name), at);
  }
  fs.rmSync(run, { recursive: true, force: true });
}
