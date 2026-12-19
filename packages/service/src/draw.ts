/**
 * Drawing for every route: GET image URLs now, the REST API and MCP tools later. SVG comes from
 * `@draftably/runtime`; PNG from `drawPng` (`src/model/raster.ts`), the function the CLI uses,
 * run on resvg-wasm with the CLI's TrueType fonts, so a PNG matches `draftably inspect --png`.
 */
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import wasm from '@resvg/resvg-wasm/index_bg.wasm';
import { renderSvg, type Geometry } from '@draftably/runtime';
import { MAX_SOURCE_BYTES, SourceError, webLinks } from '../../../src/lib/render-url';
import { DslError, formatSource, readSource } from '../../../src/dsl/syntax';
import {
  deckFaces,
  deckPageSvg,
  hasSlides,
  layoutDeck,
  parseDeck,
  type DeckLayout,
} from '../../../src/dsl/slides';
import { faceRule, type FaceId } from '../../../src/model/fonts';
import { base64 } from '../../../src/model/image-file';
import { withSourceStrip } from '../../../src/model/strip';
import { drawPng, svgSize, type Step } from '../../../src/model/raster';
import { growSvg, type Mark } from '../../../src/model/report';
import { DiagramError } from './errors';
import { toDraft } from './mermaid';
import { byteSize, note, span } from './obs';
import sans500 from '../../../src/cli/fonts/inter-latin-500-normal.ttf';
import sans600 from '../../../src/cli/fonts/inter-latin-600-normal.ttf';
import serif600 from '../../../src/cli/fonts/source-serif-4-latin-600-normal.ttf';
import mono500 from '../../../src/cli/fonts/jetbrains-mono-latin-500-normal.ttf';
import sans400 from '../../../src/cli/fonts/inter-latin-400-normal.ttf';
import sans700 from '../../../src/cli/fonts/inter-latin-700-normal.ttf';
import sans400i from '../../../src/cli/fonts/inter-latin-400-italic.ttf';

export type Format = 'svg' | 'png';

/** The format when a call names none: PNG, which an agent can look at. REST and MCP share it. */
export const DEFAULT_FORMAT: Format = 'png';

export interface DrawOptions {
  /** The source language; detected when not given. */
  type?: string | null;
  scheme: 'light' | 'dark';
  /** PNG only: pixels per SVG unit. */
  scale: number;
  /** A file of slides or panels only: the page to draw; the first when not given. */
  page?: string | null;
}

/**
 * The most pixels a PNG may have. resvg-wasm peaks at about 8.5 bytes a pixel (the pixmap plus
 * PNG encoding), and wasm memory never shrinks: 8 M pixels is about 70 MB of the isolate's 128 MB,
 * leaving room for the runtime and Mermaid. The largest example at scale 2 is 7.3 M.
 */
export const MAX_PIXELS = 8_000_000;

/**
 * The most steps routing and label placement may take for one drawing or check (`maxRouteWork`).
 * It counts work, not time: a Worker stops its clock during CPU work, and the same source must
 * always draw the same. Measured cold in Node on an M-series Mac: every file in the repository
 * draws in full under it, byte for byte as the CLI draws it; grouped layered DAGs of 20 to 100
 * nodes (up to 364 links) come back rough or stopped in under 2.8 s, and are checked in under 1 s.
 */
export const ROUTE_WORK = 16_000_000;

/** Options from a query string or JSON body, with defaults; anything else is refused. */
export function drawOptions(get: (key: string) => string | null | undefined): DrawOptions {
  const scheme = get('scheme') ?? 'light';
  if (scheme !== 'light' && scheme !== 'dark')
    throw new SourceError('scheme must be light or dark.');
  const scale = Number(get('scale') ?? 2);
  if (![1, 2, 3, 4].includes(scale)) throw new SourceError('scale must be 1, 2, 3 or 4.');
  const type = get('type') || null;
  if (type && type !== 'draftably' && type !== 'mermaid')
    throw new SourceError('type must be draftably or mermaid.');
  return { type, scheme, scale, page: get('page') || null };
}

/**
 * The scale when a caller names none: 2 for a diagram, and 1 for a slide or page, which is
 * already large. The CLI's `inspect --png` uses the same two.
 */
export const defaultScale = (source: string, type?: string | null) =>
  type !== 'mermaid' && isDeck(source) ? 1 : 2;

/** Draw `source` as SVG, or throw a SourceError with the first diagnostic. */
/** A diagnostic as the runtime gives it. */
export interface RuntimeNote {
  severity: string;
  message: string;
  code?: string;
  /** For `DRAFT_ROUTE_UNFINISHED`: how routing ended, `rough` or `stopped`. */
  nativeCode?: string;
  location?: { line?: number };
  /** The nodes, groups or lines the note is about, as the renderer names them. */
  itemIds?: readonly string[];
}

