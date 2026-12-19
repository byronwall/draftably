/**
 * `pnpm prove:service-boundary`: the render service's request boundary, in local workerd. The same
 * input through every transport must give the same answer: the same image bytes, or the same
 * error code (and HTTP status, where the transport has one), and the same price.
 *
 * Transports: an anonymous GET image URL, a keyed GET image URL, `POST /api/v1/render`, the MCP
 * tool `render_diagram`, and a short link (`POST /api/v1/share` or `POST /api/link` with the source
 * as the body, then `GET /api/d/{id}.{svg|png}`). Inputs:
 * good sources and options, a leading byte-order mark, Mermaid with and without `type`, a source
 * that does not draw, an empty source, one over 64 KB, a wrong key, and a body over 256 KB.
 *
 * Then diagram reports: what an anonymous post stores and refuses, the daily cap, who may read and
 * triage them over `/mcp` and `/account/reports`, and that `REPORTS=off` hides all of it.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { build } from 'esbuild';
import { KEYS, startService } from './lib/local-service.ts';

// The URL codec imports DSL modules that plain Node can't load, so bundle the file the Worker does.
const bundled = await build({
  entryPoints: ['src/lib/render-url.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
});
const { encodeSource } = (await import(
  'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64')
)) as typeof import('../src/lib/render-url');

const svc = await startService('.wrangler/proof-boundary');
const { base } = svc;
const BAD_KEY = 'dft_bbbbbbbbbbbb.wrong-secret-0123456789abcdef';

interface Input {
  code: string;
  format: 'svg' | 'png';
  type?: 'draftably' | 'mermaid';
  scheme?: 'light' | 'dark';
  scale?: number;
  page?: string;
}
/** What a transport answered: `sha:<hash>` of the image, or the error code. */
interface Outcome {
  result: string;
  /** The HTTP status; none for an MCP tool result, which is always 200. */
  status?: number;
}

const sha = (b: Uint8Array) => 'sha:' + createHash('sha256').update(b).digest('hex').slice(0, 16);
const auth = (key?: string): Record<string, string> =>
  key ? { Authorization: `Bearer ${key}` } : {};

function query(i: Input) {
  const q = new URLSearchParams();
  if (i.type) q.set('type', i.type);
  if (i.scheme) q.set('scheme', i.scheme);
  if (i.scale) q.set('scale', String(i.scale));
  if (i.page) q.set('page', i.page);
  return q.size ? `?${q}` : '';
}

/** An image answer: its bytes, or the error code the service names in a header or JSON. */
async function image(res: Response): Promise<Outcome> {
  if (res.ok) return { result: sha(new Uint8Array(await res.arrayBuffer())), status: res.status };
  const code =
    res.headers.get('X-Draftably-Error-Code') ??
    ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
  return { result: code ?? `HTTP_${res.status}`, status: res.status };
}

const viaGet = (key?: string) => async (i: Input) =>
  image(
    await fetch(`${base}/api/${i.format}/${await encodeSource(i.code)}${query(i)}`, {
      headers: auth(key),
    }),
  );

