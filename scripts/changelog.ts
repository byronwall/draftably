/** Preview a nominated PR, or add merged nominations to the Version Packages checkout. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const page = 'site/docs/pages/changelog.md';
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const read = (file: string) => fs.readFileSync(file, 'utf8');
const url = 'https://github.com/byronwall/draftably/pull/';

interface Nomination {
  number: number;
  title: string;
  mergedAt: string;
  body: string;
  mergeCommit: { oid: string };
}

function nominations(): Nomination[] {
  const query = `query($endCursor: String) {
    repository(owner:"byronwall", name:"draftably") {
      pullRequests(labels:["changelog"], states:[MERGED], first:100, after:$endCursor) {
        nodes { number title body mergedAt mergeCommit { oid } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }`;
  const output = execFileSync(
    'gh',
    ['api', 'graphql', '--paginate', '--slurp', '-f', `query=${query}`],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(output).flatMap(
    (p: { data: { repository: { pullRequests: { nodes: Nomination[] } } } }) =>
      p.data.repository.pullRequests.nodes,
  );
}

// A nomination can arrive after a release. Insert it under its own UTC day.
export function insertEntry(md: string, date: string, entry: string) {
  const day = new Date(date).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
  const heading = `## ${day}\n\n`;
  const group = md.indexOf(heading);
  if (group !== -1) {
    const at = group + heading.length;
    return md.slice(0, at) + entry + '\n\n' + md.slice(at);
  }
  const at =
    [...md.matchAll(/^## (.+)$/gm)].find(m => Date.parse(m[1]) < Date.parse(day))?.index ??
    md.length;
  return md.slice(0, at).trimEnd() + '\n\n' + heading + entry + '\n\n' + md.slice(at);
}

// PR titles are editable on GitHub. Keep them plain text in the site's Markdown.
const plain = (text: string) =>
  text
    .replace(/[^\p{L}\p{N} .,!?():/–—'’+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function snapshot(dir: string, revision: string) {
  fs.mkdirSync(dir);
  const archive = dir + '.tar';
  git(
    'archive',
    '-o',
    archive,
    revision,
    'package.json',
    'packages',
    'scripts',
    'src',
    'docs',
    'examples',
    'vite.config.ts',
    '.changeset',
  );
  execFileSync('tar', ['-xf', archive, '-C', dir]);
  fs.symlinkSync(path.resolve('node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

function render(cwd: string, file: string) {
  const out = path.join(cwd, 'drawing.png');
  execFileSync(
    process.execPath,
    ['scripts/draftably.mjs', 'inspect', file, '--png', out, '--no-source', '--max-width', '1400'],
    {
      cwd,
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 60_000,
      env: { ...process.env, GH_TOKEN: undefined, GITHUB_TOKEN: undefined },
    },
  );
  return fs.readFileSync(out);
}

// Only use consecutive, explicitly labeled GitHub PNGs. Never fetch arbitrary PR links.
export async function attachments(body: string) {
  const images = [...body.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
  const first = images.findIndex(
    (m, i) => /^before\b/i.test(m[1]) && /^after\b/i.test(images[i + 1]?.[1] ?? ''),
  );
  if (first < 0) return;
  const pair = images.slice(first, first + 2);
  if (
    !pair.every(m => /^https:\/\/github\.com\/user-attachments\/assets\/[a-f\d-]{36}$/i.test(m[2]))
  )
    return;
  const [left, right] = await Promise.all(
    pair.map(async m => {
      const res = await fetch(m[2], { signal: AbortSignal.timeout(15000) });
      if (!res.ok || res.headers.get('content-type') !== 'image/png') return;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return bytes;
    }),
  );
  if (!left || !right || left.equals(right)) return;
  const caption = (label: string) => plain(label.replace(/^(before|after)\b[: -]*/i, ''));
  return {
    left,
    right,
    before: caption(pair[0][1]) || 'Original drawing',
    after: caption(pair[1][1]) || 'Updated drawing',
    file: 'PR images',
  };
}

