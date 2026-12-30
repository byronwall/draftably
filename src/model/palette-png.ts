/**
 * PNGs that keep their `.draft` source on X. X drops text chunks, and turns a true-color PNG over
 * 900 px into a JPEG. It keeps a palette PNG as a palette PNG at every size it serves, with the
 * color profile byte for byte. So an opaque export is a palette PNG of at most 256 colors, and
 * every export with source also holds it in a private tag of an sRGB profile.
 */
import { chunk, concat, pipe } from './embed';

const TAG = 'drft';
const ascii = new TextDecoder('latin1'),
  utf8 = new TextEncoder();
const deflate = (b: Uint8Array) => pipe(b, new CompressionStream('deflate'));
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** The `iCCP` chunk that holds `source`. */
export const profileChunk = async (source: string) =>
  chunk(
    'iCCP',
    concat(utf8.encode('sRGB'), Uint8Array.of(0, 0), await deflate(sourceProfile(source))),
  );

/** An ICC v4 sRGB display profile with `source` in a private tag, which color engines ignore. */
function sourceProfile(source: string) {
  const s15 = (type: string, ...values: number[]) => {
    const out = new Uint8Array(8 + values.length * 4);
    out.set(utf8.encode(type));
    values.forEach((v, i) => viewOf(out).setInt32(8 + i * 4, Math.round(v * 65536)));
    return out;
  };
  const text = (s: string) => {
    const out = new Uint8Array(28 + s.length * 2),
      v = viewOf(out);
    out.set(utf8.encode('mluc'));
    v.setUint32(8, 1);
    v.setUint32(12, 12);
    out.set(utf8.encode('enUS'), 16);
    v.setUint32(20, s.length * 2);
    v.setUint32(24, 28);
    [...s].forEach((c, i) => v.setUint16(28 + i * 2, c.charCodeAt(0)));
    return out;
  };
  const para = s15('para', 0, 2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045);
  viewOf(para).setUint16(8, 3);
  const tags: [string, Uint8Array][] = [
    ['desc', text('sRGB')],
    ['cprt', text('Public domain')],
    ['wtpt', s15('XYZ ', 0.9642, 1, 0.82491)],
    [
      'chad',
      s15(
        'sf32',
        1.04788,
        0.02292,
        -0.0502,
        0.02959,
        0.99048,
        -0.01706,
        -0.00923,
        0.01508,
        0.75168,
      ),
    ],
    ['rXYZ', s15('XYZ ', 0.43607, 0.22249, 0.01392)],
    ['gXYZ', s15('XYZ ', 0.38515, 0.71687, 0.09708)],
    ['bXYZ', s15('XYZ ', 0.14307, 0.06061, 0.7141)],
    ['rTRC', para],
    ['gTRC', para],
    ['bTRC', para],
    // `dataType`: 4 reserved bytes, then the flag for binary data.
    [TAG, concat(utf8.encode('data'), Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1), utf8.encode(source))],
  ];
  const head = new Uint8Array(132 + tags.length * 12),
    v = viewOf(head),
    body: Uint8Array[] = [];
  let at = head.length;
  tags.forEach(([name, data], i) => {
    const row = 132 + i * 12;
    head.set(utf8.encode(name), row);
    v.setUint32(row + 4, at);
    v.setUint32(row + 8, data.length);
    // Each tag starts on a multiple of 4 bytes.
    const padded = new Uint8Array(Math.ceil(data.length / 4) * 4);
    padded.set(data);
    body.push(padded);
    at += padded.length;
  });
  v.setUint32(0, at);
  v.setUint32(8, 0x04300000);
  head.set(utf8.encode('mntrRGB XYZ '), 12);
  [2026, 1, 1].forEach((n, i) => v.setUint16(24 + i * 2, n));
  head.set(utf8.encode('acsp'), 36);
  [0.9642, 1, 0.82491].forEach((n, i) => v.setInt32(68 + i * 4, Math.round(n * 65536)));
  v.setUint32(128, tags.length);
  return concat(head, ...body);
}