const post = (route: string, body: string, key?: string) =>
  fetch(`${base}${route === '/mcp' ? '' : '/api'}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...auth(key),
    },
    body,
  });

const viaRest = (key?: string) => async (i: Input) =>
  image(await post('/v1/render', JSON.stringify(i), key));

let rpcId = 0;
const rpcBody = (name: string, args: object) =>
  JSON.stringify({
    jsonrpc: '2.0',
    id: ++rpcId,
    method: 'tools/call',
    params: { name, arguments: args },
  });
const viaMcp = (key?: string) => async (i: Input) => {
  const res = await post('/mcp', rpcBody('render_diagram', i), key);
  if (res.status !== 200) return image(res);
  const result = (await res.json()).result;
  if (result.isError) return { result: result._meta?.['draftably/error'] ?? 'no code' };
  const out = result.content[0];
  return {
    result: sha(
      out.type === 'image' ? Buffer.from(out.data, 'base64') : new TextEncoder().encode(out.text),
    ),
  };
};

/**
 * A short link: store, then draw `/d/{id}`. A refusal at either step is the answer. `link` stores
 * with `POST /link`, the source as a plain-text body and the options in the query.
 */
const viaShare =
  (key?: string, link = false) =>
  async (i: Input) => {
    const stored = link
      ? await fetch(`${base}/api/link${query(i) || '?'}&format=json`, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain', ...auth(key) },
          body: i.code,
        })
      : await post(
          '/v1/share',
          JSON.stringify({ code: i.code, type: i.type, scheme: i.scheme, scale: i.scale }),
          key,
        );
    if (!stored.ok) return image(stored);
    const { id } = await stored.json();
    const q = new URLSearchParams();
    if (i.scheme) q.set('scheme', i.scheme);
    if (i.scale) q.set('scale', String(i.scale));
    return image(await fetch(`${base}/api/d/${id}.${i.format}${q.size ? `?${q}` : ''}`));
  };

const checkout = fs.readFileSync('examples/checkout.draft', 'utf8');
const mermaid = 'flowchart LR\n  A[Start] --> B[End]\n';
// Compresses into a short URL, so the GET route reaches the source limit, not the URL limit.
const huge = checkout + '\n#' + 'x'.repeat(66 * 1024);
// Exactly at the 64 KB limit, and the same with a byte-order mark, which counts as sent.
const atLimit = checkout + '\n#' + 'x'.repeat(64 * 1024 - Buffer.byteLength(checkout) - 2);
assert.equal(Buffer.byteLength(atLimit), 64 * 1024);

/** Inputs that every transport takes, with the answer all must agree on. */
const cases: { name: string; input: Input; want: 'image' | string; share?: boolean }[] = [
  { name: 'SVG', input: { code: checkout, format: 'svg' }, want: 'image', share: true },
  { name: 'PNG', input: { code: checkout, format: 'png' }, want: 'image', share: true },
  {
    name: 'PNG dark scale 1',
    input: { code: checkout, format: 'png', scheme: 'dark', scale: 1 },
    want: 'image',
    share: true,
  },
  {
    name: 'byte-order mark',
    input: { code: '﻿' + checkout, format: 'svg' },
    want: 'image',
    share: true,
  },
  { name: 'Mermaid detected', input: { code: mermaid, format: 'svg' }, want: 'image', share: true },
  {
    name: 'Mermaid typed',
    input: { code: mermaid, format: 'svg', type: 'mermaid' },
    want: 'image',
  },
  { name: 'bad source', input: { code: 'node a "unclosed', format: 'svg' }, want: 'ERR_SOURCE' },
  { name: 'empty source', input: { code: '  \n', format: 'svg' }, want: 'ERR_SOURCE' },
  { name: 'source over 64 KB', input: { code: huge, format: 'svg' }, want: 'ERR_SOURCE' },
  { name: 'source at 64 KB', input: { code: atLimit, format: 'svg' }, want: 'image' },
  {
    name: 'byte-order mark past 64 KB',
    input: { code: '\uFEFF' + atLimit, format: 'svg' },
    want: 'ERR_SOURCE',
  },
];

const transports = {
  'GET anonymous': viaGet(),
  'GET keyed': viaGet(KEYS.rich),
  REST: viaRest(KEYS.rich),
  MCP: viaMcp(KEYS.rich),
  share: viaShare(),
  'POST /link': viaShare(undefined, true),
};
type Name = keyof typeof transports;

let checked = 0;
for (const c of cases) {
  const seen: [Name, Outcome][] = [];
  for (const [name, run] of Object.entries(transports) as [Name, (i: Input) => Promise<Outcome>][])
    if (!/share|link/.test(name) || c.share || c.want !== 'image')
      seen.push([name, await run(c.input)]);
  const results = new Set(seen.map(([, o]) => o.result));
  const statuses = new Set(seen.flatMap(([, o]) => (o.status ? [o.status] : [])));
  const table = seen.map(([n, o]) => `${n}=${o.result}/${o.status ?? '-'}`).join(', ');
  assert.equal(results.size, 1, `${c.name}: transports differ: ${table}`);
  assert.equal(statuses.size, 1, `${c.name}: statuses differ: ${table}`);
  const [result] = results;
  if (c.want === 'image') assert.match(result, /^sha:/, `${c.name}: ${table}`);
  else assert.equal(result, c.want, `${c.name}: ${table}`);
  checked += seen.length;
}
console.log(`Same answer: ${cases.length} inputs through ${checked} transport calls.`);

// A wrong key is refused before the source is read and before the cache, everywhere, also for an
// image that is already cached. A body over 256 KB is refused before it is parsed.
const warm = { code: checkout, format: 'svg' } as Input;
const refusals: [string, Outcome][] = [
  ['GET', await viaGet(BAD_KEY)(warm)],
  ['REST', await viaRest(BAD_KEY)(warm)],
  ['MCP', await image(await post('/mcp', rpcBody('render_diagram', warm), BAD_KEY))],
  ['share', await viaShare(BAD_KEY)(warm)],
  ['POST /link', await viaShare(BAD_KEY, true)(warm)],
  [
    'GET /link',
    await image(
      await fetch(`${base}/api/link?format=json&code=${encodeURIComponent(warm.code + '\n# k')}`, {
        headers: auth(BAD_KEY),
      }),
    ),
  ],
];
for (const [name, o] of refusals)
  assert.equal(o.status, 401, `wrong key over ${name}: ${o.status}`);
for (const [name, o] of refusals.filter(([n]) => n !== 'MCP'))
  assert.equal(o.result, 'ERR_AUTH', `wrong key over ${name}: ${o.result}`);
const pad = 'x'.repeat(300 * 1024);
const tooBig: [string, Outcome][] = [
  ['REST', await image(await post('/v1/render', JSON.stringify({ code: pad }), KEYS.rich))],
  ['MCP', await image(await post('/mcp', rpcBody('render_diagram', { code: pad }), KEYS.rich))],
  ['share', await image(await post('/v1/share', JSON.stringify({ code: pad })))],
  [
    'POST /link',
    await image(await fetch(`${base}/api/link?format=json`, { method: 'POST', body: pad })),
  ],
];
for (const [name, o] of tooBig)
  assert.deepEqual(o, { result: 'ERR_TOO_LARGE', status: 413 }, `300 KB body over ${name}`);
// MCP keeps its own protocol errors for a body that is not JSON-RPC.
const plain = await fetch(`${base}/mcp`, {
  method: 'POST',
  headers: {
    'Content-Type': 'text/plain',
    Accept: 'application/json, text/event-stream',
    ...auth(KEYS.rich),
  },
  body: '{}',
});
assert.equal(plain.status, 415);
const cut = await post('/mcp', '{"jsonrpc": "2.0", "id": 1, "meth', KEYS.rich);
assert.equal((await cut.json()).error?.code, -32700);
console.log(
  'Refused alike: a wrong key 401 on 6 routes, warm image too; a 300 KB body 413 on 4; MCP keeps 415 and -32700.',
);

// The links the MCP link tools return keep the options: they draw what render_diagram draws.
const scaled: Input = { code: checkout + '\n# links\n', format: 'png', scheme: 'dark', scale: 1 };
const direct = await viaRest(KEYS.rich)(scaled);
const toolText = async (name: string) => {
  const res = await post('/mcp', rpcBody(name, scaled), KEYS.rich);
  return (await res.json()).result.content[0].text as string;
};
const longUrl = await toolText('image_url');
const shortUrl = /png: (\S+)/.exec(await toolText('share_diagram'))![1];
for (const [name, link] of [
  ['image_url', longUrl],
  ['share_diagram', shortUrl],
])
  assert.equal((await image(await fetch(link))).result, direct.result, `${name}: ${link}`);
console.log('MCP link tools: image_url and share_diagram links draw the render_diagram bytes.');

// Price: a miss costs 1 credit for SVG and 2 for PNG on every paid transport; the same image again,
// by any transport, is a free hit; a source that does not draw costs nothing.
const left = async () =>
  (await (await fetch(`${base}/api/v1/balance`, { headers: auth(KEYS.rich) })).json())
    .bought as number;
const paid = { 'GET keyed': transports['GET keyed'], REST: transports.REST, MCP: transports.MCP };
const prices: string[] = [];
for (const format of ['svg', 'png'] as const)
  for (const [name, run] of Object.entries(paid)) {
    const input: Input = { code: `${checkout}\n# price ${name} ${format}\n`, format };
    let before = await left();
    assert.match((await run(input)).result, /^sha:/);
    const cost = before - (await left());
    assert.equal(cost, format === 'svg' ? 1 : 2, `${name} ${format} miss cost ${cost}`);
    // cache.put runs after the answer.
    await new Promise(r => setTimeout(r, 300));
    for (const [again, rerun] of Object.entries(paid)) {
      before = await left();
      await rerun(input);
      assert.equal(await left(), before, `${again} charged for a hit drawn by ${name}`);
    }
    before = await left();
    assert.equal((await run({ code: 'node a "unclosed', format })).result, 'ERR_SOURCE');
    assert.equal(await left(), before, `${name}: a bad source cost credits`);
    prices.push(`${name} ${format} ${cost}`);
  }
