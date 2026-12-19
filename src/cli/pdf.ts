/**
 * `draftably pdf`: a set of diagrams as one vector PDF. PDFKit draws one page per diagram (or per
 * emphasis state) from the same SVG `inspect --svg` draws, then pdf-lib adds bookmarks and
 * attaches each file's `.draft` source, which `check` and `open` read back.
 */
// The editor's declaration build reaches this file but not src/*.d.ts, so name the types here.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./svg-to-pdfkit.d.ts" />
import fs from 'node:fs';
import path from 'node:path';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFRawStream,
  PDFString,
  type PDFRef,
} from 'pdf-lib';
import { compile } from '../dsl/compile';
import { projectScene } from '../dsl/project';
import { inlineSources } from '../dsl/inline-sources';
import { formatSource } from '../dsl/syntax';
import type { CodeFiles } from '../model/code-src';
import { cliRootName, readCodeFiles, readImageFiles } from '../server/code-files';
import type { ImageFiles } from '../model/image-file';
import { Budget } from '../model/budget';
import { DECODE_BUDGET, exportHref, imagesOf } from './slide-images';
import { gitRoot } from '../server/file-session';
import { FACES, type FaceId } from '../model/fonts';
import { withState } from '../model/status';
import { svgHref } from './links';
import { fontFiles } from './raster-fonts';
import { renderSlideSvg, renderSvg } from './svg';
import { hasSlides, layoutDeck, MAX_PAGES, parseDeck } from '../dsl/slides';
import { readSource } from '../dsl/syntax';

export type PdfOrder = 'name' | 'title' | 'given';
export type PdfPage = 'fit' | 'letter' | 'a4' | 'slide';
export const PDF_ORDERS: PdfOrder[] = ['name', 'title', 'given'];
export const PDF_PAGES: PdfPage[] = ['fit', 'letter', 'a4', 'slide'];

export interface PdfOptions {
  order?: PdfOrder;
  page?: PdfPage;
  /** The PDF's title, and the heading of its contents page; by default the one file's title. */
  title?: string;
  /** A contents page first, listing every page. Off by default, so a deck opens on its first slide. */
  contents?: boolean;
  /** A page per build step of a slide. Off by default: each slide prints once, whole. */
  builds?: boolean;
  /** Notes pages: each slide on a portrait page above its `say` lines, as slide tools print them. */
  notes?: boolean;
  /** One page per emphasis state. */
  states?: boolean;
  /** Attach each file's source; on unless set false. */
  source?: boolean;
}

/** A diagram to print: the name it is listed and attached under, and its source. */
export interface PdfInput {
  name: string;
  source: string;
  /** The files its `src=` code nodes name; see `readCodeFiles`. */
  files?: CodeFiles;
  /** The files its slide `image` lines name; see `readImageFiles`. */
  images?: ImageFiles;
}

/** Fixed page sizes in CSS pixels (96 per inch), portrait; slide is 16:9 and always landscape. */
const SIZES = { letter: [816, 1056], a4: [794, 1123], slide: [1280, 720] } as const;
const MARGIN = 48;
/** Points per CSS pixel. */
const PX = 0.75;
/** Cover layout in CSS pixels: page padding, the heading on the first page, one contents row. */
const COVER_PAD = 72,
  COVER_HEAD = 38.4 + 6 + 20.3 + 36 + 18.85 + 10,
  COVER_ROW = 29.3;

/**
 * The contents page's size, from the first page it lists: the notes page's, a document's own
 * page under `fit`, else Letter (or the fixed size) turned to the first page.
 */
const coverSize = (page: PdfPage, first: Sheet) =>
  first.notes
    ? page === 'a4'
      ? SIZES.a4
      : SIZES.letter
    : page === 'fit' && first.exact && first.w <= SIZES.a4[0] * 1.1
      ? [first.w, first.h]
      : pageSize(page === 'fit' ? 'letter' : page, first.w, first.h);

/** The first contents row on each cover page; each page holds as many rows as fit. */
function coverStarts(page: PdfPage, pages: Sheet[]) {
  const h = coverSize(page, pages[0])[1],
    rows = pages.length,
    starts: number[] = [];
  for (let at = 0; at < rows;) {
    starts.push(at);
    at += Math.floor((h - COVER_PAD * 2 - (starts.length === 1 ? COVER_HEAD : 0)) / COVER_ROW);
  }
  return starts;
}

export const isPdfName = (name: string) => /\.pdf$/i.test(name);

