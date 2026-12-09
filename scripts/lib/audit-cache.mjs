import fs from 'node:fs';
import path from 'node:path';

/** Report files a compare run writes; a run that doesn't write one removes the stale copy. */
const REPORTS = ['compare.md', 'coverage.md', 'review.html', 'review.pdf'];

export function clearReports(outDir) {
  for (const name of REPORTS) fs.rmSync(path.join(outDir, name), { force: true });
}

export async function baselineCache(dir, render, load) {
  const valid = () => {
    try {
      return fs.existsSync(path.join(dir, 'summary.md')) && !load(dir).some(r => r.error);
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
          .filter(r => r.error)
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

/**
 * Move a finished run's files into the output folder, each replacing the one of the same name,
 * and drop reports the run did not write. Other files in the output folder stay.
 */
export function publishRun(run, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const written = fs.readdirSync(run);
  for (const name of [...written, ...REPORTS.filter(r => !written.includes(r))]) {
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