console.log(`Same price: ${prices.join(', ')}; hits and bad sources free on every transport.`);

// One page by two names is one image (#1041): no page and page=<first page> are drawn and charged
// once, whichever comes first. Another page is its own image.
const deck = (tag: string) =>
  `slide a "First"\ntext <<MD\n- One\nMD\nslide b "Second"\ntext <<MD\n- Two\nMD\n# ${tag}\n`;
for (const [name, run] of Object.entries(paid))
  for (const [first, then] of [
    [undefined, 'a'],
    ['a', undefined],
  ]) {
    const code = deck(`${name} ${first ?? 'none'}`);
    let before = await left();
    const drawn = await run({ code, format: 'svg', page: first });
    assert.equal(before - (await left()), 1, `${name}: page=${first} miss`);
    await new Promise(r => setTimeout(r, 300));
    before = await left();
    assert.equal((await run({ code, format: 'svg', page: then })).result, drawn.result);
    assert.equal(await left(), before, `${name}: page=${then} charged after page=${first}`);
    before = await left();
    assert.notEqual((await run({ code, format: 'svg', page: 'b' })).result, drawn.result);
    assert.equal(before - (await left()), 1, `${name}: page=b not charged`);
  }
console.log(
  'A deck page drawn with no page or page=<first> is charged once on every paid transport.',
);

