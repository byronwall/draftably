import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { EXAMPLES } from '../src/model/examples';
import { createWorkspace, type Workspace } from '../src/server/workspace';

describe('examples', () => {
  it('bundles every examples/*.draft file', () => {
    const files = fs
      .readdirSync(path.join(__dirname, '../examples'))
      .filter(f => f.endsWith('.draft'));
    expect(EXAMPLES.map(e => e.id).sort()).toEqual(files.map(f => f.replace('.draft', '')).sort());
  });

  it('compiles each example without errors and describes it', async () => {
    for (const example of EXAMPLES) {
      const scene = await compile(example.source);
      expect(
        scene.diagnostics.filter(d => d.level === 'error'),
        example.id,
      ).toEqual([]);
      expect(example.title, example.id).not.toBe(example.id);
      expect(example.summary, example.id).not.toBe('');
    }
  });

  it('covers flat diagrams through deep nesting', () => {
    const depths = new Set(EXAMPLES.map(e => e.depth));
    for (const depth of [0, 1, 2, 3]) expect(depths.has(depth), `depth ${depth}`).toBe(true);
    expect(Math.max(...depths)).toBeGreaterThanOrEqual(5);
  });
});

describe('workspace server', () => {
  let root: string, workspace: Workspace, server: http.Server, base: string;

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-workspace-'));
    fs.mkdirSync(path.join(root, 'docs'));
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.writeFileSync(path.join(root, 'docs/flow.draft'), 'diagram "Flow" version=1\nnode a "A"\n');
    fs.writeFileSync(path.join(root, 'node_modules/skip.draft'), 'node a "A"\n');
    workspace = createWorkspace(root);
    server = http.createServer((req, res) => {
      if (!workspace.handle(req, res)) res.writeHead(404).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => {
    workspace.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const create = (body: unknown) =>
    fetch(`${base}/api/workspace/files`, { method: 'POST', body: JSON.stringify(body) });

  it('lists diagrams with titles and skips dependency folders', async () => {
    const info = await (await fetch(`${base}/api/workspace`)).json();
    expect(info.files.map((f: { path: string; title: string }) => [f.path, f.title])).toEqual([
      ['docs/flow.draft', 'Flow'],
    ]);
  });

  it('serves one file session per ?file=', async () => {
    const res = await fetch(`${base}/api/session?file=docs/flow.draft`);
    expect(res.status).toBe(200);
    expect((await res.json()).source).toContain('node a');
    expect((await fetch(`${base}/api/session?file=missing.draft`)).status).toBe(404);
  });

  it('#971: sends a save to every other editor of the file, and not back to the saver', async () => {
    fs.writeFileSync(path.join(root, 'docs/tabs.draft'), 'diagram "Tabs" version=1\nnode a "A"\n');
    const q = '?file=docs/tabs.draft';
    // Two editor tabs on one file, each on its own event stream.
    const heard: Record<string, string> = { a: '', b: '' };
    const streams = await Promise.all(
      ['a', 'b'].map(
        id =>
          new Promise<http.ClientRequest>(resolve => {
            const req = http.get(`${base}/api/events${q}&client=${id}`, res => {
              res.setEncoding('utf8');
              res.on('data', chunk => (heard[id] += chunk));
              resolve(req);
            });
          }),
      ),
    );
    const { revision } = await (await fetch(`${base}/api/session${q}`)).json();
    const source = 'diagram "Tabs" version=1\nnode a "Saved in tab a"\n';
    const put = await fetch(`${base}/api/source${q}&client=a`, {
      method: 'PUT',
      body: JSON.stringify({ source, base: revision }),
    });
    expect(put.status).toBe(200);
    const saved = (await put.json()).revision;
    // Longer than the file watcher's 40 ms, so a late watcher event would show too.
    await new Promise(r => setTimeout(r, 300));
    for (const s of streams) s.destroy();
    const events = (id: string) =>
      [...heard[id].matchAll(/event: source\ndata: (.*)\n/g)].map(m => JSON.parse(m[1]));
    expect(events('b').map(e => [e.revision, e.source])).toEqual([[saved, source]]);
    expect(events('a')).toEqual([]);
  });

  it('creates new files and refuses to overwrite or leave the folder', async () => {
    const source = 'diagram "New" version=1\nnode start "Start"\n';
    const made = await create({ path: 'new/one.draft', source });
    expect(made.status).toBe(201);
    expect(fs.readFileSync(path.join(root, 'new/one.draft'), 'utf8')).toBe(source);
    expect((await create({ path: 'new/one.draft', source })).status).toBe(409);
    expect((await create({ path: '../escape.draft', source })).status).toBe(400);
    expect((await create({ path: 'notes.txt', source })).status).toBe(400);
    expect((await create({ path: 'bad.draft', source: 'node' })).status).toBe(422);
    expect((await fetch(`${base}/api/session?file=../escape.draft`)).status).toBe(404);
  });

  it('exports a PDF with the same images as the CLI (break-it C19)', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    fs.writeFileSync(path.join(root, 'docs/pic.png'), png);
    fs.writeFileSync(
      path.join(root, 'docs/poster.draft'),
      'slide s "Pictures"\nimage a src="pic.png" alt="A picture"\n',
    );
    const res = await fetch(`${base}/api/workspace/pdf`, {
      method: 'POST',
      body: JSON.stringify({ files: ['docs/poster.draft'] }),
    });
    expect(res.status).toBe(200);
    const images = (bytes: Uint8Array) =>
      Buffer.from(bytes)
        .toString('latin1')
        .match(/\/Subtype\s*\/Image/g)?.length ?? 0;
    const { buildPdf, pdfInputs } = await import('../src/cli/pdf');
    const cli = await buildPdf(pdfInputs([path.join(root, 'docs/poster.draft')]));
    expect(images(cli.bytes)).toBeGreaterThan(0);
    expect(images(new Uint8Array(await res.arrayBuffer()))).toBe(images(cli.bytes));
  });

  it('draws thumbnails without fonts, revalidates them, and refuses broken files', async () => {
    const url = `${base}/api/workspace/thumbnail?file=docs/flow.draft`;
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    const svg = await res.text();
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('@font-face');
    const etag = res.headers.get('etag')!;
    expect((await fetch(url, { headers: { 'if-none-match': etag } })).status).toBe(304);

    fs.writeFileSync(path.join(root, 'docs/broken.draft'), 'diagram "Broken" version=1\nnode\n');
    expect((await fetch(`${base}/api/workspace/thumbnail?file=docs/broken.draft`)).status).toBe(
      422,
    );
    // A half-written line (an open quote) fails while the source is read: still a 422, and the
    // server answers the next request (break-it C9).
    fs.writeFileSync(path.join(root, 'docs/half.draft'), 'node a "A');
    expect((await fetch(`${base}/api/workspace/thumbnail?file=docs/half.draft`)).status).toBe(422);
    expect((await fetch(`${base}/api/workspace/thumbnail?file=docs/flow.draft`)).status).toBe(200);
    expect((await fetch(`${base}/api/workspace/thumbnail?file=../escape.draft`)).status).toBe(404);
  });
});