/** `.draft` files from files and folders, as given; a folder's files by name. */
export function pdfInputs(args: string[]): PdfInput[] {
  const files = args.flatMap(f =>
    fs.statSync(path.resolve(f), { throwIfNoEntry: false })?.isDirectory()
      ? fs
          .readdirSync(path.resolve(f))
          .filter(n => n.endsWith('.draft'))
          .sort()
          .map(n => path.join(f, n))
      : [f],
  );
  return files.map(f => {
    const full = path.resolve(f),
      root = gitRoot(path.dirname(full));
    return pdfInput(f, full, root, cliRootName(root));
  });
}

/**
 * One `.draft` file on disk as a PDF input: its source, and the code and image files its `src=`
 * lines name inside `root`. The CLI and the viewer's PDF export both read a file this way.
 */
export function pdfInput(name: string, full: string, root: string, rootName?: string): PdfInput {
  const source = fs.readFileSync(full, 'utf8');
  return {
    name,
    source,
    files: readCodeFiles(source, full, root, rootName),
    images: readImageFiles(source, full, root, rootName),
  };
}

interface Sheet {
  title: string;
  svg: string;
  w: number;
  h: number;
  /** A print page: `fit` keeps its size to the hundredth of a point, not rounded up. */
  exact?: boolean;
  /** A notes page: the slide above these `say` lines. */
  notes?: string[];
}

/** Each input's pages; throws naming the first file with errors, before anything is printed. */
async function sheets(inputs: PdfInput[], opts: PdfOptions) {
  // The run's decks decode their images into one PDF: one budget for all of them (#1027).
  const pixels = new Budget(DECODE_BUDGET),
    drawn = [];
  for (const input of inputs) {
    // Name the file, so the person exporting knows which one to fix or leave out.
    const fail = (lines: string[]) => {
      throw Error(`${input.name} has errors; fix them or leave it out. ${lines.join(' ')}`);
    };
    if (hasSlides(readSource(input.source))) {
      drawn.push(await deckSheets(input, fail, opts, pixels));
      continue;
    }
    const scene = await compile(input.source, input.files).catch((e: Error) => fail([e.message]));
    const errors = scene.diagnostics.filter(d => d.level === 'error');
    if (errors.length) fail(errors.map(d => `${d.line ? `Line ${d.line}: ` : ''}${d.message}`));
    const doc = projectScene(scene),
      title = doc.appearance.heading?.title || doc.title || path.basename(input.name, '.draft');
    const states = opts.states ? (doc.appearance.states ?? []) : [];
    const pages: Sheet[] = (states.length ? states : [undefined]).map(state => {
      // Links are written as `inspect --svg` writes them: joined to a URL `link-base`.
      const svg = renderSvg(state ? withState(doc, state.id) : doc, {
        href: svgHref(scene, input.name),
      });
      const [, w, h] = /width="([\d.]+)" height="([\d.]+)"/.exec(svg)!.map(Number);
      return { title: state ? `${title}: ${state.label}` : title, svg, w, h };
    });
    drawn.push({ input, title, pages });
  }
  const pages = drawn.reduce((n, d) => n + d.pages.length, 0);
  if (pages > MAX_PAGES)
    throw Error(`Limit: ${MAX_PAGES} pages in a PDF; these files make ${pages}. Print fewer.`);
  if (opts.order === 'name')
    drawn.sort((a, b) => path.basename(a.input.name).localeCompare(path.basename(b.input.name)));
  else if (opts.order === 'title') drawn.sort((a, b) => a.title.localeCompare(b.title));
  return drawn;
}

/**
 * A deck's pages, from the one layout `inspect` and `check` use: one per slide at the deck's page
 * size, the whole slide. `builds` prints a page per build step instead, and `notes` a notes page
 * per slide. A poster or document has no notes, so it prints its pages.
 */