// Diagram reports. The proof env turns them on, caps an address at 3 a day and names one admin.
const ADMIN = 'dft_cccccccccccc.proof-secret-admin-0123456789';
const TOOLS = ['get_report', 'group_reports', 'link_issue', 'list_reports', 'set_state'];
const full = (text: string) => createHash('sha256').update(text).digest('hex');
const now = new Date().toISOString();
/** An admin account with a key, and a signed-in session for it and for the `poor` account. */
const seedAdmin = (s: typeof svc) =>
  s.sql(
    `INSERT INTO accounts (id, email, grant_left, grant_month, bought, created_at) VALUES
     ('admin', 'admin@example.com', 0, '${now.slice(0, 7)}', 0, '${now}');
     INSERT INTO keys (id, account_id, hash, label, created_at) VALUES
     ('cccccccccccc', 'admin', '${full(ADMIN.split('.')[1])}', 'proof', '${now}');
     INSERT INTO sessions (id, account_id, expires_at) VALUES
     ('${full('admin-session')}', 'admin', '2999-01-01'), ('${full('poor-session')}', 'poor', '2999-01-01');`,
  );
seedAdmin(svc);

// The sign-in, account and OAuth consent forms read their body under the same 256 KB limit as every
// other route: a 300 KB form is a 413 before any field is read. Each is a same-origin POST.
const formRefusals = await Promise.all(
  [
    ['/login', ''],
    ['/auth/verify', ''],
    ['/account/keys', 'dft_session=poor-session'],
    ['/account/buy', 'dft_session=poor-session'],
    ['/authorize', 'dft_session=poor-session'],
  ].map(async ([route, session]) => {
    const res = await fetch(`${base}${route}`, {
      method: 'POST',
      headers: {
        Origin: base,
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(session ? { Cookie: session } : {}),
      },
      body: `email=${'x'.repeat(300 * 1024)}`,
      redirect: 'manual',
    });
    return `${route} ${res.status}`;
  }),
);
assert.deepEqual(
  formRefusals,
  ['/login', '/auth/verify', '/account/keys', '/account/buy', '/authorize'].map(r => `${r} 413`),
);
assert.equal(
  (
    await fetch(`${base}/login`, {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'email=not-an-address',
    })
  ).status,
  400,
  'a small form still reads',
);
console.log(
  `Forms: a 300 KB body is a 413 on ${formRefusals.length} routes; a small form still reads.`,
);

// Each report holds words nothing else sends, so a search of what the service keeps finds them.
const report = (over: object = {}) => ({
  source: `${checkout}\n# quillsource\n`,
  marks: [
    { kind: 'rect', x: 40, y: 40, w: 220, h: 90 },
    { kind: 'arrow', x1: 400, y1: 200, x2: 270, y2: 90 },
    { kind: 'text', x: 410, y: 214, text: '</text><script>quillmark here $& </script>' },
  ],
  note: 'The boxes <script>alert(1)</script> overlap quillnote',
  version: '0.0.1',
  layout: 'same',
  // The sender's editor drew `web` far from where a fresh draw puts it.
  drawn: { by: 'editor', boxes: { web: [5000, 5000, 120, 40] }, lines: {}, labels: {} },
  ...over,
});
const send = async (body: object | string) => {
  const res = await post('/v1/reports', typeof body === 'string' ? body : JSON.stringify(body));
  return { status: res.status, body: (await res.json()) as { id?: string; error?: unknown } };
};
const stored = () => svc.sql(`SELECT count(*) AS n FROM reports`)[0].n;
const status = async (at: string) =>
  (await (await fetch(`${at}/api/v1/reports/status`)).json()) as { enabled: boolean };

assert.deepEqual(await status(base), { enabled: true });
const first = await send(report());
assert.equal(first.status, 201, JSON.stringify(first.body));
const kept = svc.sql(`SELECT * FROM reports`)[0] as unknown as Record<string, string>;
assert.equal(kept.id, first.body.id);
assert.equal(kept.source, report().source);
assert.deepEqual(JSON.parse(kept.marks), report().marks);
assert.deepEqual(JSON.parse(kept.drawn), report().drawn);
assert.deepEqual([kept.state, kept.layout], ['new', 'same']);
assert.equal(svc.sql(`SELECT count(*) AS n FROM report_causes`)[0].n, 0);
assert.match(kept.ip_hash, /^[0-9a-f]{16}$/);

