import { test, expect } from 'vitest';
import worker from '../site/worker';
test('Only the configured challenge answers at the exact path and OAuth discovery still reaches the API', async () => {
  const env = {
    API: { fetch: async () => new Response('api') },
    ASSETS: { fetch: async () => new Response('site') },
  };
  const url = 'https://draftably.dev/.well-known/openai-apps-challenge';
  const challenge = new Request(url);
  expect((await worker.fetch(challenge, env)).status).toBe(404);
  const configured = { ...env, OPENAI_APPS_CHALLENGE: 'test-token' };
  const response = await worker.fetch(challenge, configured);
  expect(await response.text()).toBe('test-token');
  expect(response.headers.get('content-type')).toContain('text/plain');
  const discovery = new Request('https://draftably.dev/.well-known/oauth-protected-resource/mcp');
  expect(await (await worker.fetch(discovery, configured)).text()).toBe('api');
});
