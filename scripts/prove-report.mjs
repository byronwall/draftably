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
// draftably#833 as filed: the editor draws `prototype` at its group's local position, and only
// with that id. The CLI layout, which the page and the service use, draws it in place.
const REPRO = String.raw`diagram "Eszy ci Dpyopum · zgd pamn tyyaw oix zhsdk aaaura (#1234 Mvgn xa Qhyoprh lhvhyo)" version=1
subtitle "Janru dfuxjd xk xwq nqvg jjspq msb p hxzmn vflr wyvx lco vqdy"

group capturing "Fqmlpxapb"
node intake "/jwtssm\nuff qhayg rrhm: qlslo, ivrt, xamzx" color=blue in=capturing
node struggling "/qzeqyrgnbp-lsrgqnp\nl nlar rtztkotazh, ufrs fczrzibv" color=slate in=capturing
node switch "/ccaoay-yihidztfl\njcf fiqf viuwjowkp, pdaj" color=blue shade=200 in=capturing
node issues "/mknzgi-dixqg, /tnaham-ebxfo\nwqv nrhu zwqo" color=slate in=capturing

group shaping "Hquamvs"
node createproj "/zkvunb-xjegbjc\nc jjxfn siearbs g sofyw tqbm" color=blue in=shaping
node updateproj "/gldgsv-nsgpdvm\njqpak tmj afgk zsz: ekngi, vdmrlvrp, yrhcx" color=blue shade=200 in=shaping

group prototyping "Bceffrgiykt"
node prototype "/qilkkdjht\ny wpesr ydkb ncmz ee k dtszmcsr hsc" color=blue in=prototyping

group betting "Iljsrdo"
node bet "/idz\nbjatvac ndzbg hzsnf dof vhf xdnmz" color=blue in=betting
node mapreview "/rjr-iwpkdg\nukbaazj xtkomkm cc kto dig" color=blue shade=200 in=betting
node triage "/ztyrwp\nvlifr gjg hlci-cyoc usukhmj bk Fkzs" color=slate in=betting

group building "Jhkdrtsz"
node handoff "/tchhazh\nmci rcx cauajy zlpp edqyzk, cqvffye ek jdwq" color=blue in=building

group proving "Tjegerx byk tzvrxwgfj"
node proveit "/nrfbw-vh, /iycvoznri\nroroa mk fipa z unsa, bwls ese eiimsm" color=slate in=proving

group releasing "Ftchpaf qkq uovuxhhkp"
node release "/vphwnkr\ntxuiuhb CY, Qulfq yzgj jwj rlfw wxotcd, tqsm feingsx" color=blue in=releasing

group learning "Yzbpvmwu"
node close "/lmqfr-xbqcziu\ndixc eytvvwc, ohmznmf koet pgdn trndv" color=blue in=learning

edge e1 intake -> createproj "jih mxragqo"
edge e1b intake -> issues "saaut hig fjerg"
edge e1c struggling -> intake "i jsyi'v ozzfr"
edge e2 createproj -> updateproj
edge e3 updateproj -> prototype "lpndy gsmgjzdza ds xarjv yx"
edge e4 updateproj -> bet "uecqls"
edge e4b prototype -> bet "zjnqvlyq"
edge e5 bet -> handoff "kad owo"
edge e6 handoff -> proveit
edge e7 proveit -> release "ljrmkz"
edge e8 release -> close "xvspdum"
edge e9 close -> intake "mgraiu' txxxqgo tqnx wjwf ot" kind=async

legend blue "Vqgl qavms, nmk ts xwxc PX"
legend blue "Huujua nxueu, ymz if ycyt AL" shade=200
legend slate "Izwn vrjeo ipfoqbi qd xsn clcv"
legend line dashed "Oaf qwfw cmuw it jgqghkicc"

layout root engine=compound-flow direction=right fit=slide
routing crossing-penalty=900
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
fs.writeFileSync(path.join(inputs, 'board.draft'), REPRO);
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
  const rect = body.marks.find(m => m.kind === 'rect');
  check(
    'marks are in the drawing’s own units',
    Math.abs(rect.x - a.at.x) < 1 && Math.abs(rect.y - a.at.y) < 1,
    JSON.stringify({ rect, pointer: a.at }),
  );
  if (service.sql) {
    const stored = service.sql('SELECT id, source, marks, drawn FROM reports')[0];
    check('the service stored the same report', stored.source === body.source);
    check(
      'and the same drawing',
      JSON.stringify(JSON.parse(stored.drawn)) === JSON.stringify(body.drawn),
    );
    const { picture, details } = await adminReport(stored.id);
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

  // --- draftably#833: an editor-only bug keyed on an id ----------------------------------------
  const bug = await open(`${site}app/#${await encodeSource(REPRO)}`);
  await bug.locator('.canvas [data-id]').first().waitFor();
  await bug.evaluate(() => window.diagramStudio.ready());
  const saw = await bug.evaluate(() =>
    window.diagramStudio.fileGeometry().nodes.find(n => n.id === 'prototype'),
  );
  const cliSaw = JSON.parse(
    cli(['inspect', path.join(inputs, 'board.draft'), '--json']),
  ).nodes.find(n => n.id === 'prototype');
  check(
    'the editor draws prototype elsewhere than the CLI (the bug)',
    Math.abs(saw.x - cliSaw.x) > 100,
    `editor x=${saw.x}, CLI x=${cliSaw.x}`,
  );
  await bug.locator('.menubar-item:has-text("Help")').click();
  await bug.locator('.popover .menu-item:has-text("Report a problem")').click();
  const bugGo = bug.getByRole('button', { name: 'Open report page' });
  await bugGo.waitFor();
  check(
    'the dialog says this editor draws prototype elsewhere',
    await seen(bug, /draws \d+ things? elsewhere than a fresh draw does \(.*prototype/),
  );
  await shot(bug, 'editor-833-dialog.png');
  const [bugTab] = await Promise.all([bug.context().waitForEvent('page'), bugGo.click()]);
  await bugTab.locator('.report-stage > svg').waitFor();
  check('the page shows where the sender saw it', await seen(bugTab, 'The dashed blue lines show'));
  check(
    'with a dashed outline',
    (await bugTab.locator('.report-layer .report-sent > *').count()) > 0,
  );
  await bugTab.getByRole('button', { name: 'Send report' }).click();
  await seen(bugTab, 'Sent as report');
  await shot(bugTab, 'report-833-sent.png');
  const bugBody = posts.at(-1);
  check('it sends the editor’s drawing', bugBody.drawn?.by === 'editor');
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1);
  const sentBox = Object.entries(bugBody.drawn.boxes).find(([, b]) =>
    near(b, [saw.x, saw.y, saw.w, saw.h]),
  );
  check(
    'the sent drawing has prototype where the sender saw it',
    !!sentBox && !/prototype/.test(JSON.stringify(bugBody)),
    JSON.stringify(sentBox),
  );
  if (service.sql) {
    const id = service.sql(`SELECT id FROM reports ORDER BY created DESC LIMIT 1`)[0].id;
    const { picture, details } = await adminReport(id);
    fs.writeFileSync(
      path.join(proof.out, 'report-833-as-the-admin-sees-it.png'),
      Buffer.from(picture.data, 'base64'),
    );
    check(
      'get_report says the sender drew it elsewhere than a fresh draw',
      details.sender_drawing?.by === 'editor' &&
        details.sender_drawing.differs_from_this_draw.includes(sentBox?.[0]),
      JSON.stringify(details.sender_drawing)?.slice(0, 300),
    );
  }
  await bug.context().close();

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