/**
 * The SVG for Draftably `source`, or a DiagramError naming the first error. `notes`, when given,
 * collects the renderer's warnings and info, such as a link it dropped.
 */
export async function drawSvg(source: string, opts: DrawOptions, notes?: RuntimeNote[]) {
  return (await drawWithGeometry(source, opts, notes)).svg;
}

/** `drawSvg`, with where each node, group and line was drawn. */
export function drawWithGeometry(source: string, opts: DrawOptions, notes?: RuntimeNote[]) {
  return span('render.svg', { source_bytes: byteSize(source), scheme: opts.scheme }, async s => {
    const result = await renderSvg(source, {
      colorScheme: opts.scheme,
      page: opts.page,
      links: webLinks(source),
      limits: { maxSourceBytes: MAX_SOURCE_BYTES, maxRouteWork: ROUTE_WORK },
    });
    if (!result.ok) {
      const d = result.diagnostics.find(x => x.severity === 'error') ?? result.diagnostics[0];
      const loc = d?.location;
      const at = loc?.line ? `line ${loc.line}${loc.column ? `, column ${loc.column}` : ''}: ` : '';
      // The line itself, so a reader of the error image sees what to fix without the source.
      const text = loc?.line ? source.split('\n')[loc.line - 1]?.trim() : '';
      const quoted = text ? `\n> ${text.slice(0, 200)}` : '';
      throw new DiagramError(
        at + (d?.message ?? 'The diagram did not render.') + quoted,
        d?.code ?? 'unknown',
      );
    }
    // A note about one item with no line of its own (a blocked link) gets the line it is declared on.
    const lines = new Map(result.value.items.map(i => [i.id, i.line]));
    notes?.push(
      ...result.diagnostics
        .filter(d => d.severity !== 'error')
        .map(d => {
          const line = d.location ? undefined : lines.get(d.itemIds?.[0] ?? '');
          return d.itemIds?.length === 1 && line ? { ...d, location: { line } } : d;
        }),
    );
    s.setAttribute('svg_bytes', byteSize(result.value.svg));
    const { svg, geometry, page, pages } = result.value;
    return { svg, geometry, page, first: pages[0] ?? null };
  });
}

const TTF: Record<FaceId, ArrayBuffer> = {
  'sans-500': sans500,
  'sans-600': sans600,
  'serif-600': serif600,
  'mono-500': mono500,
  'sans-400': sans400,
  'sans-700': sans700,
  'sans-400-italic': sans400i,
};

/**
 * A deck's `@font-face` rules from the CLI's TrueType files, so its SVG draws in its own faces
 * wherever it shows, and a mark's emoji still falls back to the viewer's fonts.
 */
const deckFontCss = (deck: DeckLayout) =>
  deckFaces(deck.slides)
    .map(id => faceRule(id, `data:font/ttf;base64,${base64(new Uint8Array(TTF[id]))}`, 'truetype'))
    .join('');

let ready: Promise<unknown> | undefined;
const engine = {
  Resvg,
  fonts: {
    fontBuffers: [sans500, sans600, serif600, mono500, sans400, sans700, sans400i].map(
      b => new Uint8Array(b),
    ),
  },
};

function checkPixels(svg: string, scale: number) {
  const { w, h } = svgSize(svg);
  note({ pixels: Math.round(w * h * scale * scale) });
  if (w * h * scale * scale > MAX_PIXELS)
    throw new SourceError(
      `The PNG would be ${w * scale} × ${h * scale} pixels, over the ${MAX_PIXELS / 1e6} M pixel limit. Use a smaller scale or SVG.`,
    );
}

/** The largest scale whose PNG of `svg` fits MAX_PIXELS. */
function fitScale(svg: string) {
  const { w, h } = svgSize(svg);
  return Math.floor(Math.sqrt(MAX_PIXELS / (w * h)) * 100) / 100;
}

/**
 * `svg` as a PNG at `scale`, with `source` in it when given; refused above MAX_PIXELS. `strip`
 * also writes the source into a band of pixels below the drawing.
 */
async function png(svg: string, scale: number, source?: string, strip = true) {
  // Check the size before the strip too: building the strip for a huge drawing costs memory.
  await span('png.pixels', { scale }, () => checkPixels(svg, scale));
  const step: Step = (name, fn) =>
    span(`png.${name}`, name === 'rasterize' ? { scale, cold: !ready } : { scale }, async s => {
      if (name === 'rasterize') await (ready ??= initWasm(wasm));
      const out = await fn();
      if (out instanceof Uint8Array) s.setAttribute('png_bytes', out.length);
      // The strip makes the drawing taller: check again before resvg allocates the image.
      else if (typeof out === 'string') checkPixels(out, scale);
      return out;
    });
  return drawPng(engine, svg, { scale, source, strip, step });
}

