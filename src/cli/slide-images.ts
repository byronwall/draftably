/**
 * How a CLI export carries a slide's images. Every format embeds the file, so the export stands
 * alone; what each renderer can draw decides the bytes:
 *
 * - A GIF draws its first frame everywhere: it is turned into a PNG once, by resvg.
 * - PDFKit draws PNG and JPEG only, so a PDF gets an SVG as a PNG of it (2048 px on its long side).
 * - resvg, which draws PNG and PDF exports, has no WebP decoder: there a WebP draws a placeholder,
 *   and `check` says so (`image-format`). An SVG export keeps it, since browsers draw WebP.
 */
import { dataUri, type ImageInfo } from '../model/image-file';
import type { ImageHref } from '../dsl/slide-blocks';
import { fontFiles } from './raster-fonts';

export type ExportKind = 'svg' | 'png' | 'pdf';

/** The long side of an SVG image drawn into a PNG for a PDF. */
const VECTOR_PX = 2048;

export async function exportHref(kind: ExportKind): Promise<ImageHref> {
  const { Resvg } = await import('@resvg/resvg-js'),
    cache = new WeakMap<ImageInfo, string | undefined>();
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
    if (cache.has(img)) return cache.get(img);
    let out: string | undefined;
    if (img.type === 'webp') out = kind === 'svg' ? dataUri(img) : undefined;
    else if (img.type === 'gif') out = png(img, img.w, img.h);
    else if (img.type === 'svg' && kind === 'pdf') {
      const k = VECTOR_PX / Math.max(img.w, img.h);
      out = png(img, Math.max(1, Math.round(img.w * k)), Math.max(1, Math.round(img.h * k)));
    } else out = dataUri(img);
    cache.set(img, out);
    return out;
  };
}
