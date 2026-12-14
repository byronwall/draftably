import { describe, expect, it } from 'vitest';
import { renderSvg } from '../src/cli/svg';
import { compile } from '../src/dsl/compile';
import { garble } from '../src/dsl/garble';
import { projectScene } from '../src/dsl/project';
import { DslError, formatSource, parseModel, printSource, readSource } from '../src/dsl/syntax';
import { translateEdit } from '../src/dsl/translate';
import { contrast, forScheme, resolveAppearance, THEME_IDS } from '../src/model/appearance';
import { normalize } from '../src/model/document';
import { nodeLabel } from '../src/model/labels';
import { QR_CONTRAST, QR_QUIET, qrInks, qrMatrix, qrPath, qrSide } from '../src/model/qr';
import type { Diagram } from '../src/model/types';

const URL = 'https://draftably.dev/docs';
const FILE = `node app "Draftably app"
node docs "Read the docs" qr="${URL}" color=violet
node ticket "Ticket" qr="TICKET-42" qr-ecc=H shape=text
edge e1 app -> docs "links to"
`;

/** The dark modules a path of `qrPath` draws, back on the code's grid. */
function modulesOf(d: string, x: number, y: number, side: number, size: number) {
  const unit = side / (size + 2 * QR_QUIET),
    grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const m of d.matchAll(/M([\d.]+),([\d.]+)h([\d.]+)v[\d.]+h-[\d.]+z/g)) {
    const col = Math.round((Number(m[1]) - x) / unit) - QR_QUIET,
      row = Math.round((Number(m[2]) - y) / unit) - QR_QUIET,
      run = Math.round(Number(m[3]) / unit);
    for (let i = 0; i < run; i++) grid[row][col + i] = true;
  }
  return grid;
}

describe('qr codes', () => {
  it('reads qr= and qr-ecc= on a node and prints them back', () => {
    const m = parseModel(FILE);
    expect(m.objects.map(o => [o.id, o.qr])).toEqual([
      ['app', undefined],
      ['docs', { text: URL }],
      ['ticket', { text: 'TICKET-42', ecc: 'H' }],
    ]);
    expect(formatSource(FILE)).toBe(FILE);
  });

  it('refuses a QR code it cannot draw, with a message that says what to change', () => {
    for (const [bad, message] of [
      ['node a "A" qr=bare', /double quotes/],
      ['node a "A" qr=""', /needs the text/],
      ['node a "A" qr-ecc=H', /Add qr="text"/],
      ['node a "A" qr="x" qr-ecc=X', /qr-ecc=L\|M\|Q\|H/],
      ['node a "A" qr="x" shape=circle', /circle takes no QR code/],
      ['node a "A" qr="x" icon=zap', /icon or a QR code/],
      ['node a "A" qr="x" count=3', /no count=/],
      ['group g "G" qr="x"', /Unknown group attribute: qr/],
      [`node a "A" qr="${'x'.repeat(3000)}"`, /too long for a QR code/],
    ] as const) {
      expect(() => parseModel(bad), bad).toThrow(DslError);
      expect(() => parseModel(bad), bad).toThrow(message);
    }
  });

  it('encodes the text it is given, with the finder squares in three corners', () => {
    const { size, dark } = qrMatrix({ text: URL });
    // 26 bytes fill version 2 at error correction M: 25 modules on a side.
    expect(size).toBe(25);
    for (const [r, c] of [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ]) {
      // A finder square: a dark ring of 7, a light ring of 5 and a dark core of 3.
      expect(dark[r].slice(c, c + 7).every(Boolean)).toBe(true);
      expect(dark[r + 1][c + 1]).toBe(false);
      expect(dark[r + 3][c + 3]).toBe(true);
    }
    // More error correction takes more modules for the same text.
    expect(qrMatrix({ text: URL, ecc: 'H' }).size).toBeGreaterThan(size);
    // The drawn path holds exactly the code's dark modules.
    expect(modulesOf(qrPath({ text: URL }, 10, 20, 132), 10, 20, 132, size)).toEqual(dark);
  });

  it('puts the square over the title, inside the box, at one size in every theme', async () => {
    const sides = new Set<number>();
    for (const theme of THEME_IDS) {
      const doc = projectScene(await compile(`theme ${theme}\n${FILE}`));
      const r = doc.layout.nodes.docs,
        l = nodeLabel(doc, 'docs', 'Read the docs', r);
      sides.add(l.qr!.size);
      expect(l.qr!.x).toBeGreaterThanOrEqual(0);
      expect(l.qr!.y).toBeGreaterThanOrEqual(0);
      expect(l.qr!.x + l.qr!.size).toBeLessThanOrEqual(r.w);
      // The title sits under the square, and the box holds both.
      const titleTop = l.y - l.height / 2;
      expect(titleTop).toBeGreaterThan(l.qr!.y + l.qr!.size);
      expect(l.y + l.height / 2).toBeLessThanOrEqual(r.h);
      // A box with a QR code is taller than a plain one by about the square.
      expect(r.h - doc.layout.nodes.app.h).toBeGreaterThanOrEqual(l.qr!.size);
    }
    expect([...sides]).toEqual([qrSide({ text: URL })]);
  });

  it('draws dark modules on a light ground in light and dark schemes', async () => {
    const scene = await compile(FILE);
    for (const dark of [false, true]) {
      const doc = projectScene(scene);
      doc.appearance = forScheme(doc.appearance, dark);
      const look = resolveAppearance(doc.appearance),
        svg = renderSvg(doc),
        groups = [
          ...svg.matchAll(
            /<g class="qr"><rect [^>]*fill="(#[0-9A-F]+)"\/><path d="[^"]+" fill="(#[0-9A-F]+)"/gi,
          ),
        ];
      expect(groups).toHaveLength(2);
      for (const [, light, ink] of groups)
        expect(contrast(light, ink)).toBeGreaterThanOrEqual(QR_CONTRAST);
      // The violet box tints its modules; the text node with no color draws the theme's ink.
      const [[, , violet], [, , plain]] = groups;
      expect(violet).not.toBe(qrInks(look.text, look.canvas).dark);
      expect(plain).toBe(qrInks(look.text, look.canvas).dark);
    }
  });

  it('keeps qr= when the Editor writes a node back to the file', async () => {
    const scene = await compile(FILE),
      before = normalize(structuredClone(projectScene(scene))),
      after: Diagram = structuredClone(before);
    after.graph.nodes.push({ ...structuredClone(after.graph.nodes[2]), id: 'copy' });
    after.styles.copy = structuredClone(after.styles.ticket);
    after.layout.nodes.copy = {
      ...after.layout.nodes.ticket,
      x: after.layout.nodes.ticket.x + 300,
    };
    const out = printSource(
      translateEdit({
        source: readSource(FILE),
        scene,
        before,
        after,
        label: 'Paste',
        selection: [],
      }).source,
    );
    expect(out).toMatch(/node ticket-?\d* "Ticket" .*qr="TICKET-42" qr-ecc=H/);
    expect(out).toContain(`node docs "Read the docs" qr="${URL}" color=violet`);
  });

  it('hides the encoded text when a diagram is garbled, keeping the scheme', async () => {
    const g = await garble(FILE);
    const docs = parseModel(g.source).objects.find(o => o.qr?.text.startsWith('https://'))!;
    expect(docs.qr!.text).not.toBe(URL);
    expect(docs.qr!.text).toHaveLength(URL.length);
    expect(g.source).not.toContain('TICKET');
  });
});
