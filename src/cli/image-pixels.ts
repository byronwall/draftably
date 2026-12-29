/**
 * The pixels of a PNG, JPEG or WebP, for the source strip. A posted picture comes back as a JPEG
 * or WebP: resvg, which the CLI already has, decodes the JPEG, and libwebp the WebP.
 */
import type { Pixels } from '../model/strip';
import { imageKind } from '../model/embed';
import { readPngPixels } from './png-pixels';

/** Most pixels to decode: over any size a host serves, and under 1 GB of memory. */
const MAX_PIXELS = 100_000_000;

/** A JPEG's size from its frame header, or null when it has none. */
function jpegSize(b: Uint8Array) {
  for (let at = 2; at + 9 < b.length && b[at] === 0xff;) {
    const kind = b[at + 1];
    // Fill bytes before a marker.
    if (kind === 0xff) {
      at++;
      continue;
    }
    // SOF0 to SOF15, without the tables that share the range (DHT, JPG and DAC).
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind))
      return { h: (b[at + 5] << 8) | b[at + 6], w: (b[at + 7] << 8) | b[at + 8] };
    at += 2 + ((b[at + 2] << 8) | b[at + 3]);
  }
  return null;
}

async function readJpeg(bytes: Uint8Array): Promise<Pixels | null> {
  const size = jpegSize(bytes);
  if (!size?.w || !size.h || size.w * size.h > MAX_PIXELS) return null;
  const { Resvg } = await import('@resvg/resvg-js'),
    href = `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`,
    { w, h } = size;
  const drawn = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image width="${w}" height="${h}" image-rendering="optimizeSpeed" href="${href}"/></svg>`,
    { font: { loadSystemFonts: false } },
  ).render();
  return { width: drawn.width, height: drawn.height, data: drawn.pixels };
}

async function readWebp(bytes: Uint8Array): Promise<Pixels | null> {
  const { default: webp } = await import('@cwasm/webp');
  return webp.decode(bytes);
}

/** The image's pixels, or null when it is no image this reads or the file is damaged. */
export async function readImagePixels(bytes: Uint8Array): Promise<Pixels | null> {
  try {
    const kind = imageKind(bytes);
    if (kind === 'png') return readPngPixels(bytes);
    if (kind === 'jpeg') return await readJpeg(bytes);
    if (kind === 'webp') return await readWebp(bytes);
  } catch {
    // A damaged file holds nothing to read.
  }
  return null;
}