/**
 * Draw `source` (Draftably or Mermaid) as `format`. A PNG carries the Draftably source as
 * `draftably inspect --png` writes it: in a metadata chunk and in a faint pixel strip below the
 * drawing, so `draftably open` reads it back, also for a Mermaid input.
 */
export async function draw(
  source: string,
  format: Format,
  opts: DrawOptions,
  notes?: RuntimeNote[],
) {
  const { draft } = await toDraft(source, opts.type);
  // `page` is the page drawn and `first` the file's first, or null for a diagram.
  const { svg, page, first } = await drawWithGeometry(draft, opts, notes);
  const body = await (async () => {
    if (format === 'svg') return svg;
    if (!isDeck(draft)) return png(svg, opts.scale, formatSource(draft));
    // A page keeps its source in the PNG's metadata only, as the CLI writes a slide. A large
    // poster is past the limit even at its own size, so scale 1 is reduced to fit.
    const scale = opts.scale === 1 ? Math.min(1, fitScale(svg)) : opts.scale;
    return png(svg, scale, formatSource(draft), false);
  })();
  return { body, page, first };
}

/**
 * A report's source drawn with `overlay` (its marks) on top, on a canvas grown to hold the
 * `marks` that pass the drawing's edges. The PNG takes scale 2, or less when the image would pass
 * MAX_PIXELS.
 */
/** Whether `source` is a deck. A source that does not read is not: the diagram check reports it. */
export function isDeck(source: string) {
  try {
    return hasSlides(readSource(source));
  } catch (error) {
    if (error instanceof DslError) return false;
    throw error;
  }
}

/** A deck's page, or a DiagramError the routes report as a source that does not draw. */
export async function drawSlide(source: string, slide?: string, fonts = false) {
  try {
    const deck = await layoutDeck(parseDeck(source));
    return deckPageSvg(deck, slide, fonts ? deckFontCss(deck) : '');
  } catch (error) {
    if (error instanceof DslError) throw new DiagramError(error.message, 'deck');
    throw error;
  }
}

export async function drawMarked(
  source: string,
  marks: Mark[],
  overlay: (geometry: Geometry | null) => string,
  format: Format,
  slide?: string,
) {
  // A deck draws the page the report names, as `inspect file#slide` does; it has no geometry.
  const { svg: drawn, geometry } = isDeck(source)
    ? { svg: await drawSlide(source, slide, format === 'svg'), geometry: null }
    : await drawWithGeometry(source, { scheme: 'light', scale: 1 });
  // A function, so `$&` in a mark's text is not read as a replacement pattern.
  const svg = growSvg(drawn, marks).replace(/<\/svg>\s*$/, () => `${overlay(geometry)}</svg>`);
  if (format === 'svg') return svg;
  return png(svg, Math.min(2, fitScale(svg)));
}

/**
 * The largest scale (4 down to 1) whose PNG of `svg` fits MAX_PIXELS, measured the way `draw()`
 * measures it: before and after the source strip. 0 when no scale fits.
 */
export async function maxPngScale(svg: string, draft: string) {
  const kept = formatSource(draft),
    pages = isDeck(draft);
  for (const scale of [4, 3, 2, 1]) {
    const { w, h } = svgSize(svg);
    if (w * h * scale * scale > MAX_PIXELS) continue;
    if (pages) return scale;
    const full = svgSize(await withSourceStrip(svg, kept, scale));
    if (full.w * full.h * scale * scale <= MAX_PIXELS) return scale;
  }
  // A page always draws at scale 1, reduced to fit when it must be.
  return pages ? 1 : 0;
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A small SVG that shows the error, so an image tag shows why instead of a broken icon. */
export function errorSvg(message: string) {
  const lines = message.split('\n').flatMap(p => p.match(/.{1,70}(\s|$)|.{70}/g) ?? [p]);
  const h = 40 + lines.length * 20;
  const text = (y: number, attrs: string, s: string) =>
    `<text x="16" y="${y}" ${attrs}>${esc(s)}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="${h}" viewBox="0 0 560 ${h}">` +
    `<rect width="560" height="${h}" rx="6" fill="#fff4f2" stroke="#d4553f"/>` +
    text(
      28,
      'font-family="Inter" font-size="14" font-weight="600" fill="#9b2c1c"',
      'Draftably could not draw this diagram',
    ) +
    lines
      .map((l, i) =>
        text(52 + i * 20, 'font-family="JetBrains Mono" font-size="13" fill="#3b1a14"', l.trim()),
      )
      .join('') +
    `</svg>`
  );
}

/** The error drawn in the format the caller asked for. */
export async function errorImage(message: string, format: Format) {
  const svg = errorSvg(message);
  return format === 'svg' ? svg : png(svg, 2);
}
