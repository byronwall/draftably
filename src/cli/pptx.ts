/**
 * `draftably pptx`: a deck as a PowerPoint file that Keynote and PowerPoint open and edit. The
 * slide's title, subtitle and text blocks become text boxes, with their bullets, bold, italic,
 * links and colors; each diagram, stat, quote, table and image becomes a picture at twice the page
 * size, from the same layout the PDF prints. `say` lines become the speaker notes.
 *
 * The file is written by hand: a few XML parts in a zip, so the CLI takes no new dependency.
 */
import { esc } from '../model/xml';
import zlib from 'node:zlib';
import { FACES, type FaceId } from '../model/fonts';
import type { ProseLayout, ProseRun } from '../model/prose';
import { layoutDeck, parseDeck, type SlideLayout } from '../dsl/slides';
import { deckImages, exportHref } from './slide-images';
import { rasterize, renderPng } from './png';
import { renderSlideSvg } from './svg';
import type { PdfInput } from './pdf';

/** The slide's width in EMU: 13.333 in, PowerPoint's 16:9 size. Its height follows the deck. */
const SLIDE_W = 12192000;
/** The scale pictures are drawn at, against the page's own pixels. */
const PICTURE_SCALE = 2;

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';

/** `#1f2933` as `1F2933`; anything else as the text ink. */
function hex(color: string | undefined) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(color ?? '');
  if (!m) return '1F2933';
  const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1];
  return h.toUpperCase();
}

/** The installed font a face stands for: the fonts draftably bundles, by their public names. */
const typeface = (face: FaceId) =>
  face.startsWith('serif')
    ? 'Source Serif 4'
    : face.startsWith('mono')
      ? 'JetBrains Mono'
      : 'Inter';

interface Rel {
  id: string;
  type: string;
  target: string;
  external?: boolean;
}

