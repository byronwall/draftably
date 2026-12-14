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
import {
  contactText,
  QR_CONTRAST,
  QR_QUIET,
  qrInks,
  qrMatrix,
  qrPath,
  qrSide,
  wifiText,
} from '../src/model/qr';
import { layoutDeck, parseDeck, slideSvg } from '../src/dsl/slides';
import { buildPdf } from '../src/cli/pdf';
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
      ['node a "A" qr=bare', /double quotes, or qr=href/],
      ['node a "A" qr=href', /Add href=/],
      ['node a "A" qr="x" qr-wifi="Guest"', /one of qr=, qr-wifi= and qr-contact=/],
      ['node a "A" qr-password="x"', /Add qr="text"/],
      ['node a "A" qr="x" qr-password="x"', /Wi-Fi password/],
      ['node a "A" qr-contact="ada@example.com"', /needs a name/],
      ['node a "A" qr-contact="Ada; Org; Third"', /"Third" is neither/],
      ['node a "A" qr="x" qr-size=20', /qr-size from 48 to 600/],
      ['node a "A" qr="x" qr-style=round', /qr-style=square\|dots/],
      ['node a "A" qr="x" qr-icon=zap qr-ecc=M', /needs qr-ecc=Q or H/],
      ['node a "A" qr=""', /needs the text/],
      ['node a "A" qr-ecc=H', /Add qr="text"/],
      ['node a "A" qr="x" qr-ecc=X', /qr-ecc=L\|M\|Q\|H/],
      ['node a "A" qr="x" shape=circle', /circle takes no QR code/],
      ['node a "A" qr="x" icon=zap', /icon or a QR code/],
      ['slide s "S"\nqr "Scan"', /qr needs what to encode/],
      ['slide s "S"\nqr "Scan" text="x" size=200', /Unknown qr attribute: size/],
      ['node a "A" qr="x" count=3', /no count=/],
      ['group g "G" qr="x"', /Unknown group attribute: qr/],
      [`node a "A" qr="${'x'.repeat(3000)}"`, /too long for a QR code/],
    ] as const) {
      const read = () => (bad.startsWith('slide') ? parseDeck(bad) : parseModel(bad));
      expect(read, bad).toThrow(DslError);
      expect(read, bad).toThrow(message);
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

  it('builds Wi-Fi and contact payloads in the formats phone cameras read', () => {
    // The Wi-Fi form ZXing defines: special characters escaped with a backslash.
    expect(wifiText('Guest Net', 'pa;ss:"x"')).toBe('WIFI:T:WPA;S:Guest Net;P:pa\\;ss\\:\\"x\\";;');
    expect(wifiText('Open')).toBe('WIFI:T:nopass;S:Open;;');
    // vCard 3.0 (RFC 2426): N and FN, then each part by its form, in any order.
    expect(
      contactText(
        'Ada Lovelace; Engines, Ltd; +1 555 0100; https://ada.dev; mailto:ada@example.com',
      ),
    ).toEqual({
      text: [
        'BEGIN:VCARD',
        'VERSION:3.0',
        'N:Lovelace;Ada;;;',
        'FN:Ada Lovelace',
        'ORG:Engines\\, Ltd',
        'TEL:+1 555 0100',
        'URL:https://ada.dev',
        'EMAIL:ada@example.com',
        'END:VCARD',
      ].join('\r\n'),
    });
  });

  it('reads every way to write a QR code and prints each back as written', async () => {
    const file = `node a "Agenda" href="https://example.com/a" qr=href qr-style=dots
node w "Wi-Fi" qr-wifi="Guest Net" qr-password="hunter2" qr-icon=wifi
node c "Ada" qr-contact="Ada Lovelace; ada@example.com" qr-size=160 qr-ecc=Q shape=text
`;
    const m = parseModel(file),
      [a, w, c] = m.objects.map(o => o.qr!);
    expect(a).toEqual({ text: 'https://example.com/a', href: true, style: 'dots' });
    expect(w.text).toBe(wifiText('Guest Net', 'hunter2'));
    expect(w.wifi).toEqual({ ssid: 'Guest Net', password: 'hunter2' });
    // A center icon raises the default error correction, so the code reads past it.
    expect(qrMatrix(w).size).toBe(qrMatrix({ text: w.text, ecc: 'H' }).size);
    expect(c.size).toBe(160);
    expect(qrSide(c)).toBeGreaterThanOrEqual(160);
    expect(qrSide(c)).toBeLessThan(160 * 1.2);
    expect(formatSource(file)).toBe(file);
    // The Editor writes each one back the way the file wrote it.
    const scene = await compile(file),
      before = normalize(structuredClone(projectScene(scene))),
      after: Diagram = structuredClone(before);
    after.graph.nodes.find(n => n.id === 'w')!.title = 'Guest Wi-Fi';
    const out = printSource(
      translateEdit({
        source: readSource(file),
        scene,
        before,
        after,
        label: 'Edit',
        selection: [],
      }).source,
    );
    expect(out).toBe(file.replace('"Wi-Fi"', '"Guest Wi-Fi"'));
  });

  it('draws the same dark modules as dots, and leaves the center icon light', () => {
    const count = (d: string) => (d.match(/a[\d.]+,[\d.]+ 0 1,0/g) ?? []).length / 2;
    const spec = { text: URL, style: 'dots' as const },
      { size, dark } = qrMatrix(spec),
      // Finder and alignment squares stay square; every other dark module is one dot.
      squares = new Set<string>();
    for (const [r, c] of [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ])
      for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) squares.add(`${r + i},${c + j}`);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) squares.add(`${16 + i},${16 + j}`);
    const dots = dark.flatMap((row, r) => row.filter((d, c) => d && !squares.has(`${r},${c}`)));
    expect(count(qrPath(spec, 0, 0, 132))).toBe(dots.length);
    // A center icon clears a square of modules in the middle.
    const iconed = { text: URL, icon: 'wifi' },
      mid = qrMatrix(iconed).size / 2;
    const grid = modulesOf(qrPath(iconed, 0, 0, 200), 0, 0, 200, qrMatrix(iconed).size);
    expect(grid[Math.floor(mid)][Math.floor(mid)]).toBe(false);
  });

  it('hides Wi-Fi passwords and contact cards when a diagram is garbled', async () => {
    const ok = await garble(
      'node w "Wi-Fi" qr-wifi="Guest Net" qr-password="hunter2"\nnode c "Ada" qr-contact="Ada Lovelace; ada@example.com"\nnode l "L" href="https://x.dev" qr=href',
    );
    for (const secret of ['Guest Net', 'hunter2', 'Lovelace', 'ada@example.com'])
      expect(ok.source).not.toContain(secret);
    expect(ok.source).toContain('qr=href');
  });

  it('lays a slide qr block out as a square, captioned at its modules, and prints it in a PDF', async () => {
    const deck = `deck "Talk"
page 16:9
slide try "Try it now"
text <<MD
  - Open the editor
MD
qr "draftably.dev" text="https://draftably.dev" style=dots
slide wifi "Before we start"
qr wifi="Guest" password="hunter2"
`;
    const laid = await layoutDeck(parseDeck(deck)),
      [l] = laid.slides,
      qr = l.blocks.find(b => b.kind === 'image')!;
    expect(laid.diagnostics.filter(d => d.level !== 'info')).toEqual([]);
    if (qr.kind !== 'image') throw new Error('not placed');
    expect(qr.clip.w).toBe(qr.clip.h);
    // The caption starts at the code's modules, inside its quiet zone.
    const unit = qr.clip.w / (qrMatrix(qr.qr!).size + 2 * QR_QUIET);
    expect(qr.captionX).toBeCloseTo(QR_QUIET * unit, 5);
    const svg = slideSvg(l);
    expect(svg).toContain('<g class="qr">');
    expect(svg).toContain('aria-label="QR code: https://draftably.dev"');
    // The alt text of a Wi-Fi code names the network and never the password.
    expect(slideSvg(laid.slides[1])).toContain(
      'aria-label="QR code to join the Wi-Fi network Guest"',
    );
    expect(slideSvg(laid.slides[1])).not.toContain('hunter2"');
    const { bytes } = await buildPdf([{ name: 'talk.draft', source: deck }]);
    expect(bytes.length).toBeGreaterThan(1000);
  });
});
