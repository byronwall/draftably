import assert from 'node:assert/strict';
import { readFileSync, rmSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { KEYS, startService } from './lib/local-service.ts';

import { createHash } from 'node:crypto';
import { decodeSource } from '../src/lib/source-hash.ts';
const padding = Array.from(
  { length: 300 },
  (_, n) => '# ' + createHash('sha256').update(String(n)).digest('hex'),
).join('\n');
const checkout = readFileSync('examples/checkout.draft', 'utf8');
let reference = '';
const browser = await chromium.launch({ args: ['--use-mock-keychain', '--password-store=basic'] });
mkdirSync('tmp', { recursive: true });
try {
  for (const mode of ['default', 'attachment', 'inline']) {
    const state = '.wrangler/chatgpt-' + process.pid + '-' + mode;
    const svc = await startService(state, mode === 'default' ? {} : { CHATGPT_VIEWER: mode }).catch(
      error => {
        rmSync('packages/service/' + state, { recursive: true, force: true });
        throw error;
      },
    );
    try {
      let id = 0;
      async function rpc(method: string, params: object = {}) {
        const response = await fetch(svc.base + '/mcp', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + KEYS.poor,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        });
        assert.equal(response.status, 200);
        const reply = await response.json();
        assert(!reply.error, JSON.stringify(reply.error));
        return reply.result;
      }
      const { tools } = await rpc('tools/list');
      assert.equal(tools.length, 6);
      for (const { name, annotations } of tools) {
        const write = ['render_diagram', 'share_diagram'].includes(name);
        assert.equal(annotations.readOnlyHint, !write, name);
        assert.equal(annotations.destructiveHint, write, name);
        assert.equal(
          annotations.openWorldHint,
          ['image_url', 'share_diagram'].includes(name) ||
            (name === 'render_diagram' && mode === 'default'),
          name,
        );
      }
      const uri = tools.find((t: { name: string }) => t.name === 'render_diagram')._meta?.ui
        ?.resourceUri;
      assert.equal(
        tools.filter((t: { _meta?: unknown }) => t._meta).length,
        mode === 'inline' ? 1 : 0,
      );
      const draw = (code: string, scale = 2) =>
        rpc('tools/call', { name: 'render_diagram', arguments: { code, scale } });
      const result = await draw(checkout);
      assert.equal(result.content[0].type, 'image');
      assert.equal(result.content[1].text.includes('URL:'), mode === 'default');
      const link = await rpc('tools/call', {
        name: 'image_url',
        arguments: { code: checkout, format: 'png', scale: 2 },
      });
      const imageTool = tools.find((t: { name: string }) => t.name === 'image_url');
      assert.equal(
        imageTool.description.includes('For a private preview use render_diagram'),
        !result.content[1].text.includes('URL:'),
      );
      const url = link.content[0].text;
      assert.equal(new URL(url).origin, svc.base);
      assert.equal(result.content[1].text.includes(url), mode === 'default');
      for (const tool of tools) {
        if (tool.name === 'image_url' || tool.name === 'render_diagram') {
          assert.equal(
            /public.*(whole|entire) source/.test(tool.description),
            tool.annotations.openWorldHint,
          );
        }
      }
      if (mode === 'default') reference = result.content[0].data;
      else assert(reference === result.content[0].data, 'image changed across delivery modes');
      const long = await draw(checkout + '\n' + padding);
      assert.equal(long.content[0].type, 'image');
      if (mode === 'default') assert.match(long.content[1].text, /No URL/);
      console.log(mode, result.content[0].data.length, 'base64 characters');
      if (mode !== 'inline') {
        assert.equal(uri, undefined);
        continue;
      }
      const {
        contents: [resource],
      } = await rpc('resources/read', { uri });
      assert.equal(resource.mimeType, 'text/html;profile=mcp-app');
      const page = await browser.newPage({
        viewport: { width: 760, height: 540 },
        deviceScaleFactor: 2,
      });
      // Match the secure context that the host gives the sandbox.
      await page.route('https://host.invalid/', route =>
        route.fulfill({ body: '<!doctype html>', contentType: 'text/html' }),
      );
      await page.goto('https://host.invalid/');
      const external: string[] = [];
      await page.route(/^https?:/, route => {
        external.push(route.request().url());
        return route.abort();
      });
      const errors: string[] = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.setContent(
        // The srcdoc frame inherits the host's image policy.
        '<meta http-equiv="Content-Security-Policy" content="img-src data:"><style>body{margin:0}iframe{width:100%;height:540px;border:0}</style><iframe sandbox="allow-scripts"></iframe>',
      );
      await page.evaluate(html => {
        const frame = document.querySelector('iframe')!;
        window.addEventListener('message', event => {
          if (event.source !== frame.contentWindow) return;
          const msg = event.data;
          if (msg.method === 'ui/initialize') {
            frame.contentWindow!.postMessage(
              {
                jsonrpc: '2.0',
                id: msg.id,
                result: {
                  protocolVersion: msg.params.protocolVersion,
                  hostInfo: { name: 'proof', version: '1' },
                  hostCapabilities: { downloadFile: {}, openLinks: {} },
                  hostContext: {
                    theme: 'light',
                    displayMode: 'inline',
                    availableDisplayModes: ['inline', 'fullscreen'],
                  },
                },
              },
              '*',
            );
          }
          if (
            msg.method === 'ui/download-file' ||
            msg.method === 'ui/open-link' ||
            msg.method === 'ui/request-display-mode'
          ) {
            frame.dataset.lastAction = JSON.stringify(msg.params);
            frame.contentWindow!.postMessage(
              {
                jsonrpc: '2.0',
                id: msg.id,
                result: msg.method === 'ui/request-display-mode' ? { mode: msg.params.mode } : {},
              },
              '*',
            );
          }
          if (msg.method === 'ui/notifications/initialized') frame.dataset.ready = 'yes';
        });
        frame.srcdoc = html;
      }, resource.text);
      await page.waitForSelector('iframe[data-ready=yes]', { timeout: 5000 });
      const send = (params: object) =>
        page.evaluate(
          params =>
            document
              .querySelector('iframe')!
              .contentWindow!.postMessage(
                { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params },
                '*',
              ),
          params,
        );
      const card = page.frameLocator('iframe');
      const img = card.locator('img');
      async function show(reply: typeof result) {
        await send(reply);
        await img.waitFor({ timeout: 5000 });
        const observed = await img.evaluate(async (image: HTMLImageElement) => {
          await image.decode();
          const blob = await (await fetch(image.src)).blob();
          return new Promise<string>(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1]);
            reader.readAsDataURL(blob);
          });
        });
        assert(observed === reply.content[0].data, 'displayed PNG differs from response');
        console.log('Decoded matching PNG', observed.length);
      }
      const warning = 'Partial drawing: some connections are straight.';
      const svg = '<svg><title>Incomplete</title></svg>';
      await send({ content: [{ type: 'text', text: svg }], _meta: { warning } });
      assert.equal(await card.getByLabel('SVG source').inputValue(), svg);
      assert.equal(await card.getByRole('alert').textContent(), warning);
      await show(result);
      assert.equal(await card.getByRole('alert').count(), 0);
      await img.screenshot({ path: 'tmp/chatgpt-inline.png' });
      await card.getByText('Source', { exact: true }).waitFor({ timeout: 4000 });
      const root = card.locator('main');
      await root.screenshot({ path: 'tmp/chatgpt-controls.png' });
      await page.setViewportSize({ width: 360, height: 540 });
      await root.screenshot({ path: 'tmp/chatgpt-phone.png' });
      const view = card.getByRole('region');
      await view.press('+');
      assert(await view.evaluate(el => el.scrollWidth > el.clientWidth));
      await view.press('0');
      assert(await view.evaluate(el => el.scrollWidth === el.clientWidth));
      await card.getByText('Save PNG').click();
      const action = async () => {
        await page.waitForSelector('iframe[data-last-action]', { timeout: 5000 });
        return JSON.parse((await page.locator('iframe').getAttribute('data-last-action'))!);
      };
      assert((await action()).contents[0].resource.blob === result.content[0].data);
      await card.getByText('Edit a copy').click();
      await card.getByText('Cancel').click();
      assert(!(await action()).url);
      await card.getByText('Edit a copy').click();
      await root.screenshot({ path: 'tmp/chatgpt-handoff.png' });
      await page.locator('iframe').evaluate(el => el.removeAttribute('data-last-action'));
      await card.getByText('Open editor').click();
      const opened = new URL((await action()).url);
      assert.equal(opened.origin + opened.pathname + opened.search, 'https://draftably.dev/app/');
      await card.getByText('Source', { exact: true }).click();
      const draft = await card.getByLabel('Draftably source').inputValue();
      assert(draft.includes('Checkout architecture'));
      assert.equal(await decodeSource(opened.hash), draft);
      await card.getByText('Edit a copy').click();
      await page.locator('iframe').evaluate(el => el.removeAttribute('data-last-action'));
      await card.getByText('Open editor').click();
      assert.notEqual((await action()).url, opened.href);
      await card.getByText('Expand', { exact: true }).click();
      await card.getByText('Exit fullscreen').click();
      await page.setViewportSize({ width: 760, height: 540 });
      await send({ content: [] });
      await card.getByText('No PNG preview.', { exact: false }).waitFor({ timeout: 3000 });
      assert.equal(await img.count(), 0);
      await send({ content: [{ type: 'image', mimeType: 'image/png', data: 'YWJj' }] });
      await card.getByText('Unable to read the PNG.', { exact: false }).waitFor({ timeout: 3000 });
      await show(long);
      await card.getByText(/Too long for an editor link/).waitFor({ timeout: 5000 });
      assert.equal(await card.getByText('Edit a copy').count(), 0);
      await send({ content: [] });
      await img.waitFor({ state: 'detached' });
      const large = await draw(checkout, 3);
      assert(!large.isError, large.content[0].text);
      await show(large);
      const tooLarge = await draw(checkout, 4);
      assert.equal(tooLarge.isError, true);
      assert.match(tooLarge.content[0].text, /pixel limit/);
      await send(tooLarge);
      await img.waitFor({ state: 'detached' });
      const repeat = await draw(checkout);
      assert.match(repeat.content[1].text, /cache/);
      assert.equal(
        repeat.content[1].text.includes('URL:'),
        result.content[1].text.includes('URL:'),
      );
      await show(repeat);
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      assert.equal(svc.sql('SELECT COUNT(*) AS n FROM shares')[0].n, 0);
      assert.equal(svc.sql("SELECT grant_left FROM accounts WHERE id='poor'")[0].grant_left, 14);
      console.log('No remote requests, shares or extra charges.');
      svc.sql("UPDATE accounts SET grant_left=2 WHERE id='poor'");
      const codes = ['a', 'b'].map(id => checkout + '\n# distinct source ' + id);
      for (const code of codes) {
        const check = await rpc('tools/call', { name: 'validate_diagram', arguments: { code } });
        assert.match(check.content[0].text, /^valid\b/);
      }
      const debits = () =>
        svc.sql("SELECT COUNT(*) AS n FROM ledger WHERE account_id='poor' AND delta=-2")[0].n;
      const before = debits();
      const race = await Promise.all(codes.map(code => draw(code, 1)));
      assert.equal(
        race.filter(r => r.isError).length,
        1,
        JSON.stringify(race.filter(r => r.isError)),
      );
      const winner = race.find(r => !r.isError);
      assert.equal(winner.content[0].mimeType, 'image/png');
      assert.match(winner.content[0].data, /^iVBORw0KGgo/);
      assert.equal(debits(), before + 1);
      const failure = race.find(r => r.isError);
      assert.equal(failure._meta['draftably/error'], 'ERR_LIMIT_BALANCE');
      assert.doesNotMatch(failure.content[0].text, /buy|purchase|account|upgrade/i);
      assert.match(failure.content[0].text, /reset/);
      assert.equal(svc.sql("SELECT grant_left FROM accounts WHERE id='poor'")[0].grant_left, 0);
      assert.match((await draw(checkout)).content[1].text, /cache/);
      console.log(
        'Six annotated tools. One of two renders used the last two credits. Cached drawing still available.',
      );
      await page.close();
    } finally {
      svc.stop();
      rmSync('packages/service/' + state, { force: true, recursive: true });
    }
  }
} finally {
  await browser.close();
}
