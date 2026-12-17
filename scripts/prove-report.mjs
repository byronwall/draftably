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
import { decodeSource, encodeSource } from '../src/lib/source-hash.ts';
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
/** The rect marks' boxes, and the box of the drawn object `id`, in the drawing's units. */
const rectsAndBox = (page, id) =>
  page.locator('.report-stage > svg').evaluate((svg, id) => {
    const toUnits = r => {
      const inv = svg.getScreenCTM().inverse(),
        a = new DOMPoint(r.left, r.top).matrixTransform(inv),
        b = new DOMPoint(r.right, r.bottom).matrixTransform(inv);
      return { x: a.x, y: a.y, r: b.x, b: b.y };
    };
    const item = svg.querySelector(`[data-id="${id}"]`);
    return {
      rects: [...svg.querySelectorAll('.report-marks > rect')].map(m =>
        toUnits(m.getBoundingClientRect()),
      ),
      box: item && toUnits(item.getBoundingClientRect()),
    };
  }, id);
const holds = (rect, box) =>
  rect.x <= box.x + 1 && rect.y <= box.y + 1 && rect.r >= box.r - 1 && rect.b >= box.b - 1;
/** A report as the admin's get_report tool gives it: its picture and its details. */
const adminReport = async id => {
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
      params: { name: 'get_report', arguments: { id } },
    }),
  });
  const content = (await answer.json()).result.content;
  return {
    picture: content.find(c => c.type === 'image'),
    details: JSON.parse(content.find(c => c.type === 'text').text),
  };
};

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

  // The canvas has a margin around the drawing for marks, and grows when a drag passes it.
  const frame = () =>
    page.locator('.report-stage > svg').evaluate(svg => {
      const view = svg.viewBox.baseVal,
        paper = svg.querySelector(':scope > rect'),
        at = paper.getBoundingClientRect();
      return {
        view: { x: view.x, y: view.y, w: view.width, h: view.height },
        paper: {
          x: paper.x.baseVal.value,
          y: paper.y.baseVal.value,
          w: paper.width.baseVal.value,
          h: paper.height.baseVal.value,
        },
        at: [at.x, at.y],
      };
    });
  const was = await frame();
  check(
    'the canvas has room around the drawing',
    was.paper.x - was.view.x >= 120 && was.view.w - was.paper.w >= 240,
    JSON.stringify(was),
  );
  await page.getByRole('button', { name: 'Rectangle' }).click();
  const edge = await spot(page, 1, 1);
  await dragMark(page, await spot(page, 0.9, 0.8), { x: edge.x + 60, y: edge.y + 40 });
  const grown = await frame();
  check(
    'a drag past the margin grows the canvas around the mark',
    grown.view.w > was.view.w && grown.view.h > was.view.h && (await past(page)) < 1,
    JSON.stringify(grown.view),
  );
  check(
    'and the drawing stays where it was',
    Math.abs(grown.at[0] - was.at[0]) < 1 && Math.abs(grown.at[1] - was.at[1]) < 1,
    `${was.at} → ${grown.at}`,
  );
  await page.getByRole('button', { name: 'Text' }).click();
  const corner = await spot(page, 0.97, 0.99);
  await page.mouse.click(corner.x, corner.y);
  await page.getByRole('textbox', { name: 'Mark text' }).fill('Too close to the edge');
  await page.keyboard.press('Enter');
  check('a text at the corner shows whole', (await past(page)) < 6, `${await past(page)}`);
  await shot(page, 'report-marked-outside.png');
  // The text goes; the rectangle outside the drawing is sent.
  await page.getByRole('button', { name: 'Undo' }).click();

  await send.click();
  check('the page says Sent as report <id>', await seen(page, 'Sent as report'));
  const after = await page.getByRole('button', { name: 'Report another' }).boundingBox();
  check('sending moves nothing', Math.abs(after.y - before.y) < 0.5, `${before.y} → ${after.y}`);
  await shot(page, 'report-sent.png');

  const body = posts.at(-1);
  check('one report was posted', posts.length === 1);
  check(
    'the POST body holds only garbled text, its drawing too',
    !leaked(JSON.stringify(body)).length,
    leaked(JSON.stringify(body)) + '',
  );
  check(
    'the page sends its own drawing',
    body.drawn?.by === 'cli',
    JSON.stringify(body.drawn)?.slice(0, 80),
  );
  check('the layout is unchanged', body.layout === 'same', body.layout);
  check('the page names itself and its release', /^site \d+\.\d+\.\d+/.test(body.app), body.app);
  const rect = body.marks.find(m => m.kind === 'rect');
  check(
    'marks are in the drawing’s own units',
    Math.abs(rect.x - a.at.x) < 1 && Math.abs(rect.y - a.at.y) < 1,
    JSON.stringify({ rect, pointer: a.at }),
  );
  if (service.sql) {
    const stored = service.sql('SELECT id, source, marks, drawn, app FROM reports')[0];
    check('the service stored the same report', stored.source === body.source);
    check(
      'and the same drawing',
      JSON.stringify(JSON.parse(stored.drawn)) === JSON.stringify(body.drawn),
    );
    const { picture, details } = await adminReport(stored.id);
    check(
      'the service stores the app, and get_report shows it',
      stored.app === body.app && details.app === body.app,
      `${stored.app} / ${details.app}`,
    );
    check(
      'get_report finds the sender’s drawing the same as a fresh draw',
      details.sender_drawing?.differs_from_this_draw?.length === 0,
      JSON.stringify(details.sender_drawing),
    );
    fs.writeFileSync(
      path.join(proof.out, 'report-as-the-admin-sees-it.png'),
      Buffer.from(picture.data, 'base64'),
    );
    check('the admin draws it with its marks', picture.type === 'image');
    // A PNG's width and height are in its header; it is drawn at twice the drawing's units.
    const png = Buffer.from(picture.data, 'base64');
    check(
      'and the picture grows to hold a mark outside the drawing',
      png.readUInt32BE(16) > was.paper.w * 2 && png.readUInt32BE(20) > was.paper.h * 2,
      `${png.readUInt32BE(16)}×${png.readUInt32BE(20)} for ${was.paper.w}×${was.paper.h}`,
    );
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
  check(
    'and the CLI’s release, which the page sends on',
    /^cli \d+\.\d+\.\d+/.test(posts[1]?.app),
    posts[1]?.app,
  );
  await fromCli.context().close();

  // --- --mark, and a click with the Rectangle --------------------------------------------------
  const markedLink = cli(['report', draft, '--no-open', '--mark', 'payments'], {
    DRAFTABLY_API: site.slice(0, -1),
  }).match(/^http\S+/m)?.[0];
  const marked = await open(markedLink);
  await drawn(marked);
  check('--mark opens the page with its mark', (await markCount(marked)) === 1);
  const ids = JSON.parse(cli(['report', draft, '--dry', '--json'])).ids;
  const one = await rectsAndBox(marked, ids.payments);
  check(
    'the mark boxes the node it names',
    one.box && holds(one.rects[0], one.box),
    JSON.stringify(one),
  );
  const ledger = marked.locator(`.report-stage [data-id="${ids.ledger}"]`).first();
  const at = await ledger.boundingBox();
  await marked.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  const two = await rectsAndBox(marked, ids.ledger);
  check(
    'a click with the Rectangle boxes what it hits',
    two.rects.length === 2 && holds(two.rects[1], two.box),
    JSON.stringify(two),
  );
  check(
    'with a small margin',
    two.rects[1].x > two.box.x - 10 && two.rects[1].r < two.box.r + 10,
    JSON.stringify(two),
  );
  await shot(marked, 'report-click-to-box.png');
  await marked.context().close();

  // --- Keep IDs, on the page -------------------------------------------------------------------
  const keep = await open(`${site}report`);
  await keep.getByRole('button', { name: 'Choose a file' }).waitFor();
  const keepBox = keep.getByLabel('Keep IDs (they may hold private words)');
  check('Keep IDs is off by default', !(await keepBox.isChecked()));
  await keepBox.check();
  await paste(keep, '.report-empty h1', { text: SOURCE });
  await drawn(keep);
  const keptSource = await keep.locator('.report-source').textContent();
  check(
    'Keep IDs keeps the ids and hides the words',
    /node ledger /.test(keptSource) && !/Ledger database|Stripe/.test(keptSource),
    keptSource,
  );
  await shot(keep, 'report-keep-ids.png');
  await keep.getByLabel('Keep IDs (they may hold private words)').uncheck();
  await keep.locator('.report-source:not(:has-text("node ledger "))').waitFor();
  check(
    'and off hides them again',
    !leaked(await keep.locator('.report-source').textContent()).length,
  );
  await keep.context().close();

  // --- Keep IDs keeps the copy, the box and the draft in step ----------------------------------
  // Send sends the copy on screen; the box shows what that copy was hidden with; a note survives a
  // change of Keep IDs; a cancelled diagram never comes back.
  {
    const release = fs.readFileSync(
        path.join(root, 'examples/release-investigation.draft'),
        'utf8',
      ),
      // Its ids hold none of PRIVATE: Keep IDs sends ids as written.
      roadmap = fs.readFileSync(path.join(root, 'examples/roadmap.draft'), 'utf8');
    const idOf = text => /^\s*(?:node|group) (\S+)/m.exec(text)[1];
    const fresh = async () => {
      const page = await open(`${site}report`);
      await page.getByRole('button', { name: 'Choose a file' }).waitFor();
      return page;
    };
    const box = page => page.getByLabel('Keep IDs (they may hold private words)');
    const maybe = page => name =>
      page
        .getByRole('button', { name })
        .waitFor({ timeout: 8000 })
        .then(() =>
          page
            .getByRole('button', { name })
            .click()
            .then(() => true),
        )
        .catch(() => false);
    const send = async page => {
      await page.getByRole('button', { name: 'Send report' }).click();
      await page.getByText('Sent as report').waitFor();
      return posts.at(-1);
    };

    const a = await fresh();
    await box(a).check();
    await paste(a, '.report-empty h1', { text: release });
    await maybe(a)('Send as is');
    await drawn(a);
    await box(a).uncheck();
    const cancelled = await maybe(a)('Cancel');
    await a.locator('.report-keep input:not([disabled])').waitFor();
    const shows = await box(a).isChecked(),
      sentA = await send(a);
    check(
      'a cancelled Keep IDs change leaves the box and the sent copy in step',
      shows === sentA.source.includes(`group ${idOf(release)} `),
      JSON.stringify({ cancelled, shows }),
    );
    await a.context().close();

    const b = await fresh();
    await paste(b, '.report-empty h1', { text: roadmap });
    await maybe(b)('Send as is');
    await drawn(b);
    const note = b.locator('.report-note textarea');
    await note.fill('first');
    await box(b).check();
    const lockedWhileHiding = await note.isDisabled();
    await maybe(b)('Send as is');
    await b.locator(`.report-source:has-text("group ${idOf(roadmap)} ")`).waitFor();
    await b.locator('.report-note textarea:not([disabled])').waitFor();
    const carried = await note.inputValue();
    await note.fill('first then second');
    const sentB = await send(b);
    check(
      'a note survives Keep IDs, and is locked while the copy is hidden again',
      carried === 'first' && lockedWhileHiding && sentB.note === 'first then second',
      JSON.stringify({ carried, lockedWhileHiding, sent: sentB.note }),
    );
    await b.context().close();

    const c = await fresh();
    await paste(c, '.report-empty h1', { text: roadmap });
    await maybe(c)('Send as is');
    await drawn(c);
    await paste(c, '.report-side h1', { text: release });
    await maybe(c)('Cancel');
    await box(c).check();
    await maybe(c)('Send as is');
    await c.locator(`.report-source:has-text("group ${idOf(roadmap)} ")`).waitFor();
    const sentC = await send(c);
    check(
      'a cancelled replacement never comes back',
      sentC.source.includes(`group ${idOf(roadmap)} `) &&
        !sentC.source.includes(`group ${idOf(release)} `),
    );
    await c.context().close();
  }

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
  check('the dialog names the layout path', await seen(editor, 'Checked with the CLI layout.'));
  check(
    'and finds nothing drawn elsewhere',
    !(await editor.getByText('elsewhere than a fresh draw').count()),
  );
  await shot(editor, 'editor-report-dialog.png');
  const [tab] = await Promise.all([editor.context().waitForEvent('page'), go.click()]);
  await tab.locator('.report-stage > svg').waitFor();
  check('the editor opens /report', tab.url().startsWith(`${site}report`), tab.url().slice(0, 60));
  const handed = await tab.locator('.report-source').textContent();
  check('the editor hands over only garbled text', !leaked(handed).length, handed);
  await tab.close();

  await editor.fill('.title-input', 'Edited title — 12345678');
  await editor.keyboard.press('Enter');
  await sleep(800);
  await help.click();
  await entry.waitFor();
  check('the entry is enabled after an unsaved scratch edit', await entry.isEnabled());
  const postCount = posts.length;
  await entry.click();
  const editedGo = editor.getByRole('button', { name: /Open report page|Send as is/ });
  await editedGo.waitFor();
  // Simulate the browser's popup blocker; the same chosen copy can still be opened.
  await editor.evaluate(() => {
    window.originalOpen = window.open;
    window.open = () => null;
  });
  await editedGo.click();
  await editor.getByText('The report tab was blocked').waitFor();
  check(
    'the editor offers a copyable link when a popup is blocked',
    await editor.getByRole('button', { name: 'Copy report link' }).isVisible(),
  );
  await editor.evaluate(() => (window.open = window.originalOpen));
  const [edited] = await Promise.all([
    editor.context().waitForEvent('page'),
    editor.getByRole('button', { name: 'Try again' }).click(),
  ]);
  await drawn(edited);
  const editedSource = await edited.locator('.report-source').textContent();
  check(
    'the report contains the edited (hidden) title, not the original',
    /— \d{8}/.test(editedSource),
    editedSource,
  );
  check('the edited copy still hides private words', !leaked(editedSource).length);
  check('opening a report does not submit it', posts.length === postCount);
  await edited.close();
  await editor.keyboard.press('ControlOrMeta+z');
  await sleep(500);
  await help.click();
  check('the entry remains enabled after Undo', await entry.isEnabled());
  await editor.context().close();

  // --- Playground: paste a new source, report its current drawn geometry, and cancel safely ------
  const play = await open(`${site}play`);
  await play.locator('.cm-content').waitFor();
  const playEntry = play.getByRole('button', { name: 'Report a problem' });
  await playEntry.waitFor();
  const replacePlaySource = async text => {
    await play.locator('.cm-content').click();
    await play.keyboard.press('ControlOrMeta+a');
    await play.keyboard.insertText(text);
  };
  await replacePlaySource(
    SOURCE + 'node payroll "Payroll export"\nsize payroll width=203 height=91\n',
  );
  await play.locator('.diagram-stage [data-id="payroll"]').first().waitFor();
  await playEntry.click();
  const playGo = play.getByRole('link', { name: /Open report page|Send as is/ });
  await playGo.waitFor();
  check(
    'Playground requires confirmation before opening a report',
    play.context().pages().length === 1,
  );
  await play.getByRole('button', { name: 'Cancel' }).click();
  check(
    'cancel leaves the Playground without opening a report',
    play.context().pages().length === 1,
  );
  await playEntry.click();
  await playGo.waitFor();
  const [playReport] = await Promise.all([play.context().waitForEvent('page'), playGo.click()]);
  await drawn(playReport);
  const playSource = await playReport.locator('.report-source').textContent();
  const hash = new URL(playReport.url()).hash;
  const payload = JSON.parse(await decodeSource(`s=${/&d=([\w-]+)/.exec(hash)[1]}`));
  check(
    'Playground reports the new pasted source, not the initial example',
    playSource.includes('width=203 height=91'),
  );
  check(
    'Playground hands over the drawn geometry under hidden IDs',
    Object.values(payload.drawn.boxes).some(b => b[2] === 203 && b[3] === 91),
  );
  check(
    'Playground hides source and drawing IDs',
    !leaked(JSON.stringify(payload)).length &&
      !leaked(playSource).length &&
      !/payroll/i.test(playSource + JSON.stringify(payload)),
  );
  check('Playground labels the report with the site build', payload.app.startsWith('site '));
  check('Playground uses the CLI drawing path', payload.drawn.by === 'cli');
  check('neither opening nor cancelling posted a report', posts.length === postCount);
  await playReport.close();
  await replacePlaySource('node a "First"\nedge fail a -> missing\n');
  await play.locator('.play-status.is-error').waitFor();
  check(
    'Playground cannot report a stale drawing while source is invalid',
    await playEntry.isDisabled(),
  );
  // The report carries the page that was selected, under the hidden deck's own page name.
  await replacePlaySource(
    'deck "Private review"\npage 16:9\nslide early "First topic"\nslide later "Second topic"\n',
  );
  const pageSelect = play.getByRole('combobox', { name: 'Page' });
  await pageSelect.selectOption('later');
  await playEntry.click();
  await playGo.waitFor();
  const [slideReport] = await Promise.all([play.context().waitForEvent('page'), playGo.click()]);
  await drawn(slideReport);
  const slideHash = new URL(slideReport.url()).hash;
  const slideData = JSON.parse(await decodeSource(`s=${/&d=([\w-]+)/.exec(slideHash)[1]}`));
  const slides = [...(await decodeSource(slideHash)).matchAll(/^slide (\S+)/gm)].map(m => m[1]);
  check(
    'Playground reports the selected deck page under its hidden name',
    slideData.slide === slides[1],
    slideData.slide,
  );
  await play.context().close();

  // --- A sender's drawing that differs from a fresh draw -----------------------------------------
  // draftably#833 once made the editor draw a node elsewhere than the CLI layout. It is fixed, so a
  // link carries an editor drawing with one box 200 units off, as that bug would have sent it.
  const dry = JSON.parse(cli(['report', draft, '--dry', '--json']));
  const [movedId, movedBox] = Object.entries(dry.drawn.boxes)[0];
  const seenAt = [movedBox[0] + 200, ...movedBox.slice(1)];
  const sentDrawn = {
    ...dry.drawn,
    by: 'editor',
    boxes: { ...dry.drawn.boxes, [movedId]: seenAt },
  };
  // The link's form is the one `reportLink` writes: the source, then the drawing, then the layout.
  const editorLink = `${site}report#${await encodeSource(dry.source)}&d=${(
    await encodeSource(JSON.stringify({ drawn: sentDrawn }))
  ).slice(2)}&layout=same`;
  const bugTab = await open(editorLink);
  await bugTab.locator('.report-stage > svg').waitFor();
  check('the page shows where the sender saw it', await seen(bugTab, 'The dashed blue lines show'));
  check(
    'with a dashed outline',
    (await bugTab.locator('.report-layer .report-sent > *').count()) > 0,
  );
  await shot(bugTab, 'report-editor-drawing.png');
  await bugTab.getByRole('button', { name: 'Send report' }).click();
  await seen(bugTab, 'Sent as report');
  const bugBody = posts.at(-1);
  check(
    'it sends the editor’s drawing, box and all',
    bugBody.drawn?.by === 'editor' &&
      JSON.stringify(bugBody.drawn.boxes[movedId]) === JSON.stringify(seenAt),
    JSON.stringify(bugBody.drawn?.boxes[movedId]),
  );
  if (service.sql) {
    const id = service.sql(`SELECT id FROM reports ORDER BY created DESC LIMIT 1`)[0].id;
    const { picture, details } = await adminReport(id);
    fs.writeFileSync(
      path.join(proof.out, 'report-editor-drawing-as-the-admin-sees-it.png'),
      Buffer.from(picture.data, 'base64'),
    );
    check(
      'get_report says the sender drew it elsewhere than a fresh draw',
      details.sender_drawing?.by === 'editor' &&
        details.sender_drawing.differs_from_this_draw.includes(movedId),
      JSON.stringify(details.sender_drawing)?.slice(0, 300),
    );
  }
  await bugTab.context().close();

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

  const quietPlay = await open(`${site}play`, undefined, off);
  await quietPlay.locator('.diagram-stage > svg').waitFor();
  check(
    'Playground has no report entry when reports are off',
    !(await quietPlay.getByRole('button', { name: 'Report a problem' }).count()),
  );
  await quietPlay.context().close();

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
