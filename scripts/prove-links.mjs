#!/usr/bin/env node
/**
 * Clicks every link on every page of the site, and fails when one does not reach a real HTML page.
 *
 *   pnpm prove:links                          the build in dist-site/, made with SITE_BASE=/
 *   pnpm prove:links https://draftably.dev    the live site, with its account pages and outside links
 *   … --deployed                              first wait until the live site serves dist-site/
 *
 * The build must use the live base `/`: under `/draftably/` the router ignores links to the render
 * service, which hid dead links. The local run answers the service's pages with a stand-in, and
 * leaves outside links to the live run, so a pull request does not fail on another site.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, request as playwright } from 'playwright-core';
import { serveSite } from './lib/site-server.mjs';
import { SERVICE_PATH } from '../site/service-paths.ts';

const live = process.argv[2]?.replace(/\/$/, '');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const served = live ? null : await serveSite(path.join(root, 'dist-site'), '/');
const origin = live ?? served.origin;
/** The render service's paths that answer a person with a page. The others report data. */
const SERVICE_PAGE = /^\/(api|account|login)\/?$/;
const TABS = 6;

/** Files a link may hand over as a download: a browser saves them and leaves the page alone. */
const DOWNLOAD = /^application\/(zip|octet-stream)/;

/** Cloudflare's servers take a new build one after another. Waits for ten new answers in a row. */
async function deployed() {
  const html = fs.readFileSync(path.join(root, 'dist-site/index.html'), 'utf8');
  const script = /assets\/index-[\w-]+\.js/.exec(html)[0];
  for (let good = 0, tries = 0; good < 10; tries++) {
    if (tries === 180) throw new Error(`${live} did not serve the new build (${script}).`);
    const text = await fetch(`${live}/`, { cache: 'no-store' }).then(r => r.text(), String);
    good = text.includes(script) ? good + 1 : 0;
    await new Promise(done => setTimeout(done, 1000));
  }
}
if (live && process.argv.includes('--deployed')) await deployed();

const failures = [];
const warnings = [];
const refused = new Map();

/** Run `work` on each item, `TABS` at a time. */
async function each(items, work) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: TABS }, async () => {
      while (queue.length) await work(queue.shift());
    }),
  );
}

const browser = await chromium.launch({
  args: ['--use-mock-keychain', '--password-store=basic'],
});
// As a browser asks: `/api` answers other clients with plain text.
const request = await playwright.newContext({ extraHTTPHeaders: { accept: 'text/html,*/*' } });

/** Run `work` in a new browser profile: an editor that reopens the last file shows other links. */
async function visit(work) {
  const context = await browser.newContext();
  try {
    // The check's own visits are not traffic.
    await context.route(/googletagmanager|google-analytics/, route => route.abort());
    if (!live)
      await context.route(
        url => url.origin === origin && SERVICE_PATH.test(url.pathname),
        route => {
          const page = SERVICE_PAGE.test(new URL(route.request().url()).pathname);
          return route.fulfill(
            page
              ? { contentType: 'text/html', body: '<title>Account</title><h1>Account</h1>' }
              : { json: { ok: true } },
          );
        },
      );
    return await work(await context.newPage());
  } finally {
    await context.close();
  }
}

const ready = page =>
  page.waitForFunction(
    () => {
      // The static docs preview has a visible h1 and five links. Wait for the router
      // to replace it before collecting sections or clicking the article's links.
      const docs = /^\/docs(?:\/|$)/.test(location.pathname);
      const selector = docs ? '#docs-content article h1' : 'h1, .canvas, .start, .cm-content';
      return [...document.querySelectorAll(selector)].some(el => el.checkVisibility());
    },
    undefined,
    { timeout: 15000 },
  );
const load = async (page, url) => {
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  await ready(page);
  // Diagrams and lazy sections add their links after the first paint.
  await page.waitForTimeout(400);
};

/** Every link on the page, as written and resolved. */
const linksOn = page =>
  page.evaluate(() =>
    [...document.querySelectorAll('a')]
      .map(a => [a, a.getAttribute('href') ?? a.getAttribute('xlink:href')])
      .filter(([, href]) => href)
      .map(([a, href]) => ({
        href,
        url: new URL(href, document.baseURI).href,
        download: a.hasAttribute('download'),
      })),
  );

const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname);
if (pages.length < 10) throw new Error(`The sitemap lists ${pages.length} pages.`);
pages.push('/app/');
// The service's own pages exist only on the live site.
if (live) pages.push('/api', '/login');

const tidy = pathname => pathname.replace(/\/$/, '') || '/';
/** The ids on each page, to check links to a section without another visit. */
const ids = new Map();
const sections = new Map();
const inside = new Map();
const outside = new Map();
let seen = 0;
await each(pages, async from => {
  const read = () =>
    visit(async page => {
      await load(page, `${origin}${from}`);
      const found = await page.evaluate(() =>
        [...document.querySelectorAll('[id]')].map(e => e.id),
      );
      return { found, links: await linksOn(page) };
    });
  try {
    const { found, links } = await read().catch(read);
    ids.set(tidy(from), new Set(found));
    for (const link of links) {
      seen++;
      const url = new URL(link.url);
      // The sitemap and some docs name the live site; in a local build they mean this one.
      const own = url.origin === origin || url.origin === 'https://draftably.dev';
      if (!own) {
        if (/^https?:$/.test(url.protocol)) outside.set(url.href.split('#')[0], from);
        continue;
      }
      // The docs handle their own clicks, so the same link is tried once there and once elsewhere.
      const key = `${from.startsWith('/docs')} ${tidy(url.pathname)}${url.search}`;
      if (!inside.has(key)) inside.set(key, { ...link, from });
      sections.set(`${tidy(url.pathname)}${url.hash}`, { ...link, from });
    }
  } catch (error) {
    failures.push(`${from} did not load: ${error.message.split('\n')[0]}`);
  }
});

