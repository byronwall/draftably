import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  utimesSync,
  chmodSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const stage = mkdtempSync(tmpdir() + '/draftably-plugin-');
try {
  const files = ['.codex-plugin/plugin.json', '.mcp.json', 'assets/icon.png'];
  const sources = [
    'integrations/chatgpt/plugin.json',
    'integrations/chatgpt/mcp.json',
    'site/public/apple-touch-icon.png',
  ];
  mkdirSync(stage + '/assets');
  mkdirSync(stage + '/.codex-plugin');
  const plugin = JSON.parse(readFileSync(sources[0], 'utf8'));
  const mcp = JSON.parse(readFileSync(sources[1], 'utf8'));
  assert.equal(plugin.mcpServers, './.mcp.json');
  assert(plugin.interface.shortDescription.length <= 30, 'Subtitle exceeds 30 characters');
  assert.equal(plugin.interface.composerIcon, './assets/icon.png');
  assert.equal(plugin.interface.logo, plugin.interface.composerIcon);
  const cases = plugin.extensions['com.openai'].review.test_cases;
  assert.equal(cases.positive.length, 5);
  assert.equal(cases.negative.length, 3);
  assert.deepEqual(Object.keys(mcp.mcpServers), ['draftably']);
  const server = mcp.mcpServers.draftably;
  assert.equal(server.url, 'https://draftably.dev/mcp');
  assert.deepEqual(server.extensions['com.openai'].auth, {
    type: 'oauth',
    authorizationUrl: 'https://draftably.dev/authorize',
    tokenUrl: 'https://draftably.dev/oauth/token',
    client: { mode: 'cimd' },
    baseScopes: ['draw'],
  });
  assert(!('headers' in server));
  for (const [i, file] of files.entries()) {
    const target = stage + '/' + file;
    copyFileSync(sources[i], target);
    // ZIP records the local timestamp and permissions, even with -X.
    chmodSync(target, 0o644);
    utimesSync(target, 946684800, 946684800);
  }
  const bytes = execFileSync('zip', ['-X', '-q', '-', ...files], {
    cwd: stage,
    env: { ...process.env, TZ: 'UTC' },
  });
  mkdirSync('tmp', { recursive: true });
  const archive = resolve('tmp/draftably-plugin.zip');
  writeFileSync(archive, bytes);
  assert.deepEqual(
    execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n'),
    files,
  );
  console.log(
    archive,
    'contains only the two manifests and icon. Review requires a walkthrough and dashboard credentials.',
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