async function deckSheets(
  input: PdfInput,
  fail: (lines: string[]) => never,
  opts: Pick<PdfOptions, 'builds' | 'notes'>,
  pixels: Budget,
) {
  const deck = (() => {
    try {
      return parseDeck(input.source, input.files, input.images);
    } catch (e) {
      return fail([(e as Error).message]);
    }
  })();
  const laid = await layoutDeck(deck),
    errors = laid.diagnostics.filter(d => d.level === 'error');
  if (errors.length) fail(errors.map(d => `${d.line ? `Line ${d.line}: ` : ''}${d.message}`));
  const exact = !!deck.page.print,
    notes = !!opts.notes && !exact,
    builds = !!opts.builds && !notes,
    stepsOf = (l: (typeof laid.slides)[number]) =>
      builds && l.steps.length ? l.steps.map((_, k) => k) : [undefined];
  const pages = laid.slides.reduce((n, l) => n + stepsOf(l).length, 0);
  if (pages > MAX_PAGES)
    fail([`Limit: ${MAX_PAGES} pages in a PDF; the deck makes ${pages}. Use fewer build steps.`]);
  const title = deck.title || path.basename(input.name, '.draft'),
    { w, h } = deck.page,
    href = await exportHref('pdf', imagesOf(deck.slides), pixels).catch((e: Error) => {
      throw Error(`${input.name}: ${e.message}`);
    });
  // A print page shares the deck's title, so its panels' titles name it.
  const named = (l: (typeof laid.slides)[number], i: number) =>
    exact
      ? l.panels
          ?.map(p => p.layout.slide.title)
          .filter(Boolean)
          .join(' · ') || `Page ${i + 1}`
      : l.slide.title || l.name;
  const sheets: Sheet[] = laid.slides.flatMap((l, i) =>
    stepsOf(l).map(k => ({
      title: `${named(l, i)}${k === undefined ? '' : ` (${k + 1}/${l.steps.length})`}`,
      svg: renderSlideSvg(l, k, href),
      w,
      h,
      exact,
      ...(notes ? { notes: l.slide.say } : {}),
    })),
  );
  return { input, title, pages: sheets, slides: exact ? 0 : laid.slides.length };
}

/** A page's size: the diagram's own, or the fixed size turned to the diagram's orientation. */
function pageSize(page: PdfPage, w: number, h: number, exact = false) {
  if (page === 'fit') return exact ? [w, h] : [Math.ceil(w), Math.ceil(h)];
  const [a, b] = SIZES[page];
  return page === 'slide' || w > h ? [Math.max(a, b), Math.min(a, b)] : [a, b];
}

/** PDFKit's loaded font, for the line metrics its type definitions leave out. */
interface LoadedFont {
  ascender: number;
  descender: number;
}

/**
 * Draw the cover pages and one page per sheet with PDFKit. Sizes are CSS pixels, as the diagrams
 * are, drawn as points (96 px to 72 pt), so a page prints at the size the viewer shows.
 */
