import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli/main';
import { writePng } from '../src/cli/png';
import { readPngPixels } from '../src/cli/png-pixels';
import { readPngSource } from '../src/model/embed';
import { toPalette } from '../src/model/palette-png';
import { decodeStrip } from '../src/model/strip';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draftably-strip-'));

/** The PNG without its text chunks, as a host that strips metadata leaves it. */
function scrub(png: Buffer) {
  const parts = [png.subarray(0, 8)];
  for (let at = 8; at < png.length;) {
    const len = png.readUInt32BE(at);
    if (!/^(iTXt|tEXt|zTXt)$/.test(png.toString('latin1', at + 4, at + 8)))
      parts.push(png.subarray(at, at + 12 + len));
    at += 12 + len;
  }
  return Buffer.concat(parts);
}

describe('source strip', () => {
  // A fractional export size once shifted the drawing half a pixel and blurred every module.
  it.each(['1', '1.5', '2', '3'])('reads the source back from a %sx PNG export', async scale => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = path.join(dir, `checkout-${scale}.png`);
    expect(await main(['inspect', 'examples/checkout.draft', '--png', out, '--scale', scale])).toBe(
      0,
    );
    const png = fs.readFileSync(out);
    const carried = await readPngSource(png);
    const read = await decodeStrip(readPngPixels(scrub(png))!);
    expect(read.source).toBe(carried);
  });

  // A strip drawn large, then saved as a host serves a picture: resized to 1200 px, twice lossy.
  it.each(['jpg', 'webp'])('extracts the source from a posted picture (%s)', async type => {
    const out = path.join(dir, `posted-${type}.draft`);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(['extract', `tests/fixtures/posted.${type}`, '--write', out])).toBe(0);
    expect(fs.readFileSync(out, 'utf8')).toBe(
      fs.readFileSync('tests/fixtures/posted.draft', 'utf8'),
    );
  });

  // X serves a palette PNG with these chunks alone, and resizes it: only the profile is left.
  it('carries the source in the profile of a palette PNG', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = path.join(dir, 'post.png');
    const args = ['inspect', 'examples/checkout.draft', '--png', out, '--no-source-strip'];
    expect(await main(args)).toBe(0);
    const png = fs.readFileSync(out);
    expect(png[25]).toBe(3);
    const served = scrub(png);
    expect(served.length).toBeLessThan(png.length);
    expect(await readPngSource(served)).toBe(await readPngSource(png));
  });

  // A slide's background starts at 0 0 with no x and y. The strip once sat below it, see-through.
  it.each(['why', 'title'])('draws the strip on the background of a slide (%s)', async name => {
    const file = `examples/slides/${name}.draft`,
      out = path.join(dir, `${name}.png`),
      source = fs.readFileSync(file, 'utf8');
    let svg = '';
    vi.spyOn(console, 'log').mockImplementation(s => (svg += s));
    vi.spyOn(process.stdout, 'write').mockImplementation(s => !!(svg += s));
    expect(await main(['inspect', file, '--svg'])).toBe(0);
    vi.restoreAllMocks();
    await writePng(svg, out, 1, source);
    const png = fs.readFileSync(out);
    expect(png[25]).toBe(3);
    expect((await decodeStrip(readPngPixels(png)!)).source).toBe(source);
  });

  // 256 colors would band a photo, and a palette PNG here has no transparency.
  it('keeps a transparent picture and a photo true-color', () => {
    const img = (at: (x: number, y: number) => number[]) => ({
      width: 400,
      height: 400,
      data: Array.from({ length: 160_000 }, (_, i) => at(i % 400, Math.floor(i / 400))).flat(),
    });
    expect(toPalette(img(() => [255, 255, 255, 255]))?.colors).toEqual([0xffffff]);
    expect(toPalette(img(x => [0, 0, 0, x === 200 ? 0 : 255]))).toBeNull();
    // A page of fractional size leaves its edge partly uncovered, up to one unit, at any scale.
    const page = img((x, y) => [9, 9, 9, Math.min(x, y, 399 - x, 399 - y) < 3 ? 90 : 255]);
    expect(toPalette(page, 6.25)?.colors).toEqual([0x090909]);
    expect(toPalette(page)).toBeNull();
    const noise = (x: number, y: number) => ((x * 7919 + y * 104_729) * 2_654_435_761) >>> 8;
    expect(
      toPalette(img((x, y) => [16, 8, 0].map(k => (noise(x, y) >> k) & 255).concat(255))),
    ).toBeNull();
  });

  it('leaves the strip out with --no-source-strip', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = path.join(dir, 'plain.png');
    await main(['inspect', 'examples/checkout.draft', '--png', out, '--no-source-strip']);
    expect((await decodeStrip(readPngPixels(fs.readFileSync(out))!)).source).toBeNull();
  });
});
