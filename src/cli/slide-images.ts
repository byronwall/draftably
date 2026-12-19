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
import { Budget } from '../model/budget';
import { dataUri, type ImageInfo } from '../model/image-file';
import type { ImageBlock, ImageHref } from '../dsl/slide-blocks';
import type { Deck, Slide, SlideLayout } from '../dsl/slides';
import type { Diagnostic } from '../dsl/compile';
import { fontFiles } from './raster-fonts';

export type ExportKind = 'svg' | 'png' | 'pdf';

/** The long side of an SVG image drawn into a PNG for a PDF. */
const VECTOR_PX = 2048;

/**
 * Pixels one export may decode, all its distinct images together: 200 megapixels, four files at
 * the 50-megapixel limit one image may claim. A header can claim 7000×7000 in 29 bytes, so the
 * budget is checked from the headers before anything is decoded. One `pdf` run of many decks is
 * one export: its decks share one budget (#1027).
 */
export const DECODE_BUDGET = 200_000_000;

/**
 * The pixels `kind` decodes for one image: what resvg or the PDF writer must hold in memory.
 * resvg decodes every raster it draws. PDFKit copies a JPEG's bytes as they are, and may decode
 * a PNG (one with alpha). A GIF, and an SVG in a PDF, are turned into a PNG by resvg first.
 */
function decoded(img: ImageInfo, kind: ExportKind) {
  if (img.type === 'gif') return img.w * img.h;
  if (img.type === 'svg') {
    if (kind !== 'pdf') return 0;
    const k = VECTOR_PX / Math.max(img.w, img.h);
    return Math.round(img.w * k) * Math.round(img.h * k);
  }
  if (img.type === 'webp' || kind === 'svg') return 0;
  return kind === 'pdf' && img.type === 'jpeg' ? 0 : img.w * img.h;
}

/** A file's identity: the same bytes under two `src=` spellings are one file. */
const keys = new WeakMap<Uint8Array, string>();
function keyOf(img: ImageInfo) {
  let key = keys.get(img.bytes);
  if (!key) keys.set(img.bytes, (key = createHash('sha1').update(img.bytes).digest('hex')));
  return key;
}

/** The image blocks of `slides`. */
export const imagesOf = (slides: Slide[]) =>
  slides.flatMap(s => s.blocks.filter((b): b is ImageBlock => b.kind === 'image'));

/** The images an export of the whole deck draws (a PDF, a PPTX, the contact sheet). */
export const deckImages = (deck: Deck) => imagesOf(deck.slides);

/**
 * The images a PNG of one laid slide draws: its own, and on a print page its panels'. A slide's
 * export decodes these and `check` counts these, so the two agree (#1029).
 */
export const slideImages = (l: SlideLayout) =>
  imagesOf([l.slide, ...(l.panels ?? []).map(p => p.layout.slide)]);

/**
 * The image that takes an export of `kind` past `DECODE_BUDGET`, or undefined. `blocks` are the
 * images that export draws: a PDF and a contact sheet draw every slide's, a slide's PNG its own.
 * Each distinct file is decoded once, so it counts once.
 */
function pastBudget(kind: ExportKind, blocks: ImageBlock[], budget = new Budget(DECODE_BUDGET)) {
  const seen = new Set<string>();
  for (const b of blocks) {
    if (!b.img) continue;
    const key = keyOf(b.img);
    if (seen.has(key)) continue;
    seen.add(key);
    if (budget.charge(decoded(b.img, kind)) === 'over') return b;
  }
}

const pastMessage = (b: ImageBlock, what: string) =>
  `Image src="${b.src}" takes the images ${what} decodes past ${DECODE_BUDGET / 1e6} megapixels, the budget of one export. Use smaller images, or fewer.`;

/**
 * `check`'s note for each export the budget refuses, from the images each export draws, so
 * `check` and the export agree: an error for the PDF and for a slide's or page's PNG, a warning
 * for the contact sheet (`inspect --sheet`), which draws every slide's images at once. A continued
 * slide's parts draw the same figures, so it gets one note.
 */
export function budgetNotes(deck: Deck, laid: SlideLayout[]): Diagnostic[] {
  const note = (
    level: Diagnostic['level'],
    b: ImageBlock | undefined,
    what: string,
    ids: string[],
  ) => (b ? [{ level, code: 'image-src', message: pastMessage(b, what), line: b.line, ids }] : []);
  const all = deckImages(deck);
  return [
    ...note('error', pastBudget('pdf', all), 'a PDF of this deck', []),
    ...laid
      .filter((l, i) => laid.findIndex(o => o.slide.id === l.slide.id) === i)
      .flatMap(l =>
        note('error', pastBudget('png', slideImages(l)), `a PNG of slide ${l.name}`, [l.slide.id]),
      ),
    ...note('warning', pastBudget('png', all), 'inspect --sheet', []),
  ];
}

/**
 * How an export of `kind` draws the images of `blocks`, the images it draws (`imagesOf`). Each
 * distinct file is decoded at most once, and an export whose files would decode past
 * `DECODE_BUDGET` is refused before any is. A run that exports several decks passes one `budget`
 * to each call, so their images count together.
 */
export async function exportHref(
  kind: ExportKind,
  blocks: ImageBlock[],
  budget?: Budget,
): Promise<ImageHref> {
  const past = pastBudget(kind, blocks, budget);
  if (past) throw Error(`Line ${past.line}: ${pastMessage(past, 'this export')} [image-src]`);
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