const refused: [string, object | string, number][] = [
  ['not JSON', '{', 400],
  ['a note over 2,000 characters', report({ note: 'n'.repeat(2001) }), 400],
  ['101 marks', report({ marks: Array(101).fill(report().marks[0]) }), 400],
  ['a source that does not compile', report({ source: 'node a "quillbroken' }), 400],
  ['a Mermaid source', report({ source: mermaid }), 400],
  ['a source over 64 KB', report({ source: huge }), 400],
  ['a body over 256 KB', report({ note: pad }), 413],
  [
    'a drawing from an unknown path',
    report({ drawn: { by: 'figma', boxes: {}, lines: {}, labels: {} } }),
    400,
  ],
  [
    'a drawn box of three numbers',
    report({ drawn: { by: 'cli', boxes: { a: [1, 2, 3] }, lines: {}, labels: {} } }),
    400,
  ],
];
for (const [name, body, want] of refused) {
  const got = await send(body);
  assert.equal(got.status, want, `${name}: ${JSON.stringify(got)}`);
  assert.equal(typeof got.body.error, 'string', `${name}: ${JSON.stringify(got)}`);
}
assert.equal(stored(), 1);

// Parallel posts can't pass the cap, and a report over 24 hours old no longer counts.
const burst = await Promise.all(
  Array.from({ length: 6 }, (_, i) => send(report({ marks: [], note: `seeded ${i}` }))),
);
assert.deepEqual(burst.map(r => r.status).sort(), [201, 201, 429, 429, 429, 429]);
assert.equal(stored(), 3);
assert.match(String((await send(report())).body.error), /limit of 3 reports/);
svc.sql(
  `UPDATE reports SET created = '${new Date(Date.now() - 25 * 3600_000).toISOString()}' WHERE id = '${first.body.id}'`,
);
assert.equal((await send(report({ marks: [], note: 'after a day' }))).status, 201);
assert.equal((await send(report())).status, 429);
console.log(
  `Reports: one stored as sent; ${refused.length} bad posts refused (400, 413); 6 parallel posts left exactly 3 in the day, then 429.`,
);

interface ToolReply {
  isError?: boolean;
  content: { type: string; text?: string; data?: string }[];
  tools: { name: string }[];
}
const mcp = async (key: string, method: string, params: object = {}) => {
  const res = await post(
    '/mcp',
    JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    key,
  );
  return {
    status: res.status,
    result: ((await res.json()) as { result?: ToolReply }).result!,
  };
};
const listed = async (key: string) =>
  (await mcp(key, 'tools/list')).result.tools
    .map(t => t.name)
    .filter(name => TOOLS.includes(name))
    .sort();
const page = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { headers, redirect: 'manual' });
const cookie = (session: string) => ({ Cookie: `dft_session=${session}` });

assert.deepEqual(await listed(KEYS.rich), []);
assert.deepEqual(await listed(ADMIN), TOOLS);
const args = { id: first.body.id, report_ids: [first.body.id], title: 't', state: 'fixed' };
for (const name of TOOLS) {
  const got = await mcp(KEYS.rich, 'tools/call', { name, arguments: args });
  assert.equal(got.status, 403, `a non-admin key calling ${name}: ${got.status}`);
}
assert.equal(svc.sql(`SELECT count(*) AS n FROM reports WHERE state != 'new'`)[0].n, 0);
const one = `/account/reports/${first.body.id}`;
assert.equal((await page('/account/reports?page=Infinity', auth(ADMIN))).status, 200);
for (const path of ['/account/reports', one]) {
  assert.equal((await page(path)).status, 303, `signed out: ${path}`);
  assert.equal((await page(path, auth(KEYS.rich))).status, 403, `non-admin key: ${path}`);
  assert.equal((await page(path, cookie('poor-session'))).status, 403, `non-admin: ${path}`);
  assert.equal((await page(path, auth(BAD_KEY))).status, 401, `wrong key: ${path}`);
  assert.equal((await page(path, auth(ADMIN))).status, 200, `admin key: ${path}`);
  assert.equal((await page(path, cookie('admin-session'))).status, 200, `admin: ${path}`);
}
assert.match(await (await page('/account', cookie('admin-session'))).text(), /account\/reports/);
assert.doesNotMatch(
  await (await page('/account', cookie('poor-session'))).text(),
  /account\/reports/,
);
console.log(
  'Admins only: a non-admin key sees no report tool and gets 403 calling each; the pages give 403 to a non-admin key or session.',
);

const call = async (name: string, args: object) => {
  const { result } = await mcp(ADMIN, 'tools/call', { name, arguments: args });
  return result;
};
const said = async (name: string, args: object) => {
  const result = await call(name, args);
  const text = result.content.find(c => c.type === 'text')!.text!;
  assert.ok(!result.isError, `${name}: ${text}`);
  return JSON.parse(text);
};
const fails = async (name: string, args: object, why: RegExp) => {
  const result = await call(name, args);
  assert.ok(result.isError, `${name} ${JSON.stringify(args)}`);
  assert.match(result.content[0].text!, why);
};