const relsXml = (rels: Rel[]) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels
    .map(
      r =>
        `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`,
    )
    .join('')}</Relationships>`;

/** One slide's parts, in page pixels: `k` turns a pixel into EMU. */
class SlideXml {
  shapes: string[] = [];
  rels: Rel[] = [];
  private next = 2;
  constructor(private k: number) {}

  emu = (px: number) => Math.round(px * this.k);
  /** Hundredths of a point, for type sizes and spacing: 12700 EMU to the point. */
  pts = (px: number) => Math.round((px * this.k * 100) / 12700);
  id = () => this.next++;
  rel(type: string, target: string, external = false) {
    const id = `rId${this.rels.length + 1}`;
    this.rels.push({ id, type: `${REL}/${type}`, target, external });
    return id;
  }
  xfrm(x: number, y: number, w: number, h: number) {
    return `<a:xfrm><a:off x="${this.emu(x)}" y="${this.emu(y)}"/><a:ext cx="${this.emu(w)}" cy="${this.emu(h)}"/></a:xfrm>`;
  }

  picture(name: string, media: string, x: number, y: number, w: number, h: number) {
    const rid = this.rel('image', `../media/${media}`);
    this.shapes.push(
      `<p:pic><p:nvPicPr><p:cNvPr id="${this.id()}" name="${esc(name)}" descr="${esc(name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${this.xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
    );
  }

  card(x: number, y: number, w: number, h: number, fill: string, stroke: string, radius: number) {
    const adj = Math.round((radius / Math.min(w, h)) * 100000);
    this.shapes.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${this.id()}" name="Card"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${this.xfrm(x, y, w, h)}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="${hex(fill)}"/></a:solidFill><a:ln w="${this.emu(1.5)}"><a:solidFill><a:srgbClr val="${hex(stroke)}"/></a:solidFill></a:ln></p:spPr></p:sp>`,
    );
  }

  /**
   * A text box holding `prose` with its top left at (x, y), `w` wide: a paragraph per item, each
   * line spaced as the layout spaced it, so the box breaks its lines where the slide did when
   * the fonts are installed.
   */
  text(name: string, prose: ProseLayout, x: number, y: number, w: number, ink: TextInk) {
    if (!prose.lines.length) return;
    const items: ProseLayout['lines'][] = [];
    for (const line of prose.lines)
      if (items.at(-1)?.[0].item === line.item) items.at(-1)!.push(line);
      else items.push([line]);
    let bottom: number | undefined;
    const paras = items.map(lines => {
      const first = lines[0],
        last = lines.at(-1)!,
        left = first.runs[0]?.x ?? 0,
        m = first.marker,
        before = bottom === undefined ? 0 : Math.max(0, first.y - bottom);
      bottom = last.y + last.h;
      const num = m && /^(\d+)[.)]$/.exec(m.text);
      const bullet = !m
        ? '<a:buNone/>'
        : `<a:buClr><a:srgbClr val="${hex(ink.muted)}"/></a:buClr><a:buSzPct val="100000"/>${
            num
              ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod" startAt="${num[1]}"/>`
              : `<a:buFont typeface="Arial"/><a:buChar char="${esc(m.text.slice(0, 1))}"/>`
          }`;
      const ppr = `<a:pPr marL="${this.emu(left)}" indent="${m ? this.emu(m.x - left) : 0}"><a:lnSpc><a:spcPts val="${this.pts(first.h)}"/></a:lnSpc><a:spcBef><a:spcPts val="${this.pts(before)}"/></a:spcBef>${bullet}</a:pPr>`;
      const runs: string[] = [];
      let end: number | undefined;
      lines.forEach((line, li) => {
        line.runs.forEach((r, ri) => {
          // Runs carry no spaces between words they split at: a line break, or a gap.
          const gap =
            (li > 0 && ri === 0) || (end !== undefined && ri > 0 && r.x - end > r.size * 0.12);
          end = r.x + r.w;
          runs.push(this.run(r, gap, line.note !== undefined ? ink.muted : ink.text, ink));
        });
      });
      return `<a:p>${ppr}${runs.join('')}</a:p>`;
    });
    const h = prose.h;
    this.shapes.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${this.id()}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${this.xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras.join('')}</p:txBody></p:sp>`,
    );
  }

  private run(r: ProseRun, gap: boolean, text: string, ink: TextInk) {
    const face = FACES[r.face],
      badge = r.mark === 'badge',
      ref = r.ref ? ink.ref(r.ref) : undefined,
      color = badge
        ? (ref?.fill ?? ink.link)
        : r.mark === 'ref'
          ? (ref?.text ?? ink.link)
          : r.mark === 'link'
            ? ink.link
            : text,
      link =
        r.href && !badge ? `<a:hlinkClick r:id="${this.rel('hyperlink', r.href, true)}"/>` : '';
    // A badge reads as a filled circled digit (❶ to ❿), as on the slide; past 10, a raised number.
    const disc = badge && r.badge! >= 1 && r.badge! <= 10,
      words = disc
        ? `\u2009${String.fromCodePoint(0x2775 + r.badge!)}`
        : badge
          ? `${r.badge}`
          : r.text;
    const attrs = [
      `lang="en-US"`,
      // A badge's size is its number's; the disc round it is half as wide again.
      `sz="${this.pts(disc ? r.size * 1.5 : badge ? r.size * 0.8 : r.size)}"`,
      face.weight >= 600 || (badge && !disc) ? 'b="1"' : 'b="0"',
      face.style === 'italic' ? 'i="1"' : '',
      r.mark === 'link' ? 'u="sng"' : '',
      badge && !disc ? 'baseline="30000"' : '',
      'dirty="0"',
    ].filter(Boolean);
    return `<a:r><a:rPr ${attrs.join(' ')}><a:solidFill><a:srgbClr val="${hex(color)}"/></a:solidFill><a:latin typeface="${typeface(r.face)}"/><a:cs typeface="${typeface(r.face)}"/>${link}</a:rPr><a:t>${esc((gap ? ' ' : '') + words)}</a:t></a:r>`;
  }

  xml(bg: string) {
    return `${XML}<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${this.shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  }
}

interface TextInk {
  text: string;
  muted: string;
  link: string;
  ref: (id: string) => { text: string; fill: string } | undefined;
}

const blank = (p: ProseLayout): ProseLayout => ({ ...p, lines: [] });

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** `svg` without the page's own fill. */
const unfilled = (svg: string, { page: { w, h }, look }: SlideLayout) =>
  svg.replace(`<rect width="${w}" height="${h}" fill="${look.canvas}"/>`, '');

/** `svg` cropped to a rectangle of its page, without the page's own fill, at `PICTURE_SCALE`. */
async function picture(svg: string, l: SlideLayout, r: Rect) {
  const { w, h } = l.page;
  const out = unfilled(svg, l).replace(
    `viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"`,
    `viewBox="${r.x} ${r.y} ${r.w} ${r.h}" width="${r.w}" height="${r.h}"`,
  );
  return renderPng(out, PICTURE_SCALE);
}