async function drawPair(
  baseRef: string,
  sha: string,
  changed: string[],
  body: string,
  dir: string,
) {
  const focused = changed.find(f => /^docs\/changelog\/[^/]+\/after\.draft$/.test(f));
  if (!focused) {
    const pair = await attachments(body).catch(() => undefined);
    if (pair) return pair;
  }
  const base = snapshot(path.join(dir, 'old'), baseRef);
  const head = snapshot(path.join(dir, 'new'), sha);
  const examples = fs
    .readdirSync(path.join(head, 'examples'))
    .filter(f => f.endsWith('.draft'))
    .map(f => 'examples/' + f);
  // Prefer examples edited by this PR, then try unchanged examples with both engines.
  const candidates = focused
    ? [focused]
    : [...new Set([...changed.filter(f => examples.includes(f)), ...examples])];
  for (const file of candidates) {
    const after = path.join(head, file);
    const previous = path.join(head, path.dirname(file), 'before.draft');
    const before = focused ? (fs.existsSync(previous) ? previous : after) : path.join(base, file);
    if (!fs.existsSync(before)) continue;
    const left = render(base, before);
    const right = render(head, after);
    if (left.equals(right)) continue;
    const name = path.basename(focused ? path.dirname(file) : file, '.draft').replaceAll('-', ' ');
    const caption = (input: string, side: string) =>
      (focused && before !== after && plain(/^# (.+)/.exec(read(input))?.[1] ?? '')) ||
      `${name} ${side} the change`;
    return { left, right, before: caption(before, 'before'), after: caption(after, 'after'), file };
  }
}

async function generate(pr: Nomination, base: string, out: string) {
  const sha = pr.mergeCommit.oid;
  const changed = git('diff', '--name-only', '--diff-filter=AM', base, sha).split('\n');
  const note = changed.find(f => /^\.changeset\/.+\.md$/.test(f));
  const summary = note
    ? git('show', `${sha}:${note}`)
        .split(/^---\s*$/m)
        .slice(2)
        .join('')
        .trim()
        .split(/\n\s*\n/)[0]
    : '';
  const title = plain(pr.title) || `Update ${pr.number}`;
  const text = `### ${title}\n\n${summary ? summary + ' ' : ''}[#${pr.number}](${url}${pr.number})`;
  fs.mkdirSync('tmp', { recursive: true });
  const dir = fs.mkdtempSync(path.resolve('tmp/changelog-'));
  try {
    const pair = await drawPair(base, sha, changed, pr.body, dir);
    if (!pair) {
      console.warn(
        `::warning::No distinct pair for #${pr.number}. Add a focused example for images.`,
      );
      return text;
    }
    console.log(`#${pr.number} · ${pair.file}`);
    fs.mkdirSync(out, { recursive: true });
    const image = (side: string, bytes: Buffer, caption: string) => {
      const file = `pr-${pr.number}-${side.toLowerCase()}.png`;
      fs.writeFileSync(path.join(out, file), bytes);
      return `- **${side}** ${caption}\n  ![${caption}](/changelog/${file})`;
    };
    return [
      text,
      '',
      image('Before', pair.left, pair.before),
      image('After', pair.right, pair.after),
    ].join('\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function version(prs: Nomination[]) {
  const history = new Set(git('rev-list', '--first-parent', 'HEAD').split('\n'));
  let md = read(page);
  const original = md;
  for (const pr of prs.sort(
    (a, b) => a.mergedAt.localeCompare(b.mergedAt) || a.number - b.number,
  )) {
    const sha = pr.mergeCommit?.oid;
    if (!history.has(sha) || md.includes(`](${url}${pr.number})`)) continue;
    try {
      const entry = await generate(pr, sha + '^', 'site/public/changelog');
      md = insertEntry(md, pr.mergedAt, entry);
    } catch (error) {
      // A failed historical render can be retried on the next version PR.
      console.warn(`::warning::Skipped changelog #${pr.number}: ${String(error).split('\n')[0]}`);
    }
  }
  if (md !== original)
    fs.writeFileSync(
      page,
      await prettier.format(md, { ...(await prettier.resolveConfig(page)), filepath: page }),
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , mode, base, head, number] = process.argv;
  if (mode === 'version') {
    // A GitHub lookup failure should not prevent a package release. The next run retries.
    let selected: Nomination[] = [];
    try {
      selected = nominations();
    } catch {
      console.warn(
        '::warning::Could not read changelog nominations. Check GitHub access and rerun Release.',
      );
    }
    if (selected.length) await version(selected);
  } else if (mode === 'preview' && base && head && /^\d+$/.test(number)) {
    const sha = git('rev-parse', '--verify', head + '^{commit}');
    // A lower stack layer may have landed as a squash. Compare what would merge now.
    const baseSha = git('rev-parse', '--verify', base + '^{commit}');
    const merged = git('merge-tree', '--write-tree', baseSha, sha);
    const pr = process.env.GITHUB_EVENT_PATH
      ? JSON.parse(read(process.env.GITHUB_EVENT_PATH)).pull_request
      : JSON.parse(
          execFileSync('gh', ['pr', 'view', number, '--json', 'title,body'], { encoding: 'utf8' }),
        );
    const dest = 'tmp/changelog-preview';
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    const entry = await generate(
      {
        number: Number(number),
        title: pr.title,
        body: pr.body ?? '',
        mergedAt: '',
        mergeCommit: { oid: merged },
      },
      baseSha,
      dest,
    );
    fs.writeFileSync(path.join(dest, 'entry.md'), entry.replaceAll('](/changelog/', '](') + '\n');
    console.log(entry);
  } else throw Error('Use changelog.ts preview BASE HEAD PR_NUMBER or changelog.ts version');
}