async function draw(
  pages: Sheet[],
  opts: PdfOptions,
  title: string,
  starts: number[],
  held: string,
) {
  const [{ default: PDFDocument }, { default: SVGtoPDF }] = await Promise.all([
    import('pdfkit'),
    import('svg-to-pdfkit'),
  ]);
  const doc = new PDFDocument({ autoFirstPage: false, compress: true }),
    chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise(resolve => doc.on('end', resolve));
  const fonts = fontFiles();
  for (const [id, file] of Object.entries(fonts)) doc.registerFont(id, file);
  const add = (w: number, h: number) => doc.addPage({ size: [w * PX, h * PX], margin: 0 });
  const page = opts.page ?? 'fit';

  // One line of text in a CSS line box `lh` tall whose top is at `top`. The cover and notes are
  // laid out in pixels but drawn in points: PDFKit starts a new page for text below the page's
  // height in points, so it must not run under a scale.
  const line = (text: string, x: number, top: number, size: number, lh: number, o = {}) => {
    const f = (doc as unknown as { _font: LoadedFont })._font,
      content = ((f.ascender - f.descender) / 1000) * size;
    doc
      .fontSize(size * PX)
      // A width wraps PDFKit's text, so a height holds it to one line, with its ellipsis.
      .text(text, x * PX, (top + (lh - content) / 2) * PX, {
        lineBreak: false,
        height: lh * PX,
        ...o,
      });
  };
  const cover = starts.length;
  if (cover) {
    const [w, h] = coverSize(page, pages[0]);
    for (let c = 0; c < cover; c++) {
      add(w, h);
      let y = COVER_PAD;
      if (!c) {
        doc.font('sans-600').fillColor('#1f2933');
        line(title, 80, y, 32, 38.4, { width: (w - 160) * PX, ellipsis: true });
        y += 38.4 + 6;
        doc.font('sans-500').fillColor('#6b7785');
        line(held, 80, y, 14, 20.3);
        y += 20.3 + 36;
        doc.font('sans-600');
        line('CONTENTS', 80, y, 13, 18.85, { characterSpacing: 13 * 0.06 * PX });
        y += 18.85 + 10;
      }
      const right = w - 80;
      pages.slice(starts[c], starts[c + 1]).forEach((p, at) => {
        const i = starts[c] + at,
          n = String(cover + i + 1);
        doc.font('sans-500').fillColor('#1f2933');
        const nw = doc.fontSize(14 * PX).widthOfString(n) / PX;
        line(p.title, 80, y + 4, 14, 20.3, { width: (right - nw - 12 - 80) * PX, ellipsis: true });
        doc.fillColor('#6b7785');
        line(n, right - nw, y + 4, 14, 20.3);
        doc.goTo(80 * PX, y * PX, (right - 80) * PX, (COVER_ROW - 1) * PX, `page-${i}`);
        doc.rect(80 * PX, (y + COVER_ROW - 1) * PX, (right - 80) * PX, PX).fill('#e6e9ee');
        y += COVER_ROW;
      });
    }
  }

  const notes = pages.filter(p => p.notes).length;
  let noted = 0;
  pages.forEach((p, i) => {
    if (p.notes) return notesPage(p, i, notes);
    const [w, h] = pageSize(page, p.w, p.h, p.exact);
    // A fixed page scales the drawing to fit inside the margins, never past its own size.
    const scale = page === 'fit' ? 1 : Math.min(1, (w - MARGIN * 2) / p.w, (h - MARGIN * 2) / p.h);
    add(w, h).scale(PX);
    doc.addNamedDestination(`page-${i}`);
    drawSvg(p, scale, (w - p.w * scale) / 2, (h - p.h * scale) / 2);
  });

  /** `p`'s SVG at `scale`, its top left at (x, y) in CSS pixels, under a scale of `PX`. */
  function drawSvg(p: Sheet, scale: number, x: number, y: number) {
    // svg-to-pdfkit sizes the drawing by the root's own size, so the scale goes there.
    const svg = p.svg.replace(
      /width="[\d.]+" height="[\d.]+"/,
      `width="${p.w * scale}" height="${p.h * scale}"`,
    );
    SVGtoPDF(doc, svg, x, y, {
      assumePt: true,
      fontCallback: (family: string, bold: boolean, italic: boolean) =>
        faceId(family, bold, italic),
    });
  }

  /**
   * A notes page, as slide tools print one: a portrait Letter or A4 page with the slide across
   * the top, framed, its `say` lines below, and the slide's number at the foot.
   */
  function notesPage(p: Sheet, i: number, total: number) {
    const [w, h] = page === 'a4' ? SIZES.a4 : SIZES.letter,
      pad = 72,
      scale = (w - pad * 2) / p.w,
      sh = p.h * scale;
    add(w, h);
    doc.addNamedDestination(`page-${i}`);
    doc.save().scale(PX);
    drawSvg(p, scale, pad, pad);
    doc.restore();
    doc
      .rect(pad * PX, pad * PX, (w - pad * 2) * PX, sh * PX)
      .lineWidth(0.75)
      .stroke('#d5dae1');
    const top = pad + sh + 32,
      foot = h - 48;
    doc
      .font('sans-400')
      .fillColor('#1f2933')
      .fontSize(13 * PX)
      .text(p.notes!.join('\n'), pad * PX, top * PX, {
        width: (w - pad * 2) * PX,
        height: (foot - 24 - top) * PX,
        ellipsis: true,
        paragraphGap: 8 * PX,
        lineGap: 4 * PX,
      });
    doc.font('sans-500').fillColor('#6b7785');
    line(p.title, pad, foot, 11, 16, { width: (w - pad * 2 - 80) * PX, ellipsis: true });
    const n = `${++noted} / ${total}`;
    line(n, w - pad - doc.fontSize(11 * PX).widthOfString(n) / PX, foot, 11, 16);
  }

  doc.end();
  await done;
  return Buffer.concat(chunks);
}

/** The bundled face an SVG `font-family` and weight name, as PDFKit registered it. */
function faceId(family: string, bold: boolean, italic = false): FaceId {
  const ids = Object.keys(FACES) as FaceId[];
  const named = ids.filter(id => family.includes(FACES[id].family));
  return (
    named.find(id => FACES[id].weight >= 600 === bold && !!FACES[id].style === italic) ??
    named.find(id => FACES[id].weight >= 600 === bold) ??
    named[0] ??
    (bold ? 'sans-600' : 'sans-500')
  );
}

