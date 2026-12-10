#!/usr/bin/env node
/**
 * Reporting a diagram, end to end: the built site in Chromium in front of the render service in
 * local workerd. A PNG that kept only its pixel strip is dropped on /report, marked and sent; the
 * CLI's link and the editor's Report a problem open the same page. Every request body is checked
 * for the sender's words. Screenshots go to tmp/feedback/.
 *
 * Run `pnpm site:build` first. Usage: pnpm prove:report
 * REPORT_API=<url> uses a service that already runs there and skips the checks of its database.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { encodeSource } from '../src/lib/source-hash.ts';
import { startService } from './lib/local-service.ts';
import { createProof, sleep } from './lib/proof.mjs';
import { serveSite } from './lib/site-server.mjs';

const root = path.resolve(import.meta.dirname, '..');
const proof = createProof(path.join(root, 'tmp/feedback'));
const { check } = proof;
const inputs = path.join(proof.out, 'inputs');
fs.mkdirSync(inputs, { recursive: true });

const SOURCE = `diagram "Quarterly invoice reconciliation"
node ledger "Ledger database"
node payments "Stripe webhooks"
node finance "Finance review"
edge settle ledger -> payments "reconciles nightly"
edge flag payments -> finance "mismatch alerts"
note "Escalate to Danielle" near=payments
`;
const PRIVATE =
  'quarterly invoice reconciliation ledger database payments stripe webhooks finance review reconciles nightly mismatch alerts escalate danielle'.split(
    ' ',
  );
/** The sender's words that `text` holds. */
const leaked = text => {
  const words = new Set(
    String(text)
      .toLowerCase()
      .match(/[a-z]+/g),
  );
  return PRIVATE.filter(w => words.has(w));
};

// The service, with an admin account to read back what arrived.
const ADMIN = 'dft_cccccccccccc.proof-secret-admin-0123456789';
const service = process.env.REPORT_API
  ? { base: process.env.REPORT_API, stop: () => {} }
  : await startService('.wrangler/proof-report', { REPORTS_DAILY: '50' });
if (service.sql) {
  const now = new Date().toISOString();
  const hash = createHash('sha256').update(ADMIN.split('.')[1]).digest('hex');
  service.sql(
    `INSERT INTO accounts (id, email, grant_left, grant_month, bought, created_at) VALUES
     ('admin', 'admin@example.com', 0, '${now.slice(0, 7)}', 0, '${now}');
     INSERT INTO keys (id, account_id, hash, label, created_at) VALUES
     ('cccccccccccc', 'admin', '${hash}', 'proof', '${now}');`,
  );
}
const served = await serveSite(path.join(root, 'dist-site'), '/draftably/', service.base);
const site = served.url;

// A PNG as the CLI exports it, then without its metadata chunks: only the pixel strip is left.
const draft = path.join(inputs, 'invoice.draft');
fs.writeFileSync(draft, SOURCE);
const cli = (args, env = {}) =>
  execFileSync(process.execPath, ['scripts/draftably.mjs', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
const exported = path.join(inputs, 'invoice.png');
cli(['inspect', draft, '--png', exported]);
const stripOnly = png => {
  const kept = [png.subarray(0, 8)];
  for (let at = 8; at < png.length;) {
    const end = at + 12 + png.readUInt32BE(at);
    if (!['iTXt', 'tEXt', 'zTXt'].includes(png.toString('latin1', at + 4, at + 8)))
      kept.push(png.subarray(at, end));
    at = end;
  }
  return Buffer.concat(kept);
};
const stripped = stripOnly(fs.readFileSync(exported));
assert.ok(!stripped.includes('iTXt'), 'the stripped PNG still has its chunk');

const browser = await chromium.launch();
/** Every request any page makes, so a leak anywhere shows. */
const requests = [];
const posts = [];
const open = async (url, viewport = { width: 1440, height: 900 }, setup = async () => {}) => {
  const context = await browser.newContext({ viewport });
  context.on('request', r => {
    requests.push(`${r.url().split('#')[0]} ${r.postData() ?? ''}`);
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/reports'))
      posts.push(JSON.parse(r.postData()));
  });
  await setup(context);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  proof.watch(page);
  await page.goto(url);
  return page;
};
const shot = (page, name) => page.screenshot({ path: path.join(proof.out, name) });
const drop = (page, name, bytes, type) =>
  page.evaluate(
    ([name, data, type]) => {
      const transfer = new DataTransfer();
      const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name, { type });
      transfer.items.add(file);
      for (const kind of ['dragover', 'drop'])
        window.dispatchEvent(
          new DragEvent(kind, { dataTransfer: transfer, bubbles: true, cancelable: true }),
        );
    },
    [name, bytes.toString('base64'), type],
  );
const seen = (page, text) =>
  page
    .getByText(text)
    .first()
    .waitFor()
    .then(
      () => true,
      () => false,
    );
const drawn = page => page.locator('.report-stage > svg').waitFor();
/** Paste a picture or text where `selector` is, as the keyboard would. */
const paste = (page, selector, { png, text }) =>
  page.locator(selector).evaluate(
    (target, [png, text]) => {
      const clipboardData = new DataTransfer();
      if (png) {
        const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
        clipboardData.items.add(new File([bytes], 'screen.png', { type: 'image/png' }));
      } else clipboardData.setData('text/plain', text);
      target.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    },
    [png?.toString('base64'), text],
  );
/** How far the marks reach past the drawing's own box, in its units. */
const past = page =>
  page.locator('.report-stage > svg').evaluate(svg => {
    const view = svg.viewBox.baseVal;
    return Math.max(
      0,
      ...[...svg.querySelectorAll('.report-marks > *')].map(m => {
        const b = m.getBBox();
        return Math.max(
          view.x - b.x,
          view.y - b.y,
          b.x + b.width - view.x - view.width,
          b.y + b.height - view.y - view.height,
        );
      }),
    );
  });

/** Where a fraction of the drawing's box is on screen, and in the drawing's own units. */
const spot = (page, fx, fy) =>
  page.locator('.report-stage > svg').evaluate(
    (svg, [fx, fy]) => {
      const box = svg.getBoundingClientRect(),
        x = box.left + box.width * fx,
        y = box.top + box.height * fy,
        at = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse());
      return { x, y, at: { x: at.x, y: at.y } };
    },
    [fx, fy],
  );