/**
 * The part of the page `svg` draws on besides its fill, in whole page pixels, or undefined when it
 * draws nothing. Read from a drawing at page size, with 2 px of room for ink too faint to show there.
 */
async function inkOf(svg: string, l: SlideLayout): Promise<Rect | undefined> {
  const { width, height, pixels } = (await rasterize(unfilled(svg, l))).render(),
    px = new Uint32Array(pixels.buffer, pixels.byteOffset, width * height);
  let x0 = width,
    x1 = -1,
    y0 = -1,
    y1 = -1;
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      if (!px[i]) continue;
      if (y0 < 0) y0 = y;
      y1 = y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }
  if (y0 < 0) return undefined;
  const x = Math.max(0, x0 - 2),
    y = Math.max(0, y0 - 2);
  return { x, y, w: Math.min(l.page.w, x1 + 3) - x, h: Math.min(l.page.h, y1 + 3) - y };
}

/** The PPTX of one deck: its bytes and its slide count. Throws naming the file with errors. */
export async function buildPptx(input: PdfInput) {
  const deck = parseDeck(input.source, input.files, input.images);
  if (deck.page.print)
    throw Error(`${input.name} is a poster or document; print it with draftably pdf.`);
  const laid = await layoutDeck(deck),
    errors = laid.diagnostics.filter(d => d.level === 'error');
  if (errors.length)
    throw Error(
      `${input.name} has errors; fix them first. ${errors.map(d => `${d.line ? `Line ${d.line}: ` : ''}${d.message}`).join(' ')}`,
    );
  const { w, h } = deck.page,
    k = SLIDE_W / w,
    slideH = Math.round(h * k),
    href = await exportHref('png', deckImages(deck));
  const files: [string, Uint8Array | string][] = [],
    media: string[] = [];
  const addMedia = (png: Uint8Array) => {
    const name = `image${media.length + 1}.png`;
    media.push(name);
    files.push([`ppt/media/${name}`, png]);
    return name;
  };

  for (const [i, l] of laid.slides.entries()) {
    const s = new SlideXml(k),
      look = l.look,
      ink: TextInk = {
        text: look.text,
        muted: look.muted,
        link: look.text,
        ref: id => l.refs.get(id),
      };
    // The page's own marks, under everything: the title bar, cards, lines from text, footer.
    const own = l.blocks.filter(
      b => b.kind !== 'text' && !(b.kind === 'image' && b.fit === 'bleed'),
    );
    const base: SlideLayout = {
      ...l,
      title: l.title && { ...l.title, layout: blank(l.title.layout) },
      subtitle: l.subtitle && { ...l.subtitle, layout: blank(l.subtitle.layout) },
      blocks: l.blocks
        .filter(b => !own.includes(b))
        .map(b =>
          b.kind === 'text'
            ? { ...b, heading: b.heading && blank(b.heading), body: blank(b.body) }
            : b,
        ),
      marks: [],
    };
    const marks = renderSlideSvg(base, undefined, href),
      drawn = await inkOf(marks, base);
    if (drawn)
      s.picture(
        'Slide marks',
        addMedia(await picture(marks, base, drawn)),
        drawn.x,
        drawn.y,
        drawn.w,
        drawn.h,
      );
    // Each other block as its own picture, so it moves and scales on its own. A diagram keeps
    // the badges on its objects.
    for (const b of own) {
      const alone: SlideLayout = {
        ...l,
        title: undefined,
        subtitle: undefined,
        footer: undefined,
        links: [],
        blocks: [b],
        marks: b.kind === 'diagram' ? l.marks : [],
      };
      const pad = Math.round(24 * (w / 1920)),
        r = {
          x: Math.max(0, Math.floor(b.x - pad)),
          y: Math.max(0, Math.floor(b.y - pad)),
          w: 0,
          h: 0,
        };
      r.w = Math.min(w, Math.ceil(b.x + b.w + pad)) - r.x;
      r.h = Math.min(h, Math.ceil(b.y + b.h + pad)) - r.y;
      const name = b.kind === 'diagram' ? 'Diagram' : b.kind[0].toUpperCase() + b.kind.slice(1);
      s.picture(
        name,
        addMedia(await picture(renderSlideSvg(alone, undefined, href), alone, r)),
        r.x,
        r.y,
        r.w,
        r.h,
      );
    }
    const right = l.frame.x + l.frame.w;
    if (l.title) s.text('Title', l.title.layout, l.title.x, l.title.y, right - l.title.x, ink);
    if (l.subtitle)
      s.text('Subtitle', l.subtitle.layout, l.subtitle.x, l.subtitle.y, right - l.subtitle.x, {
        ...ink,
        text: ink.muted,
      });
    for (const b of l.blocks) {
      if (b.kind !== 'text') continue;
      if (b.card) s.card(b.x, b.y, b.w, b.h, b.card.fill, b.card.stroke, look.radius * 2);
      const bodyInk = b.card ? { ...ink, text: look.text, muted: look.muted } : ink;
      if (b.heading)
        s.text(`${b.id} heading`, b.heading, b.x + b.pad, b.y + b.pad, b.w - b.pad * 2, {
          ...ink,
          text: b.card?.ink ?? ink.text,
        });
      s.text(b.id, b.body, b.x + b.pad, b.y + b.bodyY, b.w - b.pad * 2, bodyInk);
    }
    s.rel('slideLayout', '../slideLayouts/slideLayout1.xml');
    s.rel('notesSlide', `../notesSlides/notesSlide${i + 1}.xml`);
    files.push([`ppt/slides/slide${i + 1}.xml`, s.xml(look.canvas)]);
    files.push([`ppt/slides/_rels/slide${i + 1}.xml.rels`, relsXml(s.rels)]);
    files.push([`ppt/notesSlides/notesSlide${i + 1}.xml`, notesXml(l.slide.say)]);
    files.push([
      `ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`,
      relsXml([
        { id: 'rId1', type: `${REL}/notesMaster`, target: '../notesMasters/notesMaster1.xml' },
        { id: 'rId2', type: `${REL}/slide`, target: `../slides/slide${i + 1}.xml` },
      ]),
    ]);
  }

  const n = laid.slides.length,
    title = deck.title || input.name.replace(/^.*\/|\.draft$/g, '');
  files.unshift(
    ['[Content_Types].xml', contentTypes(n)],
    [
      '_rels/.rels',
      relsXml([
        { id: 'rId1', type: `${REL}/officeDocument`, target: 'ppt/presentation.xml' },
        {
          id: 'rId2',
          type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
          target: 'docProps/core.xml',
        },
        { id: 'rId3', type: `${REL}/extended-properties`, target: 'docProps/app.xml' },
      ]),
    ],
    [
      'docProps/core.xml',
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>draftably</dc:creator></cp:coreProperties>`,
    ],
    [
      'docProps/app.xml',
      `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>draftably</Application><Slides>${n}</Slides><Notes>${n}</Notes></Properties>`,
    ],
    [
      'ppt/presentation.xml',
      `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${Array.from(
        { length: n },
        (_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`,
      ).join(
        '',
      )}</p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${slideH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    ],
    [
      'ppt/_rels/presentation.xml.rels',
      relsXml([
        { id: 'rId1', type: `${REL}/slideMaster`, target: 'slideMasters/slideMaster1.xml' },
        { id: 'rId2', type: `${REL}/notesMaster`, target: 'notesMasters/notesMaster1.xml' },
        { id: 'rId3', type: `${REL}/theme`, target: 'theme/theme1.xml' },
        { id: 'rId4', type: `${REL}/presProps`, target: 'presProps.xml' },
        { id: 'rId5', type: `${REL}/viewProps`, target: 'viewProps.xml' },
        { id: 'rId6', type: `${REL}/tableStyles`, target: 'tableStyles.xml' },
        ...Array.from({ length: n }, (_, i) => ({
          id: `rId${10 + i}`,
          type: `${REL}/slide`,
          target: `slides/slide${i + 1}.xml`,
        })),
      ]),
    ],
    ['ppt/presProps.xml', `${XML}<p:presentationPr ${NS}/>`],
    [
      'ppt/viewProps.xml',
      `${XML}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
    ],
    [
      'ppt/tableStyles.xml',
      `${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
    ],
    ['ppt/slideMasters/slideMaster1.xml', MASTER],
    [
      'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      relsXml([
        { id: 'rId1', type: `${REL}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' },
        { id: 'rId2', type: `${REL}/theme`, target: '../theme/theme1.xml' },
      ]),
    ],
    ['ppt/slideLayouts/slideLayout1.xml', LAYOUT],
    [
      'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      relsXml([
        { id: 'rId1', type: `${REL}/slideMaster`, target: '../slideMasters/slideMaster1.xml' },
      ]),
    ],
    ['ppt/notesMasters/notesMaster1.xml', NOTES_MASTER],
    [
      'ppt/notesMasters/_rels/notesMaster1.xml.rels',
      relsXml([{ id: 'rId1', type: `${REL}/theme`, target: '../theme/theme2.xml' }]),
    ],
    ['ppt/theme/theme1.xml', theme('draftably')],
    ['ppt/theme/theme2.xml', theme('draftably notes')],
  );
  return { bytes: zip(files), slides: n };
}