const list = await said('list_reports', { state: 'new' });
assert.equal(list.total, 4);
assert.equal(list.counts.new, 4);
assert.ok(!JSON.stringify(list).includes(kept.ip_hash), 'the address hash stays in the table');
const ids = list.reports.map((r: { id: string }) => r.id) as string[];
const bare = ids.find(id => id !== first.body.id)!;
const picture = async (id: string) => {
  const { content } = await call('get_report', { id });
  assert.equal(content[0].type, 'image', content[0].text);
  const png = Buffer.from(content[0].data!, 'base64');
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  return { png, details: JSON.parse(content[1].text!) };
};
const marked = await picture(first.body.id!);
assert.equal(marked.details.source, report().source);
assert.equal(marked.details.sent_from_version, '0.0.1');
assert.ok(marked.details.drawn_with);
assert.deepEqual(marked.details.marks, report().marks);
assert.equal(marked.details.sender_drawing.by, 'editor');
assert.ok(marked.details.sender_drawing.differs_from_this_draw.includes('web'));
assert.deepEqual(marked.details.sender_drawing.sent.web, { box: [5000, 5000, 120, 40] });
assert.ok(!marked.png.equals((await picture(bare)).png), 'the marks are drawn on the PNG');
if (process.env.PROOF_OUT) fs.writeFileSync(`${process.env.PROOF_OUT}/get-report.png`, marked.png);

await fails('group_reports', { report_ids: [ids[0], '000000000000'], title: 'x' }, /No report/);
await fails('group_reports', { report_ids: [ids[0]] }, /not both/);
assert.equal((await said('list_reports', {})).causes.length, 0);
const cause = await said('group_reports', {
  report_ids: [first.body.id, bare],
  title: 'Boxes overlap <b>in</b> checkout',
});
assert.equal(cause.added, 2);
const issue = 'https://github.com/byronwall/draftably/issues/1';
await fails('link_issue', { cause: cause.id, url: 'javascript:alert(1)' }, /https/);
await said('link_issue', { cause: cause.id, url: issue });

const html = async (path: string) => (await page(path, cookie('admin-session'))).text();
assert.match(await html(one), /Sender&#39;s drawing|Sender's drawing/);
assert.match(await html(one), /elsewhere \(dashed blue\): [^<]*web/);
const all = await html('/account/reports');
assert.ok(all.includes('Boxes overlap &lt;b&gt;in&lt;/b&gt; checkout'), 'the cause, escaped');
assert.ok(all.includes(`href="${issue}"`));
assert.ok(!all.includes('<script>alert'), 'a note never runs');
assert.equal((await html(`/account/reports?cause=${cause.id}`)).split(`href="${one}"`).length, 2);
const view = await html(one);
assert.ok(
  view.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !view.includes('<script>alert'),
);
assert.ok(view.includes(issue) && view.includes('0.0.1'));
const src = /<img src="data:image\/svg\+xml;charset=utf-8,([^"]+)"/.exec(view);
const svg = decodeURIComponent(src![1]);
assert.ok(svg.includes('<g class="report-marks">') && !svg.includes('<script'));
if (process.env.PROOF_OUT) {
  fs.writeFileSync(`${process.env.PROOF_OUT}/admin-list.html`, all);
  fs.writeFileSync(`${process.env.PROOF_OUT}/admin-report.html`, view);
}

const states = () =>
  svc.sql(`SELECT state, count(*) AS n FROM reports GROUP BY state ORDER BY state`);
await call('set_state', { cause: cause.id, state: 'fixed' });
assert.deepEqual(states(), [
  { state: 'fixed', n: 2 },
  { state: 'new', n: 2 },
]);
await call('set_state', { report: bare, state: 'new' });
assert.equal(svc.sql(`SELECT count(*) AS n FROM report_causes WHERE report = '${bare}'`)[0].n, 0);
await fails('set_state', { report: bare, state: 'grouped' }, /no cause/);
await fails('set_state', { cause: cause.id, state: 'new' }, /cause is/);
await fails('get_report', { id: '000000000000' }, /No report/);