const dragMark = async (page, from, to) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
};
const markCount = page => page.locator('.report-layer .report-marks > *').count();

try {
  // --- A stripped PNG, marked and sent -----------------------------------------------------------
  const page = await open(`${site}report`);
  await page.getByRole('button', { name: 'Choose a file' }).waitFor();
  await shot(page, 'report-empty.png');
  await drop(page, 'invoice.png', stripped, 'image/png');
  await drawn(page);
  check('a PNG with only its pixel strip opens', true);
  const shown = await page.locator('.report-source').textContent();
  check('the shown source holds no word of the sender', !leaked(shown).length, leaked(shown) + '');

  const percent = page.locator('.report-percent');
  const fitted = await percent.textContent();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  const zoomed = await percent.textContent();
  check('the zoom button changes the zoom', zoomed !== fitted, `${fitted} → ${zoomed}`);

  const a = await spot(page, 0.04, 0.2),
    b = await spot(page, 0.34, 0.9);
  await dragMark(page, a, b);
  check('a drawn rect keeps the zoom', (await percent.textContent()) === zoomed);
  await page.getByRole('button', { name: 'Arrow' }).click();
  await dragMark(page, await spot(page, 0.5, 0.95), await spot(page, 0.62, 0.55));
  await page.getByRole('button', { name: 'Text' }).click();
  const words = await spot(page, 0.7, 0.15);
  await page.mouse.click(words.x, words.y);
  await page.getByRole('textbox', { name: 'Mark text' }).fill('Arrow is too long');
  await page.keyboard.press('Enter');
  const marks = await markCount(page);
  check('rectangle, arrow and text are drawn', marks >= 3, `${marks} shapes`);

  // Delete takes the picked mark away, Undo brings it back.
  await page.getByRole('button', { name: 'Delete' }).click();
  const fewer = await markCount(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  check('Delete and Undo work on marks', fewer < marks && (await markCount(page)) === marks);

  const send = page.getByRole('button', { name: 'Send report' });
  const before = await send.boundingBox();
  await page.getByRole('textbox', { name: 'What is wrong?' }).fill('The arrow runs past the box.');
  await shot(page, 'report-marked.png');

  // A picture pasted into the note, or one with no diagram pasted elsewhere, deletes nothing.
  const picture = stripOnly(await page.screenshot());
  const kept = async () =>
    (await markCount(page)) === marks &&
    (await page.getByRole('textbox', { name: 'What is wrong?' }).inputValue()).length > 0;
  await paste(page, '.report-note textarea', { png: picture });
  await sleep(300);
  check('a picture pasted into the note keeps the draft', await kept());
  await paste(page, '.report-side h1', { png: picture });
  check(
    'one pasted elsewhere says why',
    await seen(page, 'This image does not carry its diagram.'),
  );
  check('and keeps the draft', await kept());

  // A drag and a text past the edge stay inside, where the maintainer's picture ends.
  await page.getByRole('button', { name: 'Rectangle' }).click();
  const edge = await spot(page, 1, 1);
  await dragMark(page, await spot(page, 0.9, 0.8), { x: edge.x + 60, y: edge.y + 40 });
  check('a drag past the edge stops at it', (await past(page)) < 2, `${await past(page)}`);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Text' }).click();
  const corner = await spot(page, 0.97, 0.99);
  await page.mouse.click(corner.x, corner.y);
  await page.getByRole('textbox', { name: 'Mark text' }).fill('Too close to the edge');
  await page.keyboard.press('Enter');
  check('a text at the corner stays inside', (await past(page)) < 6, `${await past(page)}`);
  check(
    'the page cuts at the drawing’s edge',
    (await page.locator('.report-stage > svg').evaluate(n => getComputedStyle(n).overflow)) ===
      'hidden',
  );
  await page.getByRole('button', { name: 'Undo' }).click();

  await send.click();
  check('the page says Sent as report <id>', await seen(page, 'Sent as report'));
  const after = await page.getByRole('button', { name: 'Report another' }).boundingBox();
  check('sending moves nothing', Math.abs(after.y - before.y) < 0.5, `${before.y} → ${after.y}`);
  await shot(page, 'report-sent.png');

  const body = posts.at(-1);
  check('one report was posted', posts.length === 1);
  check('the POST body holds only garbled text', !leaked(body.source).length, body.source);
  check('the layout is unchanged', body.layout === 'same', body.layout);
  const rect = body.marks.find(m => m.kind === 'rect');
  check(
    'marks are in the drawing’s own units',
    Math.abs(rect.x - a.at.x) < 1 && Math.abs(rect.y - a.at.y) < 1,
    JSON.stringify({ rect, pointer: a.at }),
  );
  if (service.sql) {
    const stored = service.sql('SELECT id, source, marks FROM reports')[0];
    check('the service stored the same report', stored.source === body.source);
    const answer = await fetch(`${site.replace('/draftably/', '')}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${ADMIN}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_report', arguments: { id: stored.id } },
      }),
    });
    const picture = (await answer.json()).result.content[0];
    fs.writeFileSync(
      path.join(proof.out, 'report-as-the-admin-sees-it.png'),
      Buffer.from(picture.data, 'base64'),
    );
    check('the admin draws it with its marks', picture.type === 'image');
  }
  await page.context().close();

  // --- A screenshot, and a layout that changes ---------------------------------------------------
  const other = await open(`${site}report`);
  await other.getByRole('button', { name: 'Choose a file' }).waitFor();
  await drop(other, 'screen.png', stripOnly(await other.screenshot()), 'image/png');
  check(
    'a screenshot is refused with the reason',
    await seen(other, 'This image does not carry its diagram.'),
  );
  await shot(other, 'report-screenshot-refused.png');
  const roadmap = fs.readFileSync(path.join(root, 'examples/roadmap.draft'));
  await drop(other, 'roadmap.draft', roadmap, '');
  check('a changed layout asks first', await seen(other, 'Sorry.'));
  await shot(other, 'report-layout-changed.png');
  await other.getByRole('button', { name: 'Cancel' }).click();
  check(
    'Cancel keeps nothing',
    await other.getByRole('button', { name: 'Choose a file' }).isVisible(),
  );
  await paste(other, '.report-empty h1', { text: `# Pasted\n${SOURCE}` });
  await drawn(other);
  const pasted = await other.locator('.report-source').textContent();
  check('pasted .draft text opens with its words hidden', !leaked(pasted).length, pasted);
  await other.getByRole('button', { name: 'Start over' }).click();
  await drop(other, 'roadmap.draft', roadmap, '');
  await other.getByRole('button', { name: 'Send the original text' }).click();
  await drawn(other);
  check(
    'the original is shown only when picked',
    await seen(other, 'This holds your original text'),
  );
  check('nothing was posted without Send', posts.length === 1);
  await other.context().close();

  // --- The CLI's link ----------------------------------------------------------------------------
  const printed = cli(['report', draft, '--no-open'], { DRAFTABLY_API: site.slice(0, -1) });
  const link = printed.match(/^http\S+/m)?.[0];
  check(
    'the CLI prints a /report link',
    !!link?.startsWith(`${site}report#s=`),
    printed.slice(0, 90),
  );
  const fromCli = await open(link);
  await drawn(fromCli);
  // A slow service: nothing may change between the press on Send and the answer.
  await fromCli.route('**/api/v1/reports', async route => {
    await sleep(1500);
    await route.continue();
  });
  await fromCli.getByRole('button', { name: 'Send report' }).click();
  const held = [
    fromCli.locator('.report-note textarea'),
    fromCli.getByRole('button', { name: 'Rectangle' }),
  ];
  check(
    'the note and tools are locked while it sends',
    (await Promise.all(held.map(l => l.isDisabled()))).every(Boolean),
  );
  await dragMark(fromCli, await spot(fromCli, 0.1, 0.1), await spot(fromCli, 0.4, 0.8));
  check('and a drag draws nothing', (await markCount(fromCli)) === 0);
  await seen(fromCli, 'Sent as report');
  check(
    'the CLI’s handoff posts only garbled text',
    posts.length === 2 && !leaked(posts[1].source).length,
    posts[1]?.source,
  );
  await fromCli.context().close();

  // --- From the docs, inside the site --------------------------------------------------------------
  const docs = await open(`${site}docs/report-a-diagram`);
  const toReport = docs.locator('main a[href$="/report"], article a[href$="/report"]').first();
  await toReport.waitFor();
  await docs.evaluate(() => (window.sameDocument = true));
  await toReport.click();
  await docs.getByRole('button', { name: 'Choose a file' }).waitFor();
  check(
    'the docs link loads /report as a new page',
    !(await docs.evaluate(() => window.sameDocument)),
  );
  await docs.context().close();

  // --- The editor --------------------------------------------------------------------------------
  const editor = await open(`${site}app/#${await encodeSource(SOURCE)}`);
  await editor.locator('.canvas [data-id]').first().waitFor();
  const help = editor.locator('.menubar-item:has-text("Help")');
  const entry = editor.locator('.popover .menu-item:has-text("Report a problem")');
  await help.click();
  await entry.waitFor();
  check('the entry is on before an edit', await entry.isEnabled());
  await shot(editor, 'editor-report-on.png');
  await entry.click();
  const go = editor.getByRole('button', { name: 'Open report page' });
  await go.waitFor();
  await shot(editor, 'editor-report-dialog.png');
  const [tab] = await Promise.all([editor.context().waitForEvent('page'), go.click()]);
  await tab.locator('.report-stage > svg').waitFor();
  check('the editor opens /report', tab.url().startsWith(`${site}report`), tab.url().slice(0, 60));
  const handed = await tab.locator('.report-source').textContent();
  check('the editor hands over only garbled text', !leaked(handed).length, handed);
  await tab.close();

  await editor.fill('.title-input', 'Edited title');
  await editor.keyboard.press('Enter');
  await sleep(800);
  await help.click();
  await entry.waitFor();
  check('the entry is grey after an edit', await entry.isDisabled());
  await entry.hover({ force: true });
  const why = 'Save your changes first. Reporting is for the diagram as the file holds it.';
  check('its tooltip says why', await seen(editor.locator('.tip'), why));
  const cut = await editor.locator('.tip').evaluate(n => n.scrollWidth - n.clientWidth);
  check('and shows the whole sentence', cut <= 0, `${cut}px cut`);
  await shot(editor, 'editor-report-grey.png');
  await editor.keyboard.press('Escape');
  await editor.keyboard.press('ControlOrMeta+z');
  await sleep(500);
  await help.click();
  check('it stays grey after Undo', await entry.isDisabled());
  await editor.context().close();

  // --- Reports off ---------------------------------------------------------------------------------
  const off = context =>
    context.route('**/api/v1/reports/status', r => r.fulfill({ json: { enabled: false } }));
  const closed = await open(`${site}report`, undefined, off);
  check('/report says reports are off', await seen(closed, 'Reports are turned off right now.'));
  check(
    'and offers no file',
    !(await closed.getByRole('button', { name: 'Choose a file' }).count()),
  );
  await closed.context().close();
  const quiet = await open(`${site}app/#${await encodeSource(SOURCE)}`, undefined, off);
  await quiet.locator('.canvas [data-id]').first().waitFor();
  await quiet.locator('.menubar-item:has-text("Help")').click();
  await sleep(600);
  check(
    'the editor has no entry when reports are off',
    !(await quiet.locator('.popover .menu-item:has-text("Report a problem")').count()),
  );
  await quiet.context().close();

  // --- A phone -------------------------------------------------------------------------------------
  const phone = await open(link, { width: 390, height: 844 });
  await drawn(phone);
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check('no sideways scroll at 390px', over <= 0, `${over}px`);
  const bar = await phone.locator('.report-bar').evaluate(n => n.scrollWidth - n.clientWidth);
  check('every mark tool fits at 390px', bar <= 0, `${bar}px cut`);
  await phone.screenshot({ path: path.join(proof.out, 'report-phone.png'), fullPage: true });
  await phone.context().close();

  const sent = requests.filter(r => leaked(r.replace(site, '')).length && / \{/.test(r));
  check('no request body holds the sender’s words', !sent.length, sent[0]?.slice(0, 200));
} catch (error) {
  check('the proof ran to the end', false, error.stack);
} finally {
  await proof.capture();
  await browser.close();
  served.close();
  service.stop();
}
proof.finish(draft);