/** Flat bookmarks: one per entry, each opening its page. */
function addOutline(pdf: PDFDocument, entries: { title: string; page: PDFRef }[]) {
  const ctx = pdf.context,
    root = ctx.nextRef(),
    refs = entries.map(() => ctx.nextRef());
  entries.forEach((e, i) => {
    const item = ctx.obj({
      Title: PDFHexString.fromText(e.title),
      Parent: root,
      Dest: ctx.obj([e.page, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull]),
    });
    if (i > 0) item.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < refs.length - 1) item.set(PDFName.of('Next'), refs[i + 1]);
    ctx.assign(refs[i], item);
  });
  ctx.assign(
    root,
    ctx.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1)!, Count: refs.length }),
  );
  pdf.catalog.set(PDFName.of('Outlines'), root);
}

/** `15 slides, 2 diagrams`: what a PDF holds. */
const holds = (slides: number, diagrams: number): string[] => {
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  return [...(slides ? [n(slides, 'slide')] : []), ...(diagrams ? [n(diagrams, 'diagram')] : [])];
};

/**
 * The PDF of `inputs`: an optional contents page, the pages, bookmarks and attached sources. It
 * opens on its first page; a viewer lists the bookmarks only when asked, except for a set of
 * files, where they are the way around.
 */
export async function buildPdf(inputs: PdfInput[], opts: PdfOptions = {}) {
  if (!inputs.length) throw Error('No diagrams to print.');
  const drawn = await sheets(inputs, opts),
    pages = drawn.flatMap(d => d.pages),
    starts = opts.contents ? coverStarts(opts.page ?? 'fit', pages) : [],
    cover = starts.length,
    title = opts.title || (drawn.length === 1 ? drawn[0].title : 'Diagrams');
  // What the PDF holds, for the contents page and the CLI: slides from decks, and diagram files.
  const slides = drawn.reduce((n, d) => n + ('slides' in d ? (d.slides as number) : 0), 0),
    diagrams = drawn.filter(d => !('slides' in d)).length,
    held = holds(slides, diagrams);
  const pdf = await PDFDocument.load(
    await draw(pages, opts, title, starts, held.join(', ') || `${pages.length} pages`),
  );
  if (pdf.getPageCount() !== cover + pages.length)
    throw Error(`Drew ${pdf.getPageCount()} pages; expected ${cover + pages.length}.`);
  const refs = pdf.getPages().map(p => p.ref);
  addOutline(pdf, [
    ...(cover ? [{ title: 'Contents', page: refs[0] }] : []),
    ...pages.map((p, i) => ({ title: p.title, page: refs[cover + i] })),
  ]);
  if (drawn.length > 1) pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  pdf.setTitle(title, { showInWindowTitleBar: true });
  pdf.setCreator('draftably');
  if (opts.source !== false) {
    const used = new Set<string>();
    for (const { input, title } of drawn) {
      let name = path.basename(input.name);
      for (let n = 2; used.has(name); n++)
        name = path.basename(input.name, '.draft') + `-${n}.draft`;
      used.add(name);
      await pdf.attach(
        new TextEncoder().encode(formatSource(inlineSources(input.source, input.files))),
        name,
        {
          mimeType: 'text/plain',
          description: title,
        },
      );
    }
  }
  return { bytes: await pdf.save(), pages: pdf.getPageCount(), slides, diagrams, held };
}

/** The `.draft` sources attached to a PDF, in order; empty when it has none. */
export async function readPdfSources(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false }),
    out: PdfInput[] = [];
  const names = pdf.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const walk = (node: PDFDict | undefined) => {
    if (!node) return;
    const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
    for (let i = 0; kids && i < kids.size(); i++) walk(kids.lookup(i, PDFDict));
    const list = node.lookupMaybe(PDFName.of('Names'), PDFArray);
    for (let i = 1; list && i < list.size(); i += 2) {
      const spec = list.lookup(i, PDFDict),
        file = spec.lookupMaybe(PDFName.of('EF'), PDFDict)?.lookup(PDFName.of('F'));
      const label = spec.lookup(PDFName.of('UF')) ?? spec.lookup(PDFName.of('F'));
      const name =
        label instanceof PDFString || label instanceof PDFHexString ? label.decodeText() : '';
      if (!name.endsWith('.draft') || !(file instanceof PDFRawStream)) continue;
      out.push({ name, source: new TextDecoder().decode(decodePDFRawStream(file).decode()) });
    }
  };
  walk(names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict));
  return out;
}
