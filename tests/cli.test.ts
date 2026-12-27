import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli/main';
import { embedSvgSource, readImageSource, readSvgSource } from '../src/model/embed';

const copied = vi.fn(async (..._args: unknown[]) => ({ w: 1, h: 1 }));
vi.mock('../src/cli/png', async original => ({
  ...(await original<typeof import('../src/cli/png')>()),
  copyToClipboard: (...args: unknown[]) => copied(...args),
}));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draftably-cli-'));
afterEach(() => vi.restoreAllMocks());

/** Run the CLI and return everything it printed, and its exit code. */
async function run(...argv: string[]) {
  let out = '';
  const keep = (...parts: unknown[]) => void (out += parts.join(' ') + '\n');
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  return { code: await main(argv), out };
}

const write = (name: string, text: string) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

const good = write(
    'set/good.draft',
    'diagram "Good" version=1\nnode a "A"\nnode b "B"\nedge e a -> b\n',
  ),
  bad = write('set/bad.draft', 'diagram "Bad" version=1\nnode a "A"\nedge e a -> zz\n');

describe('cli', () => {
  it('counts only visible captions and separates badges from page titles', async () => {
    const read = async (id: string) =>
      JSON.parse(
        (
          await run(
            'inspect',
            'examples/slides/' + id,
            '--at-width',
            '360',
            '--min-text',
            '8',
            '--json',
          )
        ).out,
      ).readability;
    expect((await read('card.draft')).text).not.toContainEqual(
      expect.objectContaining({ role: 'caption' }),
    );
    const floor = await read('floor.draft');
    expect(floor.belowMinimum).toEqual([expect.objectContaining({ role: 'caption', px: 3.75 })]);
    expect(floor.text).toContainEqual(expect.objectContaining({ role: 'title', px: 10.5 }));
    const numbers = await read('deck.draft#numbers');
    const failed = (t: { block: string }) => t.block === 'failed';
    const delta = { block: 'failed', role: 'stat-delta', px: 7.5 };
    expect(numbers.text.filter(failed)).toEqual(
      expect.arrayContaining([
        { block: 'failed', role: 'stat-value', px: 36 },
        delta,
        { block: 'failed', role: 'stat-label', px: 10.5 },
      ]),
    );
    expect(numbers.belowMinimum.filter(failed)).toEqual([delta]);
    for (const n of [1, 2]) expect((await read('deck.draft#refunds@' + n)).step).toBe(n);
    const step = await read('why.draft#why@1');
    expect(step.step).toBe(1);
    // The nested diagram has a 1:1 viewport and 32 px nodes on a 1920 px slide.
    expect(step.text).toContainEqual(
      expect.objectContaining({ role: 'node', px: (32 * 360) / 1920 }),
    );
    expect(step.text).toContainEqual(expect.objectContaining({ role: 'badge' }));
  });
  it('separates the height of a column from its last block', async () => {
    const file = write(
      'column.draft',
      [
        'deck "Stack"',
        'page 1200x1500',
        'config fit=strict',
        'slide s "Stack"',
        'layout s column',
        ...[1, 2, 3].flatMap(i => ['text b' + i + ' <<MD', ...Array(8).fill('- Text'), 'MD']),
      ].join('\n'),
    );
    const { blocks, fit } = JSON.parse((await run('inspect', file, '--try-layouts', '--json')).out);
    const [column] = fit.trials[0].overflow;
    expect(column.scope).toBe('stack');
    expect(column.block.id).toBe('b3');
    expect(Math.round(column.block.required)).toBe(blocks[2].h);
    expect(column.block.required - column.block.available).toBeCloseTo(column.px);
    expect(column.required).toBeGreaterThan(2 * blocks[2].h);
  });
  it('fails inspect on a slide that check rejects, and passes the deck’s other slides', async () => {
    // Fits the page, but only at a body size under the deck's, which strict fit refuses (#1192).
    const points = (n: number) =>
      Array.from({ length: n }, (_, i) => `- Point ${i + 1} of the list on this slide`).join('\n');
    const deck = write(
      'strict.draft',
      [
        'deck "Strict"',
        'config fit=strict',
        ...[1, 2, 3].flatMap(i => [`slide s${i} "Short"`, 'text <<MD', points(2), 'MD']),
        'slide long "Long"',
        'text <<MD',
        points(14),
        'MD',
      ].join('\n'),
    );
    const check = await run('check', deck);
    expect(check.code).toBe(1);
    expect(check.out).toContain('Slide long fits only at body');
    const long = await run('inspect', `${deck}#long`, '--json');
    expect(long.code).toBe(1);
    const [error] = JSON.parse(long.out).errors;
    expect(error).toMatchObject({ code: 'overflow', ids: ['long'] });
    expect(check.out).toContain(error.message);
    const short = await run('inspect', `${deck}#s1`, '--json');
    expect(short.code).toBe(0);
    expect(JSON.parse(short.out).errors).toBeUndefined();
    // A drawing of the slide is still written, with the error beside it.
    const png = path.join(dir, 'long.png'),
      drawn = await run('inspect', `${deck}#long`, '--png', png);
    expect(drawn.code).toBe(0);
    expect(drawn.out).toContain(error.message);
    expect(fs.existsSync(png)).toBe(true);
  });
  it('tests alternative arrangements without changing source or treating exported overflow as a fit', async () => {
    const source = [
      'deck "Steps"',
      'page 1200x1500',
      'config fit=strict',
      'slide walk "Steps"',
      'layout walk row',
      'text intro <<MD',
      'Start here',
      'MD',
      'node a "Client"',
      'node b "Server"',
      'edge send a -> b "send"',
      'layout walk.diagram sequence',
      ...Array.from({ length: 8 }, (_, i) => 'stat s' + i + ' "42" "things"'),
      'order walk intro walk.diagram',
      'build by=block',
    ].join('\n');
    const file = write('steps.draft', source);
    const fit = JSON.parse((await run('inspect', file, '--try-layouts', '--json')).out).fit;
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    expect(fit.fits).toBe(false);
    expect(fit.suggestion.removeLines).toEqual([5]);
    const overflow = fit.trials[0].overflow.find((o: { id: string }) => o.id === 'intro');
    expect(overflow.side).toBe('wide');
    expect(overflow.required).toBeGreaterThan(overflow.available);
    expect(overflow.required - overflow.available).toBeCloseTo(overflow.px);
    const changed =
      source
        .split('\n')
        .filter((_, i) => !fit.suggestion.removeLines.includes(i + 1))
        .join('\n') +
      '\n' +
      (fit.suggestion.append ?? '');
    const replay = write('proposed.draft', changed);
    expect((await run('check', replay)).code).toBe(0);
    let svg = '';
    vi.spyOn(process.stdout, 'write').mockImplementation(chunk => {
      svg += String(chunk);
      return true;
    });
    await run('inspect', replay, '--svg', '--no-source');
    expect(svg).toContain('sequence-panel');
    svg = '';
    await run('inspect', replay + '#walk@1', '--svg', '--no-source');
    expect(svg).toContain('Start here');
    expect(JSON.parse((await run('inspect', replay, '--try-layouts', '--json')).out).fit.fits).toBe(
      true,
    );
  });
  it('reports the exported type at the display width even without a body block', async () => {
    const deck = write(
      'amount.draft',
      'deck "Loan"\npage 1200x1500\nslide due "Price"\nstat fee "38" "tokens due"\n',
    );
    let svg = '';
    vi.spyOn(process.stdout, 'write').mockImplementation(chunk => {
      svg += String(chunk);
      return true;
    });
    expect((await run('inspect', deck, '--svg', '--no-source')).code).toBe(0);
    const sizes = Array.from(svg.matchAll(/<text [^>]*font-size="([0-9.]+)"/g), m => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(1);
    const { out } = await run('inspect', deck, '--at-width', '360', '--min-text', '100', '--json');
    const report = JSON.parse(out).readability;
    expect(report.smallest).toBeCloseTo((Math.min(...sizes) * 360) / 1200);
    expect(report.belowMinimum).toContainEqual(
      expect.objectContaining({ block: 'fee', role: 'stat-label' }),
    );
    expect(report.text).toContainEqual(
      expect.objectContaining({ block: 'fee', role: 'stat-value' }),
    );
    expect((await run('inspect', deck, '--at-width', '0')).code).toBe(1);
  });
  it('refuses a deck in compare and vary, and copies a deck page with --clipboard', async () => {
    const deck = write(
      'deck/deck.draft',
      'deck "D"\nslide one "One"\nnode a "A"\nslide two "Two"\n',
    );
    for (const argv of [
      ['compare', deck, deck],
      ['vary', deck],
    ])
      expect(await run(...argv)).toMatchObject({
        code: 1,
        out: expect.stringContaining(`${argv[0]} reads diagram files`),
      });
    // Before, the deck branch printed its geometry and exited 0 with nothing copied.
    for (const [target, name] of [
      [deck, 'one'],
      [`${deck}#two`, 'two'],
    ]) {
      copied.mockClear();
      const { code, out } = await run('inspect', target, '--clipboard');
      expect({ code, out: out.trim() }).toEqual({
        code: 0,
        out: `Copied ${name} as a PNG (1×1) and SVG text.`,
      });
      // A slide copies at 1×, with its source in the SVG text.
      expect(copied.mock.calls[0][2]).toBe(1);
      expect(copied.mock.calls[0][1]).toContain('draftably');
    }
  });

  it('keeps a WebP out of the clipboard PNG and in its SVG text', async () => {
    fs.mkdirSync(path.join(dir, 'webp'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'webp/a.webp'),
      Buffer.from(
        'RIFF\x1a\0\0\0WEBPVP8L\x0d\0\0\0\x2f\0\0\0\x10\x07\x10\x11\x11\x88\x88\xfe\x07\0',
        'latin1',
      ),
    );
    const deck = write('webp/deck.draft', 'slide s "A slide"\nimage src="a.webp" alt="A dot"\n');
    copied.mockClear();
    expect(await run('inspect', deck, '--clipboard')).toMatchObject({ code: 0 });
    // resvg draws no WebP, so the PNG draws the labelled placeholder that `--png` draws.
    expect(copied.mock.calls[0][0]).not.toContain('data:image/webp');
    expect(copied.mock.calls[0][1]).toContain('data:image/webp');
  });

  it('refuses a diagram in pptx', async () => {
    const plain = write('pptx/plain.draft', 'node a "A"\n'),
      out = path.join(dir, 'pptx/plain.pptx');
    expect(await run('pptx', plain, '-o', out)).toMatchObject({
      code: 1,
      out: expect.stringContaining('has no slide lines; pptx reads a deck.'),
    });
    expect(fs.existsSync(out)).toBe(false);
  });

  it('render-markdown draws a diagram whose body has a slide word', () => {
    // A stand-in draftably: it draws, counts the two-slide fence, and fails `outline` otherwise.
    const bin = write(
      'action/bin.cjs',
      `#!/usr/bin/env node
const [command, file] = process.argv.slice(2);
if (command !== 'outline') console.log('<svg/>');
else if (require('fs').readFileSync(file, 'utf8').includes('slide two')) console.log('D · 2 slides');
else process.exit(1);
`,
    );
    fs.chmodSync(bin, 0o755);
    const fence = (body: string) => '```draft\n' + body + '\n```\n';
    const doc = write(
      'action/doc.md',
      fence('node cfg "theme.yaml" shape=code lang=yaml <<Y\npanel:\nY') +
        fence('group talks "talks" <<T\nslide   int\nT') +
        // A deck word outside a body still asks for the count, whose failure keeps the drawing.
        fence('slide one "One"') +
        fence('slide one "One"\nslide two "Two"'),
    );
    const run = spawnSync(process.execPath, ['actions/render-markdown/render.mjs', bin, doc], {
      encoding: 'utf8',
    });
    expect(run.status).toBe(0);
    expect(run.stderr.match(/::warning .*This fence has \d+/g)).toEqual([
      expect.stringContaining('has 2'),
    ]);
    for (const n of [1, 2, 3, 4])
      expect(fs.existsSync(path.join(dir, `action/doc-${n}.svg`))).toBe(true);
  });

  it('compare reads a src= file only for the first file, never for the second source', async () => {
    write('cmp/private/secret.env', 'TOKEN=hunter2-secret\n');
    write('cmp/mine-notes.txt', 'MINE=ok\n');
    const head = 'diagram "D" version=1\nnode a "Start"\n';
    const mine = write(
      'cmp/mine.draft',
      head + 'node n "notes" shape=code src="mine-notes.txt"\nedge e a -> n\n',
    );
    // A source from an image export is someone else's text, and may name any path.
    const evil = write(
      'cmp/evil.svg',
      embedSvgSource(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
        head + 'node q "orders" shape=code src="private/secret.env"\nedge e a -> q\n',
      ),
    );
    let svg = '';
    vi.spyOn(process.stdout, 'write').mockImplementation(chunk => {
      svg += String(chunk);
      return true;
    });
    const { code } = await run('compare', mine, evil, '--svg');
    expect(code).toBe(0);
    vi.restoreAllMocks();
    const kept = readSvgSource(svg);
    expect(kept ?? '').not.toContain('hunter2-secret');
    expect(kept ?? '').toContain('src="private/secret.env"');
    // The first file's own code file still reaches the output.
    expect(kept ?? '').toContain('MINE=ok');
  });

  it('prints one section of the guide, or lists the topics for an unknown one', async () => {
    const legend = await run('docs', 'legend');
    expect(legend.out).toMatch(/^### Legend/);
    expect(legend.out).not.toContain('## Layout engines');
    const unknown = await run('docs', 'nope');
    expect(unknown.code).toBe(1);
    expect(unknown.out).toContain('Themes and colors');
  });

  it('checks every file given and fails when any one fails', async () => {
    const { code, out } = await run('check', good, bad);
    expect(code).toBe(1);
    expect(out).toContain(`${good}: OK`);
    expect(out).toContain(`${bad}: error`);
    expect(out).toContain('1 of 2 files have errors.');
    expect((await run('check', good)).code).toBe(0);
  });

  it('checks the .draft files in a folder', async () => {
    const { code, out } = await run('check', path.join(dir, 'set'));
    expect(code).toBe(1);
    expect(out.indexOf('bad.draft')).toBeLessThan(out.indexOf('good.draft'));
  });

  it('prints help for a command instead of running it', async () => {
    for (const command of ['open', 'vary', 'check']) {
      const { code, out } = await run(command, '--help');
      expect(code).toBe(0);
      expect(out).toMatch(new RegExp(`^Usage:\\n  ${command} `));
    }
  });

  it('prints its version', async () => {
    const { code, out } = await run('--version');
    expect(code).toBe(0);
    expect(out.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('leaves info notes out with --quiet', async () => {
    const noisy = write(
      'noisy.draft',
      'diagram "N" version=1\nnode a "A"\nnode b "B"\nedge e a -> b\nlayout root flow\nstay a x=0 y=0\nstay b x=30 y=10\n',
    );
    expect((await run('check', noisy)).out).toMatch(/^info/m);
    expect((await run('check', noisy, '--quiet')).out).not.toMatch(/^info/m);
  });
});

it('reports the first table in reading order and includes each repeated header', async () => {
  const file = write(
    'guide.draft',
    [
      'deck "Guide"',
      'page 7.5x6in document',
      'panel lead "Intro"',
      'text <<MD',
      ...Array(7).fill('- A first point.'),
      'MD',
      'panel compare "Rules"',
      'table rules <<T',
      '| Tag | Morning |',
      '| --- | --- |',
      '| Blue | Check soil |',
      '| Other | Water |',
      'T',
      'text <<MD',
      'Keep tags until moving the plants.',
      'MD',
      'panel more "Data"',
      'table data <<T',
      '| Name | Count |',
      '| --- | --- |',
      ...Array(30).fill('| Pot | 1 |'),
      'T',
    ].join('\n'),
  );
  const report = JSON.parse((await run('inspect', file, '--max-pages', '1', '--json')).out);
  expect(report.firstBeyond).toMatchObject({ page: 2, panel: 'compare~2', id: 'rules' });
  let parts = 0;
  for (const page of report.pages)
    for (const panel of page.panels)
      for (const block of panel.blocks) {
        if (block.kind !== 'table') continue;
        expect(block.rows[0].header).toBe(true);
        expect(block.rows[1].header).toBe(false);
        if (block.id === 'data') parts++;
      }
  expect(parts).toBeGreaterThan(1);
});

describe('indented members', () => {
  // The repro from draftably#856: members indented as in YAML, none with in=.
  const source =
    'group callers "Who calls it"\n  node a "A"\n  node b "B"\nnode c "C"\nedge e1 a -> c\nedge e2 b -> c\n';

  it('warns on the empty group and each ignored indent, and format keeps the indentation', async () => {
    const file = write('indent.draft', source);
    const { code, out } = await run('check', file);
    expect(code).toBe(0);
    expect(out).toContain(
      'line 1: Group callers has no members. Add in=callers to the nodes that belong in it. [empty-group]',
    );
    expect(out).toContain(
      'line 2: Indentation means nothing; add in=callers to put a in group callers. [indent-ignored]',
    );
    expect(out).toContain('Warnings: 3 nodes, 1 group, 2 connections.');
    await run('format', file, '--write');
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    // Once the line says in=, the indentation has nothing left to say.
    await run('set', file, 'a', 'in=callers');
    expect(fs.readFileSync(file, 'utf8')).toContain('\nnode a "A" in=callers\n  node b "B"\n');
    // Fixing one member leaves the next one reported, however often the file is formatted.
    await run('format', file, '--write');
    await run('format', file, '--write');
    expect((await run('check', file)).out).toContain('add in=callers to put b in group callers.');
  });
});

describe('vary', () => {
  it('counts the warnings check --metrics prints, and never writes direction= beside fit=', async () => {
    const chain = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
      file = write(
        'chain.draft',
        [
          ...chain.map(id => `node ${id} "Step ${id}"`),
          ...chain.slice(1).map((id, i) => `edge e${i} ${chain[i]} -> ${id}`),
          'layout root flow direction=right fit=slide',
        ].join('\n') + '\n',
      ),
      out = path.join(dir, 'chain.out');
    await run('vary', file, '--fit', 'slide', '--try', 'direction', '--out', out);
    const { variants } = JSON.parse(fs.readFileSync(path.join(out, 'variants.json'), 'utf8')),
      check = await run('check', file, '--metrics', '--fit', 'slide');
    // The file as written draws wide: check warns about its direction and its shape.
    expect(variants[0].metrics.warnings).toBe(check.out.match(/^warning/gm)!.length);
    expect(variants[0].metrics.warnings).toBeGreaterThanOrEqual(2);
    for (const v of variants.slice(1))
      for (const line of v.lines) expect(line.after).not.toMatch(/fit=/);
  });

  it('writes a variant PNG that holds the src= code, so it reopens without the code file', async () => {
    const from = 'examples/code-from-file',
      sql = fs.readFileSync(`${from}/queries/orders.sql`, 'utf8'),
      file = write('code/orders.draft', fs.readFileSync(`${from}/orders-report.draft`, 'utf8')),
      out = path.join(dir, 'code.out');
    write('code/queries/orders.sql', sql);
    await run('vary', file, '--fit', 'slide', '--try', 'direction=down', '--out', out);
    const { variants } = JSON.parse(fs.readFileSync(path.join(out, 'variants.json'), 'utf8')),
      row = variants[1].metrics,
      png = path.join(dir, 'code-alone/v1.png');
    fs.mkdirSync(path.dirname(png));
    fs.copyFileSync(path.join(out, 'v1.png'), png);
    const check = await run('check', png, '--metrics', '--fit', 'slide');
    expect(check.out).toContain(`Metrics: ${row.width}×${row.height} `);
    expect(check.out).toContain(`, ${row.warnings} warnings.`);
    // Line 4 is the first line the node reads.
    expect(await readImageSource(fs.readFileSync(png))).toContain(sql.split('\n')[3]);
  });
});

describe('vary --out', () => {
  it('refuses a bare --apply when a later run wrote to another folder', async () => {
    const file = write(
      'apply2/chain.draft',
      fs.readFileSync('docs/intent/diagram-quality/issues/i601-straight-chain/v0.draft', 'utf8'),
    );
    await run('vary', file, '--fit', 'slide');
    await run('vary', file, '--fit', 'slide', '--out', path.join(dir, 'apply2/out'));
    const stale = await run('vary', file, '--apply', 'v1');
    expect(stale.code).toBe(1);
    expect(stale.out).toContain('Pass --out');
  }, 30_000);

  it('prints an Apply command that works as printed, and no rewrite touches an export', async () => {
    const file = write(
        'apply/chain.draft',
        fs.readFileSync('docs/intent/diagram-quality/issues/i601-straight-chain/v0.draft', 'utf8'),
      ),
      { out } = await run('vary', file, '--fit', 'slide', '--out', path.join(dir, 'apply/out'));
    // Without --out there is nothing to apply, and the message says why.
    const missed = await run('vary', file, '--apply', 'v1');
    expect(missed.code).toBe(1);
    expect(missed.out).toContain('If you ran vary with --out, pass the same --out.');
    const [, command] = /Apply: draftably (.+)$/m.exec(out)!;
    const applied = await run(...command.split(' '));
    expect(applied.code).toBe(0);
    expect(applied.out).toContain('Applied v1');
    // Data loss: these commands read the source inside a PDF and wrote that text over the PDF.
    const pdf = path.join(dir, 'apply/chain.pdf');
    expect((await run('pdf', file, '-o', pdf)).code).toBe(0);
    const bytes = fs.readFileSync(pdf);
    for (const args of [
      ['vary', pdf, '--apply', 'v1', '--out', path.join(dir, 'apply/out')],
      ['format', pdf, '--write'],
      ['set', pdf, 'a', 'label=Z'],
      ['rm', pdf, 'a'],
      ['mv', pdf, 'a', 'z'],
    ]) {
      const refused = await run(...args);
      expect(refused.out).toContain(`${pdf} is an export.`);
      expect(refused.code).toBe(1);
      expect(fs.readFileSync(pdf).equals(bytes)).toBe(true);
    }
  });
});

describe('check --metrics', () => {
  it('prints what vary measures and reads --fit without taking it for a file', async () => {
    const { code, out } = await run('check', good, '--metrics', '--fit', 'tall');
    expect(code).toBe(0);
    expect(out).toMatch(/^Metrics: \d+×\d+ \(aspect [\d.]+\), 0 crossings/m);
    expect(out).toContain('[aspect]');
  });

  it('reads a slide exported as PNG back as a deck', async () => {
    // Break-it C10: check and inspect decided deck or diagram from the .draft name.
    const deck = write('slides/why.draft', fs.readFileSync('examples/slides/why.draft', 'utf8')),
      png = path.join(dir, 'slides/why.png');
    expect((await run('inspect', deck, '--png', png)).code).toBe(0);
    const checked = await run('check', png);
    expect(checked.code).toBe(0);
    expect(checked.out).toMatch(/OK: 1 slide\b/);
    expect((await run('inspect', png, '--json')).out).toContain('"slide":"why"');
    // Both read the picture's bytes as text, and stopped at the first quote in them.
    for (const kind of ['pdf', 'pptx'])
      expect(await run(kind, png, '-o', path.join(dir, `slides/why.${kind}`))).toEqual({
        code: 0,
        out: expect.stringMatching(/^Wrote .*1 (page|slide)/),
      });
  });
});
