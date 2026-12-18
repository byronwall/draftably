import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { attachments, insertEntry } from '../scripts/changelog';

it('groups late nominations by UTC day and keeps the newest day first', () => {
  let md = '# Changelog\n\nIntro.\n';
  md = insertEntry(md, '2026-12-14T10:00:00Z', '### Monday');
  md = insertEntry(md, '2026-12-11T23:15:00-05:00', '### Saturday');
  md = insertEntry(md, '2026-12-13T00:00:00Z', '### Sunday');
  md = insertEntry(md, '2026-12-14T15:00:00Z', '### Later');
  expect(md.match(/^## .+$/gm)).toEqual([
    '## December 14, 2026',
    '## December 13, 2026',
    '## December 12, 2026',
  ]);
  expect(md.indexOf('### Later')).toBeLessThan(md.indexOf('### Monday'));
});

it('only uses a labeled pair of different GitHub PNGs', async () => {
  const prefix = 'https://github.com/user-attachments/assets/';
  const before = '![Before: Two columns](' + prefix + '29335c1a-d1f4-477d-80ba-73e2fb584deb)';
  const after = '![After: One diagram](' + prefix + '2c10a08f-a24e-4d40-a5ee-eaeff22c186c)';
  const fetchImage = vi.fn(() =>
    Promise.resolve(
      new Response(Buffer.from('89504e470d0a1a0a00', 'hex'), {
        headers: { 'content-type': 'image/png' },
      }),
    ),
  );
  vi.stubGlobal('fetch', fetchImage);
  try {
    expect(await attachments(before + ' ![After](https://example.com/other.png)')).toBeUndefined();
    expect(fetchImage).not.toHaveBeenCalled();
    expect(await attachments(before + ' | ' + after)).toBeUndefined();
    fetchImage.mockResolvedValueOnce(
      new Response(Buffer.from('89504e470d0a1a0a01', 'hex'), {
        headers: { 'content-type': 'image/png' },
      }),
    );
    expect(await attachments(before + ' | ' + after)).toMatchObject({
      before: 'Two columns',
      after: 'One diagram',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('previews the same example as version after the lower PR is squashed', () => {
  fs.mkdirSync('tmp', { recursive: true });
  const cwd = fs.mkdtempSync(path.resolve('tmp/stack-'));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    PATH: cwd + path.delimiter + process.env.PATH,
    GITHUB_EVENT_PATH: path.join(cwd, 'event.json'),
  };
  const run = (cmd: string, ...args: string[]) =>
    execFileSync(cmd, args, { cwd, env, encoding: 'utf8' }).trim();
  const git = (...args: string[]) => run('git', ...args);
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  };
  const commit = (msg: string, parent?: string) => {
    git('add', '.');
    return git('commit-tree', git('write-tree'), '-m', msg, ...(parent ? ['-p', parent] : []));
  };
  try {
    git('init', '-q');
    git('config', 'user.name', 'Byron Wall');
    git('config', 'user.email', 'byron@byroni.us');
    for (const role of ['AUTHOR', 'COMMITTER'])
      expect(git('var', `GIT_${role}_IDENT`)).toContain('Byron Wall <byron@byroni.us>');
    for (const file of [
      'packages/file',
      'docs/file',
      'src/file',
      'examples/file',
      'vite.config.ts',
      '.changeset/file',
    ])
      write(file, '');
    write('package.json', '{}');
    write('site/docs/pages/changelog.md', '# Changelog\n');
    // Copy the selected source so this test exercises Git history without building an engine.
    write(
      'scripts/draftably.mjs',
      `import fs from 'node:fs';fs.copyFileSync(process.argv[3],process.argv[5]);`,
    );
    const start = commit('Base');
    for (const side of ['before', 'after'])
      write(`docs/changelog/a-queue/${side}.draft`, `# Queue ${side}`);
    const lower = commit('Queue', start);
    const base = commit('Squashed queue', start);
    for (const side of ['before', 'after'])
      write(`docs/changelog/z-payment/${side}.draft`, `# Payment ${side}`);
    const head = commit('Payment', lower);
    const merged = commit('Squashed payment', base);
    git('update-ref', 'HEAD', merged);
    const pr = {
      title: 'Payments',
      body: '',
      number: 1205,
      mergedAt: '2026-12-17T13:00:00Z',
      mergeCommit: { oid: merged },
    };
    write('event.json', JSON.stringify({ pull_request: pr }));
    const response = [{ data: { repository: { pullRequests: { nodes: [pr] } } } }];
    write('gh', `#!/bin/sh\necho '${JSON.stringify(response)}'\n`);
    fs.chmodSync(path.join(cwd, 'gh'), 0o755);
    const cli = path.resolve('scripts/changelog.ts');
    run(process.execPath, cli, 'preview', base, head, '1205');
    run(process.execPath, cli, 'version');
    for (const file of ['tmp/changelog-preview/entry.md', 'site/docs/pages/changelog.md']) {
      const entry = fs.readFileSync(path.join(cwd, file), 'utf8');
      expect(entry).toContain('**Before** Payment before');
      expect(entry).toContain('**After** Payment after');
    }
    // A fetch during the PR lookup must not switch the base of an in-flight preview.
    git('update-ref', 'refs/remotes/origin/main', base);
    write(
      'gh',
      `#!/bin/sh\ngit update-ref refs/remotes/origin/main ${start}\necho '${JSON.stringify(pr)}'\n`,
    );
    const local = { ...env, GITHUB_EVENT_PATH: '' };
    execFileSync(process.execPath, [cli, 'preview', 'origin/main', head, '1205'], {
      cwd,
      env: local,
    });
    expect(git('rev-parse', 'origin/main')).toBe(start);
    expect(fs.readFileSync(path.join(cwd, 'tmp/changelog-preview/entry.md'), 'utf8')).toContain(
      '**Before** Payment before',
    );
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}, 30000);
