/**
 * How a CLI export carries a slide's images. Every format embeds the file, so the export stands
 * alone; what each renderer can draw decides the bytes:
 *
 * - A GIF draws its first frame everywhere: it is turned into a PNG once, by resvg.
 * - PDFKit draws PNG and JPEG only, so a PDF gets an SVG as a PNG of it (2048 px on its long side).
 * - resvg, which draws PNG and PDF exports, has no WebP decoder: there a WebP draws a placeholder,
 *   and `check` says so (`image-format`). An SVG export keeps it, since browsers draw WebP.
 */
import { createHash } from 'node:crypto';
import { dataUri, type ImageInfo } from '../model/image-file';
import type { ImageBlock, ImageHref } from '../dsl/slide-blocks';
import type { Deck } from '../dsl/slides';
import { fontFiles } from './raster-fonts';

export type ExportKind = 'svg' | 'png' | 'pdf';

/** The long side of an SVG image drawn into a PNG for a PDF. */
const VECTOR_PX = 2048;

/**
 * Pixels one export may decode, all its distinct images together: 200 megapixels, four files at
 * the 50-megapixel limit one image may claim. A header can claim 7000×7000 in 29 bytes, so the
 * budget is checked from the headers before anything is decoded.
 */
export const DECODE_BUDGET = 200_000_000;

/** The pixels `kind` decodes for one image: what resvg or the PDF writer must hold in memory. */
function decoded(img: ImageInfo, kind: ExportKind) {
  if (img.type === 'gif') return img.w * img.h;
  if (img.type === 'svg') {
    if (kind !== 'pdf') return 0;
    const k = VECTOR_PX / Math.max(img.w, img.h);
    return Math.round(img.w * k) * Math.round(img.h * k);
  }
  return kind === 'svg' || img.type === 'webp' ? 0 : img.w * img.h;
}

/** A file's identity: the same bytes under two `src=` spellings are one file. */
const keys = new WeakMap<Uint8Array, string>();
function keyOf(img: ImageInfo) {
  let key = keys.get(img.bytes);
  if (!key) keys.set(img.bytes, (key = createHash('sha1').update(img.bytes).digest('hex')));
  return key;
}

/** The image blocks of every slide of a deck. */
export const deckImages = (deck: Deck) =>
  deck.slides.flatMap(s => s.blocks.filter((b): b is ImageBlock => b.kind === 'image'));

/**
 * How an export of `kind` draws the images of `blocks`. Each distinct file is decoded at most once,
 * and an export whose files would decode past `DECODE_BUDGET` is refused before any is.
 */
export async function exportHref(kind: ExportKind, blocks: ImageBlock[]): Promise<ImageHref> {
  const seen = new Set<string>();
  let total = 0;
  for (const b of blocks) {
    if (!b.img) continue;
    const key = keyOf(b.img);
    if (seen.has(key)) continue;
    seen.add(key);
    total += decoded(b.img, kind);
    if (total > DECODE_BUDGET)
      throw Error(
        `Line ${b.line}: image src="${b.src}" takes the images this export decodes past ${DECODE_BUDGET / 1e6} megapixels, the budget of one export. Use smaller images, or fewer. [image-src]`,
      );
  }
  const { Resvg } = await import('@resvg/resvg-js'),
    cache = new Map<string, string | undefined>();
  const png = (img: ImageInfo, w: number, h: number) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image width="${w}" height="${h}" preserveAspectRatio="none" href="${dataUri(img)}"/></svg>`,
      r = new Resvg(svg, {
        font: {
          fontFiles: Object.values(fontFiles()),
          loadSystemFonts: false,
          defaultFontFamily: 'Inter',
        },
      });
    return dataUri({ mime: 'image/png', bytes: r.render().asPng() });
  };
  return img => {
    const key = keyOf(img);
    if (cache.has(key)) return cache.get(key);
    let out: string | undefined;
    if (img.type === 'webp') out = kind === 'svg' ? dataUri(img) : undefined;
    else if (img.type === 'gif') out = png(img, img.w, img.h);
    else if (img.type === 'svg' && kind === 'pdf') {
      const k = VECTOR_PX / Math.max(img.w, img.h);
      out = png(img, Math.max(1, Math.round(img.w * k)), Math.max(1, Math.round(img.h * k)));
    } else out = dataUri(img);
    cache.set(key, out);
    return out;
  };
}