const contentTypes = (n: number) =>
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.slideLayout+xml"/><Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${CT}.notesMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/presProps.xml" ContentType="${CT}.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="${CT}.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="${CT}.tableStyles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${Array.from(
    { length: n },
    (_, i) =>
      `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${CT}.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="${CT}.notesSlide+xml"/>`,
  ).join('')}</Types>`;

const GROUP =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const CLR_MAP =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const LEVEL = '<a:lvl1pPr><a:defRPr lang="en-US"/></a:lvl1pPr>';

const MASTER = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${LEVEL}</p:titleStyle><p:bodyStyle>${LEVEL}</p:bodyStyle><p:otherStyle>${LEVEL}</p:otherStyle></p:txStyles></p:sldMaster>`;

const LAYOUT = `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

/** A notes placeholder: the slide's picture at the top of the notes page, the notes below. */
const notesPh = (id: number, kind: 'sldImg' | 'body', y: number, h: number, body = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${kind === 'body' ? 'Notes' : 'Slide image'}"/><p:cNvSpPr><a:spLocks noGrp="1"${kind === 'sldImg' ? ' noRot="1" noChangeAspect="1"' : ''}/></p:cNvSpPr><p:nvPr><p:ph type="${kind}"${kind === 'body' ? ' idx="1"' : ''}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="${y}"/><a:ext cx="5486400" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${kind === 'body' ? `<p:txBody><a:bodyPr/><a:lstStyle/>${body || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</p:txBody>` : ''}</p:sp>`;

const NOTES_MASTER = `${XML}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}${notesPh(2, 'sldImg', 685800, 3086100)}${notesPh(3, 'body', 4114800, 4114800)}</p:spTree></p:cSld>${CLR_MAP}<p:notesStyle>${LEVEL}</p:notesStyle></p:notesMaster>`;

const notesXml = (say: string[]) =>
  `${XML}<p:notes ${NS}><p:cSld><p:spTree>${GROUP}${notesPh(2, 'sldImg', 685800, 3086100)}${notesPh(
    3,
    'body',
    4114800,
    4114800,
    say
      .map(t => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${esc(t)}</a:t></a:r></a:p>`)
      .join(''),
  )}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;