/** Why the page the click reached is not a useful one, or null. */
async function problem(page, link) {
  const want = new URL(link.url);
  if (SERVICE_PATH.test(want.pathname) && !SERVICE_PAGE.test(want.pathname))
    return 'it answers with data, not a page';
  // A click can change the page in place, so ask the server for the address it shows too.
  const res = await request.get(page.url());
  const type = res.headers()['content-type'] ?? 'no type';
  const service = SERVICE_PATH.test(new URL(page.url()).pathname);
  if (live || !service) {
    if (!res.ok()) return `HTTP ${res.status()}`;
    if (!type.startsWith('text/html')) return `it answers with ${type}`;
  }
  await ready(page);
  return page.evaluate(service => {
    if (document.querySelector('[data-not-found]')) return 'it shows "Page not found"';
    if (service && document.querySelector('#root')) return 'the site kept a service link to itself';
    return null;
  }, service);
}

for (const link of sections.values()) {
  const url = new URL(link.url);
  const id = decodeURIComponent(url.hash.slice(1));
  const known = ids.get(tidy(url.pathname));
  // `#s=…` holds a diagram's source.
  if (id && !id.startsWith('s=') && known && !known.has(id))
    failures.push(`${link.href} (on ${link.from}): that page has no section "${id}"`);
}

/** Click the link as a visitor does. Returns what went wrong, or null. */
async function click(page, link) {
  const target = link.url.replace('https://draftably.dev', origin);
  if (/\.\w+$/.test(new URL(target).pathname)) {
    const res = await request.get(target);
    const type = res.headers()['content-type'] ?? 'no type';
    if (!res.ok()) return `HTTP ${res.status()}`;
    return DOWNLOAD.test(type) || link.download ? null : `it answers with ${type}`;
  }
  await load(page, `${origin}${link.from}`);
  const before = new URL(page.url());
  const found = await page.evaluate(
    ({ href, target }) => {
      const a = [...document.querySelectorAll('a')].find(
        a => (a.getAttribute('href') ?? a.getAttribute('xlink:href')) === href,
      );
      if (!a) return false;
      // Stay in this tab, and on this build when the link names the live site.
      a.removeAttribute('target');
      if (href.startsWith('https://')) a.setAttribute('href', target);
      a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
      return true;
    },
    { href: link.href, target },
  );
  if (!found) return 'gone when the page loaded again';
  const want = new URL(target);
  if (tidy(want.pathname) !== tidy(before.pathname) || want.search !== before.search) {
    const left = await page
      .waitForURL(url => url.pathname !== before.pathname || url.search !== before.search, {
        timeout: 8000,
        waitUntil: 'load',
      })
      .then(() => true)
      .catch(() => false);
    if (!left) return 'the click went nowhere';
  }
  await page.waitForTimeout(100);
  return problem(page, link);
}

await each(inside.values(), async link => {
  const attempt = () =>
    visit(page => click(page, link)).catch(error => error.message.split('\n')[0]);
  // A second try, so one dropped request does not fail the run.
  const why = (await attempt()) && (await attempt());
  if (why) failures.push(`${link.href} (on ${link.from}): ${why}`);
});

if (live)
  await each(outside, async ([url, from]) => {
    const said = `${url} (on ${from})`;
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (link check)', accept: 'text/html' },
        signal: AbortSignal.timeout(20000),
      });
      await res.body?.cancel();
      const type = res.headers.get('content-type') ?? '';
      // npm and others refuse automated visits; only a page that is gone is a dead link.
      if ([404, 410].includes(res.status)) failures.push(`${said}: HTTP ${res.status}`);
      else if (!res.ok) {
        const why = `${new URL(url).host} refused the check with HTTP ${res.status}`;
        refused.set(why, (refused.get(why) ?? 0) + 1);
      } else if (!type.startsWith('text/html')) failures.push(`${said}: it answers with ${type}`);
    } catch (error) {
      warnings.push(`${said}: ${error.message}`);
    }
  });

await browser.close();
served?.close();
for (const [why, n] of refused) console.log(`WARN ${why}: ${n} links not checked`);
for (const line of warnings) console.log(`WARN ${line}`);
for (const line of failures) console.log(`FAIL ${line}`);
console.log(
  `${pages.length} pages, ${seen} links: ${inside.size} different destinations inside the site, ${sections.size} with their sections` +
    `${live ? `, asked ${outside.size} outside` : ` (${outside.size} outside links are for the live run)`}.` +
    ` ${failures.length} failed.`,
);
process.exit(failures.length ? 1 : 0);