// A report may name two problems: it is in two causes, and fixed only when both are.
const second = await said('group_reports', { report_ids: [first.body.id], title: 'Arrow detours' });
assert.equal(second.added, 1);
assert.equal(
  (await said('group_reports', { report_ids: [first.body.id], cause: second.id })).added,
  0,
  'a repeat adds nothing',
);
const both = (await picture(first.body.id!)).details;
assert.deepEqual(
  both.causes.map((c: { id: string }) => c.id),
  [cause.id, second.id],
  'grouping adds a cause and keeps the first',
);
assert.equal(both.state, 'grouped', 'a new open cause reopens a fixed report');
const inSecond = (await said('list_reports', { cause: second.id })).reports;
assert.deepEqual(
  inSecond.map((r: { id: string; causes: string[] }) => [r.id, r.causes]),
  [[first.body.id, [cause.id, second.id]]],
  'list_reports shows every cause of a report, and filters by any of them',
);
// The CLI does the same over HTTP with the admin key, and an ordinary key finds no tool.
const cli = (key: string, ...args: string[]) =>
  spawnSync(process.execPath, ['scripts/draftably.mjs', 'reports', ...args], {
    encoding: 'utf8',
    env: { ...process.env, DRAFTABLY_API: base, DRAFTABLY_API_KEY: key },
  });
const table = cli(ADMIN, 'list');
assert.equal(table.status, 0, table.stderr);
assert.ok(table.stdout.includes(first.body.id!) && table.stdout.includes('Arrow detours'));
const viaCli = JSON.parse(
  execFileSync(
    process.execPath,
    ['scripts/draftably.mjs', 'reports', 'group', bare, '--title', 'From the CLI'],
    {
      encoding: 'utf8',
      env: { ...process.env, DRAFTABLY_API: base, DRAFTABLY_API_KEY: ADMIN },
    },
  ),
);
assert.equal(viaCli.added, 1);
assert.match(cli(ADMIN, 'state', '--cause', viaCli.id, 'fixed').stdout, /1 fixed/);
const cliPng = `${fs.mkdtempSync(`${os.tmpdir()}/report-`)}/cli-report.png`;
const shown = cli(ADMIN, 'show', bare, '--png', cliPng);
assert.equal(shown.status, 0, shown.stderr);
assert.deepEqual(
  JSON.parse(shown.stdout).causes.map((c: { id: string }) => c.id),
  [viaCli.id],
);
assert.ok(fs.readFileSync(cliPng).subarray(1, 4).toString() === 'PNG');
const refusedKey = cli(KEYS.rich, 'list');
assert.equal(refusedKey.status, 1);
assert.match(refusedKey.stderr, /not an admin key/);
await call('set_state', { report: bare, state: 'new' });

const twice = await html(one);
assert.ok(twice.includes('Boxes overlap &lt;b&gt;') && twice.includes('Arrow detours'));
await fails('set_state', { report: first.body.id, state: 'fixed' }, new RegExp(second.id));
await call('set_state', { cause: cause.id, state: 'fixed' });
assert.equal((await picture(first.body.id!)).details.state, 'grouped', 'one open cause is enough');
const closing = await call('set_state', { cause: second.id, state: 'fixed' });
assert.match(closing.content[0].text!, /1 fixed/);
assert.equal((await picture(first.body.id!)).details.state, 'fixed');
const again = await said('group_reports', { report_ids: [first.body.id], cause: second.id });
assert.equal(again.added, 0);
assert.equal(
  (await picture(first.body.id!)).details.state,
  'fixed',
  'giving a fixed report a cause it has leaves it fixed (#901)',
);
await call('set_state', { report: first.body.id, state: 'new' });
assert.equal(
  svc.sql(`SELECT count(*) AS n FROM report_causes WHERE report = '${first.body.id}'`)[0].n,
  0,
  'a report set to new leaves all its causes',
);

// A source this version no longer draws still reads, with why.
svc.sql(`UPDATE reports SET source = 'node a "unclosed' WHERE id = '${bare}'`);
const old = await call('get_report', { id: bare });
assert.equal(old.content.length, 1);
assert.ok(JSON.parse(old.content[0].text!).draw_error);
assert.match(await html(`/account/reports/${bare}`), /does not draw this source/);
console.log(
  'Triage: list, PNG with marks, 2 reports into 1 cause, issue linked and shown on the page, states set; an undrawable report still reads.',
);

// Migration 0009 runs before the new Worker starts, so for a few seconds the old Worker still writes
// `reports.cause` alone: group_reports sets it, a report set to new clears it. These are its two
// statements. The new Worker reads only report_causes, which the triggers in 0009 keep in step.
svc.sql(`INSERT INTO causes (id, title) VALUES ('oldcause', 'From the old Worker')`);
svc.sql(`UPDATE reports SET cause = 'oldcause', state = 'grouped' WHERE id = '${bare}'`);
const grouped = await said('list_reports', { cause: 'oldcause' });
assert.deepEqual(
  grouped.reports.map((r: { id: string; state: string; causes: string[] }) => [
    r.id,
    r.state,
    r.causes,
  ]),
  [[bare, 'grouped', ['oldcause']]],
  'a group by the old Worker shows',
);
svc.sql(`UPDATE reports SET state = 'new', cause = NULL WHERE id = '${bare}'`);
assert.equal(
  (await said('list_reports', { cause: 'oldcause' })).total,
  0,
  'a reset by the old Worker shows',
);
svc.sql(`DELETE FROM causes WHERE id = 'oldcause'`);
console.log(
  'Deploy window: the old Worker grouping a report, then resetting it, reads the same through the new Worker.',
);

