/**
 * The built site (`dist-site`) over HTTP, the way the site Worker serves it: a file by path, a
 * folder's index.html, or 404.html with a 404. With `api`, `/api/*` and `/mcp` go to the render
 * service there, as site/worker.ts sends them on draftably.dev.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.wasm': 'application/wasm',
};

async function forward(req, res, api) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const headers = {};
  for (const name of ['content-type', 'accept', 'authorization'])
    if (req.headers[name]) headers[name] = req.headers[name];
  try {
    const answer = await fetch(api + req.url, {
      method: req.method,
      headers,
      ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    });
    res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? '' });
    res.end(Buffer.from(await answer.arrayBuffer()));
  } catch (error) {
    res.writeHead(502).end(String(error));
  }
}

/** Serve `dist` under `base` on a free port. Resolves the site's URL and how to stop it. */
export async function serveSite(dist, base, api) {
  const server = http.createServer((req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://site').pathname);
    if (api && /^\/(api\/|mcp$)/.test(route)) return void forward(req, res, api);
    const send = (file, status = 200) => {
      res.writeHead(status, { 'content-type': TYPES[path.extname(file)] ?? 'text/plain' });
      fs.createReadStream(file).pipe(res);
    };
    const local = path.join(dist, route.slice(base.length - 1));
    const file = [local, path.join(local, 'index.html'), `${local}.html`].find(
      f => route.startsWith(base) && fs.existsSync(f) && fs.statSync(f).isFile(),
    );
    send(file ?? path.join(dist, '404.html'), file ? 200 : 404);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    url: `${origin}${base}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
