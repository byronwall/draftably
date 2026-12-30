import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { startService } from './lib/local-service.ts';

const password = randomBytes(32).toString('hex');
const email = 'chatgpt-review@example.invalid';
const digest = createHash('sha256').update(password).digest('hex');
for (const config of [
  {},
  { REVIEW_TOKEN_HASH: digest },
  ...['inline', 'attachment'].map(mode => ({ REVIEW_TOKEN_HASH: digest, CHATGPT_VIEWER: mode })),
] as Record<string, string>[]) {
  const state = '.wrangler/reviewer-' + process.pid;
  try {
    const service = await startService(state, config);
    try {
      const base = service.base;
      const path = base + '/auth/reviewer';
      const response = await fetch(path);
      const login = (user: string, secret: string, origin = base) =>
        fetch(path, {
          method: 'POST',
          redirect: 'manual',
          headers: { origin },
          body: new URLSearchParams({ email: user, password: secret }),
        });
      if (!config.REVIEW_TOKEN_HASH) {
        assert.equal(response.status, 404);
        assert.equal((await login(email, password)).status, 404);
        continue;
      }
      assert.equal(response.status, 200);
      if (!config.CHATGPT_VIEWER && process.argv.includes('--screenshot'))
        execFileSync('pnpm', ['shoot', path, 'tmp/chatgpt-review.png', '--size', '860x610']);
      assert.match(await response.text(), /Sign in for review/);
      assert.equal((await login(email, password, 'https://example.com')).status, 403);
      assert.equal((await login('admin@example.com', password)).status, 403);
      assert.equal((await login(email, 'a'.repeat(64))).status, 403);
      const accepted = await login(email, password);
      assert.equal(accepted.status, 303);
      assert.equal(accepted.headers.get('location'), '/account');
      const cookie = accepted.headers.get('set-cookie')!.split(';')[0];
      const resource = base + '/mcp';
      const asm = await (await fetch(base + '/.well-known/oauth-authorization-server')).json();
      const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
      const reg = await fetch(asm.registration_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'ChatGPT',
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
        }),
      });
      assert.equal(reg.status, 201);
      const clientId = (await reg.json()).client_id as string;

      const verifier = randomBytes(32).toString('base64url');
      const authorizeUrl = `${asm.authorization_endpoint}?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        state: 'proof-state',
        scope: 'draw',
        resource,
      })}`;

      const consent = await (await fetch(authorizeUrl, { headers: { cookie } })).text();
      assert.match(
        consent,
        /Anyone with the URL can read the entire source, including other pages/,
      );
      assert.match(consent, /chatgpt-review@example.invalid/);
      if (!config.CHATGPT_VIEWER && process.argv.includes('--screenshot')) {
        const file = 'tmp/chatgpt-consent.html';
        try {
          writeFileSync(file, consent);
          execFileSync('pnpm', ['shoot', file, 'tmp/chatgpt-consent.png', '--size', '860x730']);
        } finally {
          rmSync(file, { force: true });
        }
      }
      const account = await fetch(base + '/account', { headers: { cookie } });
      assert.match(await account.text(), /chatgpt-review@example.invalid/);
      assert.equal((await fetch(base + '/account/reports', { headers: { cookie } })).status, 403);
      assert(!service.out.log.includes(password));
      await fetch(base + '/logout', {
        method: 'POST',
        headers: { cookie, origin: base },
        redirect: 'manual',
      });
      assert.equal(
        (await fetch(base + '/account', { headers: { cookie }, redirect: 'manual' })).status,
        303,
      );
      console.log(
        'Review login requires configuration, the fixed account, correct secret and same origin. Account session has no report access. Sign-out invalidates it.',
      );
    } finally {
      service.stop();
    }
  } finally {
    rmSync('packages/service/' + state, { recursive: true, force: true });
  }
}