function theme(name: string) {
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>',
    color = (tag: string, v: string) => `<a:${tag}><a:srgbClr val="${v}"/></a:${tag}>`,
    font = '<a:latin typeface="Inter"/><a:ea typeface=""/><a:cs typeface=""/>';
  return `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${name}"><a:themeElements><a:clrScheme name="draftably">${color('dk1', '1F2933')}${color('lt1', 'FFFFFF')}${color('dk2', '44546A')}${color('lt2', 'F7F7F4')}${color('accent1', '2563EB')}${color('accent2', 'B45309')}${color('accent3', '15803D')}${color('accent4', '7C3AED')}${color('accent5', 'DC2626')}${color('accent6', '0E7490')}${color('hlink', '2563EB')}${color('folHlink', '7C3AED')}</a:clrScheme><a:fontScheme name="draftably"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="draftably"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="6350">${solid}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

/** A zip of `files`, deflated, in order: what a `.pptx` is. */
function zip(files: [string, Uint8Array | string][]) {
  const local: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const raw = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data),
      packed = zlib.deflateRawSync(raw),
      crc = zlib.crc32(raw),
      path = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt32LE(0x00210000, 10); // 1980-01-01, so the bytes do not change with the clock
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(path.length, 26);
    local.push(head, path, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(0x00210000, 12);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, path);
    offset += 30 + path.length + packed.length;
  }
  const dir = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, dir, end]));
}
