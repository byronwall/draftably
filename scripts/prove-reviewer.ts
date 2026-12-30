import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { startService } from './lib/local-service.ts';

const password = randomBytes(32).toString('hex');
const email = 'chatgpt-review@example.invalid';
const digest = createHash('sha256').update(password).digest('hex');
for (const config of [{}, { REVIEW_TOKEN_HASH: digest }]) {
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
      if (process.argv.includes('--screenshot'))
        execFileSync('pnpm', ['shoot', path, 'tmp/chatgpt-review.png', '--size', '860x610']);
      assert.match(await response.text(), /Sign in for review/);
      assert.equal((await login(email, password, 'https://example.com')).status, 403);
      assert.equal((await login('admin@example.com', password)).status, 403);
      assert.equal((await login(email, 'a'.repeat(64))).status, 403);
      const accepted = await login(email, password);
      assert.equal(accepted.status, 303);
      assert.equal(accepted.headers.get('location'), '/account');
      const cookie = accepted.headers.get('set-cookie')!.split(';')[0];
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