// Deleting a report must delete its text: the call history keeps a report tool's ids and sizes.
// The rows are written after each answer.
await new Promise(r => setTimeout(r, 1000));
const history = svc.sql(`SELECT tool, args, result FROM mcp_calls`) as unknown as Record<
  string,
  string
>[];
for (const name of ['get_report', 'list_reports'])
  assert.ok(
    history.some(c => c.tool === name),
    `${name} calls are kept`,
  );
assert.ok(
  history.some(c => c.tool === 'get_report' && c.args.includes(first.body.id!)),
  'the id is kept',
);
const text = JSON.stringify(history);
for (const words of ['quillnote', 'quillmark', 'quillsource', 'Boxes overlap'])
  assert.ok(!text.includes(words), `mcp_calls holds ${words}`);
console.log(`History: ${history.length} MCP calls kept, none with a report's text.`);

// Triage re-lists a state after each group. Grouping takes a page out of `new`, so an offset would
// skip the rest: the tool takes none.
const many = Array.from({ length: 51 }, (_, i) => {
  const id = i.toString(16).padStart(12, '0');
  return `('${id}', '2026-01-01T00:00:${String(i).padStart(2, '0')}', 'node a', '[]', '', 'v', 'same', 'x')`;
});
svc.sql(`DELETE FROM reports`);
svc.sql(
  `INSERT INTO reports (id, created, source, marks, note, version, layout, ip_hash) VALUES ${many.join()}`,
);
const newest = await said('list_reports', { state: 'new' });
assert.deepEqual([newest.reports.length, newest.total], [50, 51]);
await said('group_reports', {
  report_ids: newest.reports.map((r: { id: string }) => r.id),
  title: 'first page',
});
const rest = await said('list_reports', { state: 'new', offset: 50 });
assert.deepEqual(
  rest.reports.map((r: { id: string }) => r.id),
  ['000000000000'],
  'listing new again gives the rest, whatever offset is sent',
);
console.log('Paging: 51 new reports; after the first 50 are grouped, listing new gives the last.');

// The service log names a report by id and size, never by its text, stored or refused.
assert.ok(svc.out.log.includes(`report: '${first.body.id}'`), 'the log names a stored report');
for (const words of ['quillnote', 'quillmark', 'quillsource', 'quillbroken'])
  assert.ok(!svc.out.log.includes(words), `the service log holds ${words}`);
console.log('Log: it names a stored report by id and holds no report text.');
svc.stop();

const off = await startService('.wrangler/proof-boundary-off', { REPORTS: 'off' });
seedAdmin(off);
assert.deepEqual(await status(off.base), { enabled: false });
const offPost = await fetch(`${off.base}/api/v1/reports`, {
  method: 'POST',
  body: JSON.stringify(report()),
});
assert.equal(offPost.status, 404);
assert.equal(off.sql(`SELECT count(*) AS n FROM reports`)[0].n, 0);
for (const path of ['/account/reports', one])
  assert.equal((await fetch(`${off.base}${path}`, { headers: auth(ADMIN) })).status, 404);
const offRpc = (method: string, params: object = {}) =>
  fetch(`${off.base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...auth(ADMIN),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
const offTools = await offRpc('tools/list');
const offNames = ((await offTools.json()) as { result: ToolReply }).result.tools.map(t => t.name);
assert.ok(offNames.includes('render_diagram') && !offNames.some(n => TOOLS.includes(n)));
// An admin who calls one by name anyway gets "not found", and a stored report stays unread.
const hidden = 'aaaaaaaaaaaa';
off.sql(
  `INSERT INTO reports (id, created, source, marks, note, version, layout, ip_hash)
   VALUES ('${hidden}', '2026-01-01', 'node a', '[]', 'quilloff', 'v', 'same', 'x')`,
);
const named = { id: hidden, report: hidden, report_ids: [hidden], title: 't', state: 'fixed' };
for (const name of TOOLS) {
  const reply = await (await offRpc('tools/call', { name, arguments: named })).text();
  assert.match(reply, new RegExp(`Tool ${name} not found`));
  assert.ok(!reply.includes('quilloff'), `${name} read a report while off`);
}
assert.equal(off.sql(`SELECT count(*) AS n FROM reports WHERE state = 'new'`)[0].n, 1);
console.log(
  'REPORTS=off: status false, POST and pages 404, report tools neither listed nor found.',
);

off.stop();