/** At most 256 colors for `count` (color → pixels), the common ones exact, and each color's index. */
function palette(count: Map<number, number>) {
  const all = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0]),
    // Flat fills, text ink and the strip's two colors stay exact; the rest share what is left.
    exact = all.length <= 256 ? all.length : 128,
    colors = all.slice(0, exact).map(c => c[0]);
  const at = (c: number, k: number) => (c >> (16 - 8 * k)) & 255;
  let boxes = exact < all.length ? [all.slice(exact)] : [];
  // Median cut: split the box whose widest channel, weighted by its pixels, is worst.
  const measure = (box: [number, number][]) => {
    let axis = 0,
      span = 0,
      pixels = 0;
    for (const [, n] of box) pixels += n;
    for (let k = 0; k < 3; k++) {
      let lo = 255,
        hi = 0;
      for (const [c] of box) {
        lo = Math.min(lo, at(c, k));
        hi = Math.max(hi, at(c, k));
      }
      if (hi - lo > span) [span, axis] = [hi - lo, k];
    }
    return { box, axis, pixels, score: span * span * Math.sqrt(pixels) };
  };
  let cuts = boxes.map(measure);
  while (cuts.length && colors.length + cuts.length < 256) {
    const worst = cuts.reduce((a, b) => (b.score > a.score ? b : a));
    if (!worst.score) break;
    const { box, axis, pixels } = worst;
    box.sort((a, b) => at(a[0], axis) - at(b[0], axis));
    let half = 0,
      cut = 0;
    while (cut < box.length - 1 && half < pixels / 2) half += box[cut++][1];
    cuts = cuts.filter(c => c !== worst);
    cuts.push(measure(box.slice(0, cut)), measure(box.slice(cut)));
  }
  boxes = cuts.map(c => c.box);
  for (const box of boxes) {
    const sum = [0, 0, 0];
    let n = 0;
    for (const [c, w] of box) {
      n += w;
      for (let k = 0; k < 3; k++) sum[k] += at(c, k) * w;
    }
    const [r, g, b] = sum.map(s => Math.round(s / n));
    colors.push((r << 16) | (g << 8) | b);
  }
  const index = new Map<number, number>();
  colors.slice(0, exact).forEach((c, i) => index.set(c, i));
  for (const [c] of all.slice(exact)) {
    let best = 0,
      least = Infinity;
    for (let i = 0; i < colors.length; i++) {
      const d =
        3 * (at(c, 0) - at(colors[i], 0)) ** 2 +
        6 * (at(c, 1) - at(colors[i], 1)) ** 2 +
        (at(c, 2) - at(colors[i], 2)) ** 2;
      if (d < least) [least, best] = [d, i];
    }
    index.set(c, best);
  }
  return { colors, index };
}

/** RGBA pixels, `width` by `height`. */
export interface Pixels {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/** A picture as palette indexes, in PNG rows. */
export interface Indexed {
  width: number;
  height: number;
  colors: number[];
  rows: Uint8Array;
}

/** More colors than this is a photo, which 256 colors would band. */
const MAX_COLORS = 65_536;
/** The most pixels, as a share, that may move by more than `FAR` in a channel. */
const MAX_FAR = 0.005,
  FAR = 16;

/**
 * The picture in at most 256 colors, or null when it must stay true-color: it is transparent, or
 * it holds a photo or a gradient that 256 colors would visibly change. `scale` is the pixels to
 * one unit of the drawing.
 */
export function toPalette({ width, height, data }: Pixels, scale = 1): Indexed | null {
  // A page of fractional size leaves up to one unit uncovered at its edges. That is not
  // transparency: those pixels take the color just inside them.
  const edge = Math.max(1, Math.ceil(scale));
  const colorAt = (x: number, y: number) => {
    let i = (y * width + x) * 4;
    if (data[i + 3] < 255) {
      const inside = (v: number, size: number) =>
        Math.max(0, Math.min(Math.max(v, edge), size - 1 - edge));
      i = (inside(y, height) * width + inside(x, width)) * 4;
      if (x >= edge && y >= edge && x < width - edge && y < height - edge) return -1;
      if (data[i + 3] < 255) return -1;
    }
    return (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
  };
  const count = new Map<number, number>();
  // Neighbors mostly match, so count and look up a run of one color once.
  for (let y = 0, last = -1, run = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = colorAt(x, y);
      if (c < 0) return null;
      if (c !== last) {
        if (run) count.set(last, (count.get(last) ?? 0) + run);
        if (count.size > MAX_COLORS) return null;
        last = c;
        run = 0;
      }
      run++;
      if (y === height - 1 && x === width - 1) count.set(c, (count.get(c) ?? 0) + run);
    }
  const { colors, index } = palette(count);
  let far = 0;
  for (const [c, n] of count) {
    const to = colors[index.get(c)!];
    if ([16, 8, 0].some(k => Math.abs(((c >> k) & 255) - ((to >> k) & 255)) > FAR)) far += n;
  }
  if (far > MAX_FAR * width * height) return null;
  // Rows with filter type 0, which suits a palette.
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0, last = -1, at = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = colorAt(x, y);
      if (c !== last) at = index.get((last = c))!;
      rows[y * (width + 1) + 1 + x] = at;
    }
  return { width, height, colors, rows };
}

/** `img` as PNG bytes. */
export async function palettePng({ width, height, colors, rows }: Indexed) {
  const head = new Uint8Array(13);
  viewOf(head).setUint32(0, width);
  viewOf(head).setUint32(4, height);
  head.set([8, 3], 8);
  return concat(
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', head),
    chunk('PLTE', Uint8Array.from(colors.flatMap(c => [c >> 16, (c >> 8) & 255, c & 255]))),
    chunk('IDAT', await deflate(rows)),
    chunk('IEND', new Uint8Array()),
  );
}

/** The source in the private tag of a PNG's `iCCP` chunk data, or null when it has none. */
export async function readProfileSource(iccp: Uint8Array): Promise<string | null> {
  try {
    const icc = await pipe(iccp.subarray(iccp.indexOf(0) + 2), new DecompressionStream('deflate')),
      v = viewOf(icc);
    for (let i = 0, row = 132; i < v.getUint32(128); i++, row += 12)
      if (ascii.decode(icc.subarray(row, row + 4)) === TAG) {
        const start = v.getUint32(row + 4);
        return new TextDecoder().decode(icc.subarray(start + 12, start + v.getUint32(row + 8)));
      }
  } catch {
    // A damaged profile holds no source.
  }
  return null;
}
