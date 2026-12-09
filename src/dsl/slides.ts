/**
 * Slides: a `.draft` file with a `slide` line is a deck. Each `slide` line opens a section that
 * runs to the next one; its `text` blocks and its local diagram are laid out on a page with a
 * type scale taken from the page size. The tool picks the arrangement and proves the fit
 * (design: `docs/intent/slides/design.md`).
 *
 * The diagram block is compiled by the ordinary compiler as a black box (`compileParsed`), with
 * an appearance whose type and padding are scaled to the slide (`scale`), never by scaling a
 * finished drawing. `layoutSlide` makes one result that `check`, `inspect --svg` and `--png` all
 * read; `slideSvg` draws it.
 */
import { compileParsed, layoutFor, type Diagnostic, type Scene } from './compile';
import { projectScene } from './project';
import {
  DslError,
  isIdentifier,
  parseModel,
  readSource,
  type Model,
  type ModelLayout,
  type SourceDoc,
  type Statement,
} from './syntax';
import type { CodeFiles } from '../model/code-src';
import {
  linkInk,
  resolveAppearance,
  swatchFor,
  type DiagramAppearance,
  type ResolvedAppearance,
} from '../model/appearance';
import type { FaceId } from '../model/fonts';
import { FRAME_PAD } from '../model/frame';
import { layoutProse, proseSvg, readProse, type ProseItem, type ProseLayout } from '../model/prose';
import { unsafeLinks } from '../model/rich-text';
import type { Rect } from '../model/types';
import { renderSvg } from '../runtime/svg-renderer';

/** Limits, so a large file reports a problem instead of hanging. */
const MAX_SLIDES = 200,
  MAX_BLOCKS = 12,
  MAX_BODY_LINES = 120,
  MAX_BODY_CHARS = 12_000;

export interface Page {
  w: number;
  h: number;
  line: number;
}

export interface TextBlock {
  kind: 'text';
  id: string;
  heading?: string;
  items: ProseItem[];
  /** `color=`: a card in that family. `frame=box` alone: a card on the node surface. */
  color?: string;
  card: boolean;
  /** Link targets in the body that draw as plain text (`safeHref`), for `check`. */
  unsafe: string[];
  line: number;
}

export interface DiagramBlock {
  kind: 'diagram';
  /** `<slideId>.diagram`. */
  id: string;
  model: Model;
  line: number;
}

export type Block = TextBlock | DiagramBlock;

export interface Slide {
  id: string;
  title: string;
  subtitle?: string;
  blocks: Block[];
  /** `layout <slideId> row|column`. */
  arrange?: { mode: 'row' | 'column'; line: number };
  line: number;
}

export interface Deck {
  title?: string;
  page: Page;
  appearance: DiagramAppearance;
  slides: Slide[];
}

/** Whether a source is a deck: it has a `slide` line. */
export const hasSlides = (doc: SourceDoc) =>
  doc.lines.some(l => l.kind === 'statement' && l.command === 'slide');

const RATIOS: Record<string, [number, number]> = {
  '16:9': [1920, 1080],
  '4:3': [1440, 1080],
  '1:1': [1080, 1080],
  '9:16': [1080, 1920],
};
const PRINT = /^(a\d|letter|legal|tabloid|\d+(\.\d+)?x\d+(\.\d+)?(in|cm|mm))$/i;

function readPage(s: Statement): Page {
  const fail = (message: string): never => {
    throw new DslError(message, s.line);
  };
  if (s.args.length !== 1) fail('page takes one size: page 16:9, 4:3, 1:1, 9:16 or 1200x630.');
  if (s.attrs.length)
    fail(`Unknown page attribute: ${s.attrs[0][0]}. page takes a size only in this version.`);
  const v = s.args[0].value;
  if (RATIOS[v]) return { w: RATIOS[v][0], h: RATIOS[v][1], line: s.line };
  const px = /^(\d{2,5})x(\d{2,5})$/.exec(v);
  if (px) {
    const w = Number(px[1]),
      h = Number(px[2]);
    if (w < 320 || h < 320 || w > 8000 || h > 8000)
      fail(`Expected a page from 320 to 8000 pixels on each side; got ${v}.`);
    return { w, h, line: s.line };
  }
  if (PRINT.test(v))
    fail(`Print pages (${v}) come in a later version. Use a ratio (16:9) or pixels (1200x630).`);
  return fail(`Unknown page size ${v}. Use 16:9, 4:3, 1:1, 9:16 or pixels such as 1200x630.`);
}

/** Lines the file shares with every slide: the theme and its colors and the file's settings. */
const SHARED = ['theme', 'theme-color', 'config'];

/**
 * Read a deck. Throws `DslError` with a line number for the first problem, as `parseModel`
 * does; each slide's diagram goes through `parseModel` itself, so its errors are the same.
 */
export function parseDeck(source: string | SourceDoc, files?: CodeFiles): Deck {
  const doc = typeof source === 'string' ? readSource(source) : source;
  const statements = doc.lines.filter((l): l is Statement => l.kind === 'statement');
  const shared: Statement[] = [];
  let page: Page | undefined, title: string | undefined;
  const sections: Array<{ head: Statement; lines: Statement[] }> = [];
  for (const s of statements) {
    const fail = (message: string): never => {
      throw new DslError(message, s.line);
    };
    if (s.command === 'slide') {
      if (sections.length >= MAX_SLIDES) fail(`Limit: ${MAX_SLIDES} slides.`);
      sections.push({ head: s, lines: [] });
      continue;
    }
    if (s.command === 'page') {
      if (sections.length)
        fail('page sets the frame for the whole file: move it above the first slide.');
      if (page) fail('Only one page line is allowed.');
      page = readPage(s);
    } else if (s.command === 'deck') {
      if (sections.length) fail('deck names the file: move it above the first slide.');
      if (s.args.length !== 1 || !s.args[0].quoted || s.attrs.length)
        fail('deck takes one quoted title: deck "Checkout rewrite".');
      title = s.args[0].value;
    } else if (s.command === 'diagram')
      fail('A file of slides is named with deck "title", not diagram.');
    else if (SHARED.includes(s.command)) {
      if (sections.length)
        fail(`${s.command} applies to the whole file: move it above the first slide.`);
      shared.push(s);
    } else if (!sections.length)
      fail(
        `${s.command} lines before the first slide are a shared model, which slides show in a later version. Move this line into a slide.`,
      );
    else sections.at(-1)!.lines.push(s);
  }
  const appearance = parseModel({ lines: shared }).appearance;
  const ids = new Set<string>();
  const slides = sections.map(({ head, lines }) => {
    const slide = readSlide(head, lines, shared, files);
    if (ids.has(slide.id)) throw new DslError(`Duplicate slide ${slide.id}.`, head.line);
    ids.add(slide.id);
    return slide;
  });
  return {
    ...(title ? { title } : {}),
    page: page ?? { w: 1920, h: 1080, line: 0 },
    appearance,
    slides,
  };
}

function readSlide(head: Statement, lines: Statement[], shared: Statement[], files?: CodeFiles) {
  const fail = (message: string, line = head.line): never => {
    throw new DslError(message, line);
  };
  const [idWord, titleWord, ...extra] = head.args;
  if (!idWord || idWord.quoted || !isIdentifier(idWord.value))
    fail('A slide needs an id and its title: slide why "Orders persist before payment".');
  if ((titleWord && !titleWord.quoted) || extra.length || head.attrs.length)
    fail('slide takes an id and one quoted title: slide why "Orders persist before payment".');
  const id = idWord.value,
    diagramId = `${id}.diagram`;
  const slide: Slide = { id, title: titleWord?.value ?? '', blocks: [], line: head.line };
  const diagramLines: Statement[] = [];
  let diagramAt = -1,
    order: { ids: string[]; line: number } | undefined,
    texts = 0;
  for (const s of lines) {
    const scope = s.args[0]?.value;
    if (s.command === 'subtitle') {
      if (slide.subtitle !== undefined) fail('A slide has one subtitle.', s.line);
      if (s.args.length !== 1 || !s.args[0].quoted || !s.args[0].value.trim() || s.attrs.length)
        fail('subtitle takes one quoted line: subtitle "The one-line takeaway".', s.line);
      slide.subtitle = s.args[0].value;
    } else if (s.command === 'text') {
      texts++;
      slide.blocks.push(readText(s, `${id}.text${texts}`));
    } else if (s.command === 'layout' && scope === id) {
      const mode = s.args[1]?.value;
      if ((mode !== 'row' && mode !== 'column') || s.args.length !== 2 || s.attrs.length)
        fail(
          `layout ${id} takes row or column: layout ${id} column stacks the blocks, row sets them side by side.`,
          s.line,
        );
      slide.arrange = { mode: mode as 'row' | 'column', line: s.line };
    } else if (s.command === 'order' && scope === id) {
      order = { ids: s.args.slice(1).map(w => w.value), line: s.line };
    } else {
      // The diagram block: `layout why.diagram …` is its root layout.
      if (diagramAt < 0 && ['node', 'group', 'edge', 'milestone', 'action'].includes(s.command))
        diagramAt = slide.blocks.length;
      diagramLines.push(
        (s.command === 'layout' || s.command === 'order') && scope === diagramId
          ? { ...s, args: [{ value: 'root', quoted: false }, ...s.args.slice(1)] }
          : s,
      );
    }
  }
  if (diagramLines.length) {
    const model = parseModel({ lines: [...shared, ...diagramLines] }, files);
    if (!model.objects.length)
      fail(
        `Slide ${id} has diagram lines but no node or group. Add a node, or remove the lines.`,
        diagramLines[0].line,
      );
    slide.blocks.splice(diagramAt < 0 ? slide.blocks.length : diagramAt, 0, {
      kind: 'diagram',
      id: diagramId,
      model,
      line: diagramLines[0].line,
    });
  }
  if (slide.blocks.length > MAX_BLOCKS)
    fail(
      `Limit: ${MAX_BLOCKS} blocks on a slide; slide ${id} has ${slide.blocks.length}. Split it.`,
    );
  const objects = new Set(
    slide.blocks.flatMap(b => (b.kind === 'diagram' ? b.model.objects.map(o => o.id) : [])),
  );
  for (const b of slide.blocks)
    if (
      b.kind === 'text' &&
      (objects.has(b.id) || slide.blocks.some(x => x !== b && x.id === b.id))
    )
      fail(
        `Duplicate id ${b.id} on slide ${id}: a text block's id must differ from every other id.`,
        b.line,
      );
  if (order) {
    const by = new Map(slide.blocks.map(b => [b.id, b]));
    for (const x of order.ids)
      if (!by.has(x))
        fail(
          `Unknown block ${x} in order ${id}. Blocks: ${slide.blocks.map(b => b.id).join(', ')}.`,
          order.line,
        );
    const listed = order.ids.map(x => by.get(x)!);
    slide.blocks = [...listed, ...slide.blocks.filter(b => !listed.includes(b))];
  }
  return slide;
}

function readText(s: Statement, auto: string): TextBlock {
  const fail = (message: string): never => {
    throw new DslError(message, s.line);
  };
  let at = 0,
    id = auto,
    heading: string | undefined;
  if (s.args[at] && !s.args[at].quoted) {
    if (!isIdentifier(s.args[at].value))
      fail('Expected a text block id (letters, digits, _, . or -).');
    id = s.args[at++].value;
  }
  if (s.args[at]?.quoted) heading = s.args[at++].value;
  if (at < s.args.length)
    fail('text takes an id, a quoted heading and a body: text points "Why" <<MD');
  for (const [key] of s.attrs)
    if (key !== 'color' && key !== 'frame') fail(`Unknown text attribute: ${key}.`);
  const frame = s.attrs.find(([k]) => k === 'frame')?.[1].value,
    color = s.attrs.find(([k]) => k === 'color')?.[1].value;
  if (frame !== undefined && frame !== 'box' && frame !== 'none')
    fail(`Expected frame=box|none; got ${frame}.`);
  if (color !== undefined && !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(color))
    fail(`Expected color=<family> such as color=green; got ${color}.`);
  if (!s.body) fail('A text block needs a body: end the line with <<MD, then the text, then MD.');
  const body = s.body!.lines;
  if (body.length > MAX_BODY_LINES || body.join('\n').length > MAX_BODY_CHARS)
    fail(
      `Limit: ${MAX_BODY_LINES} lines and ${MAX_BODY_CHARS.toLocaleString('en-US')} characters in a text body. A slide holds far less; split it.`,
    );
  return {
    kind: 'text',
    id,
    ...(heading !== undefined ? { heading } : {}),
    items: readProse(body),
    ...(color && color !== 'auto' ? { color } : {}),
    card: frame === 'box' || (frame !== 'none' && !!color && color !== 'auto'),
    unsafe: unsafeLinks(body.join('\n')),
    line: s.line,
  };
}

// --- Type scale and spacing --------------------------------------------------------------------

/** Steps of the type scale at a 1080 px page; each role takes one. */
export const STEPS = [20, 22, 24, 27, 30, 32, 36, 40, 48, 56, 72] as const;
/** The largest body step. A slide takes the largest body that fits, down to the floor (20). */
const BODY = STEPS.indexOf(40);
/** The largest diagram label step; the label also stays at least one step under the body. */
const LABEL_TOP = 32;
/** The step of a fixed role. */
const step = (px: (typeof STEPS)[number]) => STEPS.indexOf(px);

/** Pixels per 1080 px of the page's short side: a 16:9 slide is 1, a 1200×630 card 0.58. */
export const pageScale = (page: Pick<Page, 'w' | 'h'>) => Math.min(page.w, page.h) / 1080;

/** The sizes a slide draws in, at body step `b`. */
export function typeScale(page: Pick<Page, 'w' | 'h'>, b: number, appearance: DiagramAppearance) {
  const s = pageScale(page),
    at = (i: number) => STEPS[Math.max(0, Math.min(STEPS.length - 1, i))] * s;
  return {
    floor: STEPS[0] * s,
    title: at(step(56)),
    /** The line under a slide title reads at the body size, in the muted ink. */
    subtitle: at(b),
    body: at(b),
    heading: at(b + 1),
    label: labelStep(page, appearance),
    /** Title slide. */
    cover: at(step(72)),
    coverSub: at(step(36)),
  };
}

/**
 * The diagram's label step: the smallest step at which every type the diagram draws, its
 * annotations included, is at or above the floor. The theme's annotation runs smaller than its
 * titles, so the step is about 24 px at 1080p.
 */
export function labelStep(page: Pick<Page, 'w' | 'h'>, appearance: DiagramAppearance) {
  const s = pageScale(page),
    base = resolveAppearance(appearance),
    least = Math.min(base.annotation.size, base.detail.size, 12) / base.title.size;
  return (STEPS.find(step => step * least >= STEPS[0] - 1e-9) ?? STEPS.at(-1)!) * s;
}

/** The widest a diagram's gaps grow on a slide with room to spare. */
const ROOMY = 1.4;
/** A row of cards stands at least this share of the free height, so a short row still fills. */
const ROW_FILL = 0.6;

/**
 * The narrowest comfortable text column: about 28 characters of body text a line, at the 0.49 em
 * an average character of running text takes in Inter. A larger diagram label that leaves the text
 * narrower than this loses to a smaller label that does not.
 */
const MEASURE_CHARS = 28,
  EM_PER_CHAR = 0.49;

/** Where a band of blocks shorter than its region sits: this share of the room goes above it. */
const LIFT = 0.38;

/** Space round and between blocks, normal or tightened (fit ladder step 2). */
const spacing = (s: number, tight: boolean) => ({
  margin: 88 * s,
  top: 76 * s,
  column: (tight ? 48 : 72) * s,
  stack: (tight ? 28 : 44) * s,
  belowHeader: (tight ? 36 : 52) * s,
});

// --- Layout ------------------------------------------------------------------------------------

export type Arrangement = 'title' | 'row' | 'column' | 'text-left' | 'text-right' | 'text-above';

export interface PlacedText extends Rect {
  kind: 'text';
  id: string;
  pad: number;
  card?: { fill: string; stroke: string; ink: string };
  heading?: ProseLayout;
  body: ProseLayout;
  /** Top of the body inside the block. */
  bodyY: number;
}

export interface PlacedDiagram extends Rect {
  kind: 'diagram';
  id: string;
  /** The drawing, as a nested `<svg>` already placed at x, y. */
  svg: string;
  /** Type size of the diagram's node titles. */
  label: number;
  scene: Scene;
}

export type Placed = PlacedText | PlacedDiagram;

export interface SlideLayout {
  id: string;
  page: { w: number; h: number };
  look: ResolvedAppearance;
  type: ReturnType<typeof typeScale>;
  /** The area inside the margins, where every block must lie. */
  frame: Rect;
  /** The frame under the title and subtitle: the room the blocks share. */
  region: Rect;
  title?: { layout: ProseLayout; x: number; y: number };
  subtitle?: { layout: ProseLayout; x: number; y: number };
  blocks: Placed[];
  arrangement: Arrangement;
  tight: boolean;
  /** The fit search's diagram compiles and routed drawings: both bounded by count. */
  work: { compiles: number; routed: number };
  diagnostics: Diagnostic[];
}

/** A drawn diagram at one spacing and one root variant, with its drawing's size. */
interface Drawn {
  /** The drawing's markup, once it is routed; until then its box is an estimate. */
  svg?: string;
  w: number;
  h: number;
  /** The frame's corner in the drawing's own coordinates. */
  x: number;
  y: number;
  scene: Scene;
  label: number;
  variant: string;
}

/**
 * The fit search's work on one slide's diagram. A compile is cheap; routing a drawing (what
 * `frameOf` does) is not: about 190 ms for 12 boxes and 30 lines. So the search sizes drawings
 * from their boxes and routes only the ones a fit depends on, and both are bounded by count.
 */
interface Search {
  drawings: Map<string, Promise<Drawn[]>>;
  /** Node widths at normal type, compiled once. */
  widths?: Promise<Map<string, number>>;
  /** The root variant the first rung picked; later rungs draw only it. */
  variant?: string;
  /** What a routed frame adds round the boxes, per pixel of label type. */
  margin?: { l: number; t: number; r: number; b: number };
  compiles: number;
  routed: number;
}

/** Most diagram compiles, and most routed drawings, one slide's fit search makes. */
const MAX_COMPILES = 120,
  MAX_ROUTED = 8;
export { MAX_COMPILES, MAX_ROUTED };

/** The ways the diagram's root can read, tried for a slot (spike: see the plan). */
function rootVariants(m: Model): Array<{ label: string; layout: Partial<ModelLayout> }> {
  const root = layoutFor(m, 'root'),
    out: Array<{ label: string; layout: Partial<ModelLayout> }> = [
      { label: 'as written', layout: {} },
    ];
  if (root.algorithm !== 'flow' || root.engine || root.direction !== 'auto' || root.fit) return out;
  for (const direction of ['right', 'down'] as const)
    for (const fold of ['auto', 'never'] as const)
      out.push({
        label: `reading ${direction}${fold === 'never' ? ', unfolded' : ''}`,
        layout: { direction, fold },
      });
  return out;
}

/**
 * The model at slide type: the look scaled so node titles draw at `label`, every layout gap
 * scaled with it, and each plain node as wide as it is at normal type times the same scale, so
 * a label wraps where it does in the diagram view.
 */
function atSlideType(
  m: Model,
  k: number,
  gapScale: number,
  widths: Map<string, number>,
  root: Partial<ModelLayout>,
): Model {
  const o = m.appearance.overrides,
    scaled = (v: number | undefined) => (v === undefined ? undefined : Math.round(v * k));
  const overrides = {
    ...o,
    scale: k,
    ...(o.paddingX !== undefined ? { paddingX: scaled(o.paddingX) } : {}),
    ...(o.paddingY !== undefined ? { paddingY: scaled(o.paddingY) } : {}),
    ...(o.radius !== undefined ? { radius: scaled(o.radius) } : {}),
  };
  const scopes = ['root', ...m.objects.filter(x => x.type === 'group').map(x => x.id)];
  const layouts = scopes.map(scope => {
    const l = layoutFor(m, scope);
    return { ...l, ...(scope === 'root' ? root : {}), gap: Math.round(l.gap * k * gapScale) };
  });
  const sized = new Set(m.hints.flatMap(h => (h.type === 'size' ? [h.id] : [])));
  const hints = [
    ...m.hints,
    ...[...widths]
      .filter(([id]) => !sized.has(id))
      .map(([id, w]) => ({ type: 'size' as const, id, width: Math.round(w * k), line: 0 })),
  ];
  // A code listing keeps the columns it has at normal type: its width cap grows with the type.
  const objects = m.objects.map(x =>
    x.code ? { ...x, code: { ...x.code, maxWidth: Math.round(x.code.maxWidth * k) } } : x,
  );
  return { ...m, objects, appearance: { ...m.appearance, overrides }, layouts, hints };
}

/**
 * Draw a diagram block at `label` type, at each root variant (or the one the search picked).
 * `tight` closes its gaps a step; otherwise it is drawn at its gaps and at `ROOMY` times them,
 * so a sparse slide can spread it. The drawings are sized from their boxes, not routed.
 */
async function drawDiagram(
  block: DiagramBlock,
  label: number,
  tight: boolean,
  search: Search,
): Promise<Drawn[]> {
  const key = `${label}:${tight}`;
  if (!search.drawings.has(key))
    search.drawings.set(
      key,
      (async () => {
        const m = block.model,
          look = resolveAppearance(m.appearance),
          k = label / look.title.size;
        // Node widths at normal type: the drawing the file makes in the diagram view.
        search.widths ??= compileParsed(m).then(plain => {
          search.compiles++;
          return new Map(
            plain.objects
              .filter(
                o => o.type === 'node' && !o.code && o.shape !== 'diamond' && o.shape !== 'circle',
              )
              .map(o => [o.id, o.w]),
          );
        });
        const widths = await search.widths,
          out: Drawn[] = [];
        for (const gaps of tight ? [0.75] : [1, ROOMY])
          for (const v of rootVariants(m)) {
            if (search.variant && v.label !== search.variant) continue;
            if (search.compiles >= MAX_COMPILES && out.length) break;
            search.compiles++;
            const scene = await compileParsed(atSlideType(m, k, gaps, widths, v.layout)),
              d: Drawn = { ...boxOf(scene), scene, label, variant: v.label };
            // The first drawing is routed, to learn what a frame adds round the boxes.
            if (!search.margin) route(d, block.id, search);
            out.push(sized(d, search));
          }
        return out;
      })(),
    );
  return search.drawings.get(key)!;
}

/** The union of a scene's boxes. */
function boxOf(scene: Scene) {
  const os = scene.objects;
  if (!os.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...os.map(o => o.x)),
    y = Math.min(...os.map(o => o.y));
  return {
    x,
    y,
    w: Math.max(...os.map(o => o.x + o.w)) - x,
    h: Math.max(...os.map(o => o.y + o.h)) - y,
  };
}

/** An unrouted drawing's estimated frame: its boxes and the margin a routed frame showed. */
function sized(d: Drawn, search: Search): Drawn {
  if (d.svg || !search.margin) return d;
  const m = search.margin,
    box = boxOf(d.scene),
    l = d.label;
  return {
    ...d,
    x: box.x - m.l * l,
    y: box.y - m.t * l,
    w: box.w + (m.l + m.r) * l,
    h: box.h + (m.t + m.b) * l,
  };
}

/** Route `d` and take its real frame. The first routed drawing sets the search's margin. */
function route(d: Drawn, id: string, search: Search) {
  if (d.svg) return d;
  search.routed++;
  const f = frameOf(d.scene, id),
    box = boxOf(d.scene),
    l = d.label;
  search.margin ??= {
    l: (box.x - f.x) / l,
    t: (box.y - f.y) / l,
    r: (f.x + f.w - box.x - box.w) / l,
    b: (f.y + f.h - box.y - box.h) / l,
  };
  return Object.assign(d, f);
}

/** The drawing of a compiled diagram as markup, cropped to its content (no frame padding). */
function frameOf(scene: Scene, id: string) {
  const doc = projectScene(scene),
    // The slide paints the page; the drawing's own canvas rect reaches FRAME_PAD past the crop
    // and would cover the text next to it (break-it C3), so it goes.
    svg = renderSvg(doc, { idPrefix: `slide-${id.replace(/[^A-Za-z0-9_-]/g, '-')}` }).replace(
      /(<\/defs>\s*)<rect x="[-\d.]+" y="[-\d.]+" width="[\d.]+" height="[\d.]+" fill="[^"]+"\/>/,
      '$1',
    ),
    box = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)!.slice(1).map(Number),
    keyed = !!doc.appearance.legend?.length || !!doc.appearance.footnotes?.length,
    bottom = keyed ? 0 : FRAME_PAD;
  return {
    svg,
    scene,
    x: box[0] + FRAME_PAD,
    y: box[1] + FRAME_PAD,
    w: box[2] - 2 * FRAME_PAD,
    h: box[3] - FRAME_PAD - bottom,
  };
}

/** A text block measured at `width`. */
function measureText(
  b: TextBlock,
  width: number,
  t: ReturnType<typeof typeScale>,
  tight: boolean,
  asCard: boolean,
  look: ResolvedAppearance,
): Omit<PlacedText, 'x' | 'y'> {
  const pad = asCard ? t.body * (tight ? 0.8 : 1.05) : 0,
    inner = width - 2 * pad,
    face = look.title.face as FaceId,
    heading = b.heading
      ? layoutProse([{ kind: 'heading', level: 0, spans: [{ text: b.heading }], line: 0 }], inner, {
          size: t.body,
          heading: t.heading,
          tight,
          headingFace: face,
          floor: t.floor,
        })
      : undefined,
    body = layoutProse(b.items, inner, {
      size: t.body,
      heading: t.heading,
      tight,
      headingFace: face,
      floor: t.floor,
    }),
    gap = heading ? t.body * (tight ? 0.35 : 0.55) : 0,
    card = asCard
      ? b.color
        ? swatchFor(look, b.color, look.dark ? 900 : 50, 'group')
        : {
            fill: look.node.fill,
            stroke: swatchFor(look, 'slate', look.dark ? 700 : 200).fill,
            ink: look.text,
          }
      : undefined;
  const headH = heading ? heading.h - t.body * (tight ? 0.15 : 0.3) : 0;
  return {
    kind: 'text',
    id: b.id,
    pad,
    ...(card
      ? {
          card: {
            ...card,
            ...(b.color ? { stroke: swatchFor(look, b.color, look.dark ? 600 : 300).fill } : {}),
            ...(b.color ? { ink: swatchFor(look, b.color, look.dark ? 200 : 800).fill } : {}),
          },
        }
      : {}),
    ...(heading ? { heading } : {}),
    body,
    bodyY: pad + headH + gap,
    w: width,
    h: Math.round(pad * 2 + headH + gap + body.h),
  };
}

interface Candidate {
  arrangement: Arrangement;
  blocks: Placed[];
  /** Blocks that do not fit: by how much, along which side. */
  over: Array<{ id: string; px: number; side: 'tall' | 'wide' }>;
  /** Share of the content area no block covers. */
  white: number;
  /** A text column beside the diagram holds fewer than `MEASURE_CHARS` characters a line. */
  cramped?: boolean;
  variant?: string;
  /** The drawing the diagram block uses. */
  drawn?: Drawn;
}

/** The arrangements design rules 1 to 4 allow for these blocks, best first. */
function arrangementsFor(blocks: Block[]): Arrangement[] {
  if (!blocks.length) return ['title'];
  const texts = blocks.filter((b): b is TextBlock => b.kind === 'text'),
    diagram = blocks.some(b => b.kind === 'diagram');
  // Rule 3: one diagram with text makes two columns; the tool tries each side and above.
  if (diagram && texts.length) return ['text-left', 'text-right', 'text-above'];
  // Rule 2: a run of two to four text blocks with headings makes a row.
  if (
    !diagram &&
    texts.length >= 2 &&
    texts.length <= 4 &&
    texts.every(b => b.heading !== undefined)
  )
    return ['row'];
  // Rule 4: other blocks stack.
  return ['column'];
}

/**
 * Lay out one slide: the fit ladder of the design. 1. Try the arrangements. 2. Tighten spacing a
 * step. 3. Take the body type down a step, to the floor. A slide that still does not fit draws at
 * the floor and reports `overflow` for each block that runs out of its slot.
 */
export async function layoutSlide(deck: Deck, slide: Slide): Promise<SlideLayout> {
  const page = deck.page,
    look = resolveAppearance(deck.appearance),
    s = pageScale(page),
    diagnostics: Diagnostic[] = [],
    search: Search = { drawings: new Map(), compiles: 0, routed: 0 };
  const header = (b: number, tight: boolean) => {
    const t = typeScale(page, b, deck.appearance),
      sp = spacing(s, tight),
      width = page.w - 2 * sp.margin,
      face = look.title.face as FaceId,
      cover = !slide.blocks.length,
      title = slide.title
        ? layoutProse(
            [{ kind: 'heading', level: 0, spans: [{ text: slide.title }], line: 0 }],
            width * (cover ? 0.82 : 1),
            {
              size: t.body,
              heading: cover ? t.cover : t.title,
              tight: true,
              headingFace: face,
            },
          )
        : undefined,
      sub = slide.subtitle
        ? layoutProse(
            [{ kind: 'para', level: 0, spans: [{ text: slide.subtitle }], line: 0 }],
            width * (cover ? 0.82 : 1),
            {
              size: cover ? t.coverSub : t.subtitle,
              heading: t.heading,
              tight: true,
            },
          )
        : undefined,
      titleH = title ? title.h - t.body * 0.15 : 0,
      subGap = title && sub ? (cover ? 28 : 18) * s : 0;
    return { t, sp, title, sub, titleH, subGap, h: titleH + subGap + (sub?.h ?? 0) };
  };

  const frame = (sp: ReturnType<typeof spacing>) => ({
    x: sp.margin,
    y: sp.top,
    w: page.w - 2 * sp.margin,
    h: page.h - sp.top - sp.margin * 0.85,
  });

  const regionOf = (h: ReturnType<typeof header>) => {
    const f = frame(h.sp),
      top = f.y + (h.h ? h.h + h.sp.belowHeader : 0);
    return { x: f.x, y: top, w: f.w, h: f.y + f.h - top };
  };

  const modes: Arrangement[] = slide.arrange ? [slide.arrange.mode] : arrangementsFor(slide.blocks);
  type Pick = { c: Candidate; b: number; tight: boolean; label: number };
  let chosen: Pick | undefined, worst: Pick | undefined;
  const diagram = slide.blocks.find((x): x is DiagramBlock => x.kind === 'diagram');
  const total = (c: Candidate) => c.over.reduce((sum, o) => sum + o.px, 0),
    best = (cs: Candidate[]) => cs.reduce((a, c) => (c.white < a.white - 1e-6 ? c : a)),
    least = (cs: Candidate[]) => cs.reduce((a, c) => (total(c) < total(a) ? c : a));
  /** Every arrangement at one rung of the ladder. */
  const rung = async (b: number, tight: boolean, label: number) => {
    const h = header(b, tight),
      t = { ...h.t, label },
      cands: Candidate[] = [];
    for (const mode of modes)
      cands.push(...(await arrange(mode, slide, regionOf(h), t, tight, look, s, search)));
    return cands;
  };
  ladder: for (let b = BODY; b >= 0; b--)
    for (const tight of [false, true]) {
      const h = header(b, tight);
      // The diagram takes the largest label step that fits, from LABEL_TOP and one step under
      // the body down to the least step its annotations allow.
      const labels = diagram
        ? STEPS.filter(x => x <= LABEL_TOP)
            .map(x => x * s)
            .filter(x => x >= h.t.label - 1e-9 && x < h.t.body - 1e-9)
            .reverse()
        : [];
      // A fit with a cramped text column waits for a smaller label with a comfortable one.
      let cramped: Pick | undefined;
      for (const label of labels.length ? labels : [h.t.label]) {
        let cands = await rung(b, tight, label);
        // Each rung tries every reading direction and fold until half the compiles are spent;
        // then the best so far is kept, and the rest of the ladder only steps type.
        if (diagram && !search.variant && search.compiles >= MAX_COMPILES / 2) {
          const fits = cands.filter(c => !c.over.length);
          search.variant = (fits.length ? best(fits) : least(cands)).drawn!.variant;
        }
        // A fit on estimated sizes holds once its drawing is routed, or the rung is tried again.
        // A near miss is routed too: the estimate can run a little large.
        for (;;) {
          const fits = cands.filter(c => !c.over.length),
            roomy = fits.filter(c => !c.cramped);
          if (!roomy.length) {
            if (fits.length) {
              cramped ??= { c: best(fits), b, tight, label };
              break;
            }
            const near = least(cands),
              d = near.drawn;
            if (
              !d ||
              d.svg ||
              search.routed >= MAX_ROUTED ||
              total(near) > 0.15 * Math.max(d.w, d.h)
            )
              break;
            route(d, diagram!.id, search);
            cands = await rung(b, tight, label);
            continue;
          }
          const top = best(roomy);
          if (!top.drawn || top.drawn.svg || search.routed >= MAX_ROUTED) {
            chosen = { c: top, b, tight, label };
            break ladder;
          }
          route(top.drawn, diagram!.id, search);
          cands = await rung(b, tight, label);
        }
        worst = { c: least(cands), b, tight, label };
        if (search.compiles >= MAX_COMPILES) {
          chosen = cramped;
          break ladder;
        }
      }
      if (cramped) {
        chosen = cramped;
        break ladder;
      }
    }
  let pick = chosen ?? worst!;
  // The pick's drawing is routed, and the slide laid out again with its real frame.
  if (pick.c.drawn && !pick.c.drawn.svg) {
    const d = route(pick.c.drawn, diagram!.id, search),
      again = (await rung(pick.b, pick.tight, pick.label)).find(
        c => c.drawn === d && c.arrangement === pick.c.arrangement,
      )!;
    pick = { ...pick, c: again };
  }
  pick.c.blocks = pick.c.blocks.map(p =>
    p.kind === 'diagram' ? { ...p, svg: nested(pick.c.drawn!, p.x, p.y) } : p,
  );
  const h = header(pick.b, pick.tight),
    f = frame(h.sp),
    cover = !slide.blocks.length,
    // A title slide stands a little above the middle; any other heading sits at the top.
    headY = cover ? f.y + Math.max(0, (f.h - h.h) * 0.42) : f.y;
  // A title slide has no block to report: a title and subtitle taller than the page are its
  // overflow (break-it C15).
  if (cover && h.h > f.h + 0.5)
    diagnostics.push({
      level: 'warning',
      code: 'overflow',
      message: `Slide ${slide.id}: the title is ${Math.ceil(h.h - f.h)} px too tall. Say it in fewer words, or move some to the subtitle.`,
      line: slide.line,
      ids: [slide.id],
    });
  for (const o of pick.c.over)
    diagnostics.push({
      level: 'warning',
      code: 'overflow',
      message: `Slide ${slide.id}: ${o.id} is ${Math.ceil(o.px)} px too ${o.side} at the floor size. ${
        o.id.endsWith('.diagram')
          ? 'Remove boxes, or move text to another slide.'
          : 'Remove a bullet or split the slide.'
      }`,
      line: slide.blocks.find(b => b.id === o.id)?.line ?? slide.line,
      ids: [slide.id, o.id],
    });
  if (!cover)
    diagnostics.push({
      level: 'info',
      code: 'arrangement',
      message: arrangementNote(slide, pick.c, h.t.body),
      line: slide.arrange?.line ?? slide.line,
      ids: [slide.id],
    });
  for (const p of pick.c.blocks)
    if (p.kind === 'diagram')
      diagnostics.push(...p.scene.diagnostics.filter(d => d.level !== 'info' || d.code !== 'fit'));
  return {
    id: slide.id,
    page: { w: page.w, h: page.h },
    look,
    type: { ...h.t, label: pick.label },
    frame: f,
    region: regionOf(h),
    ...(h.title ? { title: { layout: h.title, x: f.x, y: headY } } : {}),
    ...(h.sub ? { subtitle: { layout: h.sub, x: f.x, y: headY + h.titleH + h.subGap } } : {}),
    blocks: pick.c.blocks,
    arrangement: pick.c.arrangement,
    tight: pick.tight,
    work: { compiles: search.compiles, routed: search.routed },
    diagnostics,
  };
}

/** `check`'s line for the chosen arrangement, with the `layout` line that changes it. */
function arrangementNote(slide: Slide, c: Candidate, body: number) {
  const id = slide.id,
    size = `body ${Math.round(body)} px`;
  switch (c.arrangement) {
    case 'text-left':
    case 'text-right':
      return `Slide ${id}: text ${c.arrangement === 'text-left' ? 'left' : 'right'} of the diagram, ${size}${c.variant ? `, diagram ${c.variant}` : ''}. To stack them, write: layout ${id} column`;
    case 'text-above':
      return `Slide ${id}: text above the diagram, ${size}${c.variant ? `, diagram ${c.variant}` : ''}. To set them side by side, write: layout ${id} row`;
    case 'row':
      return `Slide ${id}: blocks in a row, ${size}. To stack them, write: layout ${id} column`;
    default:
      return `Slide ${id}: blocks stacked, ${size}. To set them side by side, write: layout ${id} row`;
  }
}

/** Every way to place a slide's blocks in `region` with one arrangement. */
async function arrange(
  mode: Arrangement,
  slide: Slide,
  region: Rect,
  t: ReturnType<typeof typeScale>,
  tight: boolean,
  look: ResolvedAppearance,
  s: number,
  search: Search,
): Promise<Candidate[]> {
  if (mode === 'title') return [{ arrangement: 'title', blocks: [], over: [], white: 0 }];
  const sp = spacing(s, tight),
    texts = slide.blocks.filter((b): b is TextBlock => b.kind === 'text'),
    diagram = slide.blocks.find((b): b is DiagramBlock => b.kind === 'diagram'),
    drawings = diagram ? await drawDiagram(diagram, t.label, tight, search) : [undefined],
    // In a row with a card, every block draws as a card, so their text and edges line up.
    rowCards = texts.some(b => b.card),
    // A line of body text reads best under about 80 characters.
    measure = Math.min(region.w, t.body * 40),
    minText = t.body * 9;
  const textStack = (width: number) => {
    const placed = texts.map(b => measureText(b, width, t, tight, b.card, look));
    return {
      placed,
      h: placed.reduce((sum, p) => sum + p.h, 0) + sp.stack * Math.max(0, placed.length - 1),
    };
  };
  const out: Candidate[] = [];
  for (const d of drawings) {
    const over: Candidate['over'] = [],
      blocks: Placed[] = [];
    let cramped = false;
    const place = (p: Omit<PlacedText, 'x' | 'y'>, x: number, y: number) =>
      blocks.push({ ...p, x, y });
    const placeDiagram = (x: number, y: number) =>
      blocks.push({
        kind: 'diagram',
        id: diagram!.id,
        x,
        y,
        w: d!.w,
        h: d!.h,
        label: d!.label,
        scene: d!.scene,
        // Filled in once the slide's pick is routed.
        svg: '',
      });
    const stackAt = (placed: Array<Omit<PlacedText, 'x' | 'y'>>, x: number, y: number) => {
      for (const p of placed) {
        place(p, x, y);
        y += p.h + sp.stack;
      }
    };
    if (mode === 'text-left' || mode === 'text-right') {
      // The text takes the width the diagram leaves, to a readable measure; both columns meet
      // the margins.
      const dw = d!.w,
        tw = Math.min(region.w - sp.column - dw, t.body * 40);
      if (tw < minText) over.push({ id: diagram!.id, px: minText - tw, side: 'wide' });
      cramped = tw < t.body * EM_PER_CHAR * MEASURE_CHARS;
      const stack = textStack(Math.max(tw, minText)),
        band = Math.max(stack.h, d!.h),
        y0 = region.y + Math.max(0, (region.h - band) * LIFT),
        right = region.x + region.w,
        [tx, dx] =
          mode === 'text-left' ? [region.x, right - dw] : [right - Math.max(tw, minText), region.x];
      stackAt(stack.placed, tx, y0 + (band - stack.h) / 2);
      placeDiagram(dx, y0 + (band - d!.h) / 2);
      for (const p of stack.placed)
        if (stack.h > region.h) over.push({ id: p.id, px: stack.h - region.h, side: 'tall' });
      if (d!.h > region.h) over.push({ id: diagram!.id, px: d!.h - region.h, side: 'tall' });
    } else if (mode === 'text-above') {
      const stack = textStack(measure),
        room = region.h - stack.h - sp.stack,
        band = stack.h + sp.stack + d!.h,
        y0 = region.y + Math.max(0, (region.h - band) * LIFT);
      stackAt(stack.placed, region.x, y0);
      placeDiagram(region.x + Math.max(0, (region.w - d!.w) / 2), y0 + stack.h + sp.stack);
      if (d!.w > region.w) over.push({ id: diagram!.id, px: d!.w - region.w, side: 'wide' });
      if (d!.h > room) over.push({ id: diagram!.id, px: d!.h - room, side: 'tall' });
    } else if (mode === 'row') {
      const n = slide.blocks.length,
        dw = d ? Math.min(d.w, region.w * 0.6) : 0,
        tw = (region.w - dw - sp.column * (n - 1)) / Math.max(1, texts.length),
        placed = texts.map(b => measureText(b, tw, t, tight, rowCards, look)),
        band = Math.max(d?.h ?? 0, ...placed.map(p => p.h), rowCards ? region.h * ROW_FILL : 0),
        y0 = region.y + Math.max(0, (region.h - band) * LIFT);
      let x = region.x,
        i = 0;
      for (const b of slide.blocks) {
        if (b.kind === 'diagram') {
          placeDiagram(x, y0 + (band - d!.h) / 2);
          if (d!.w > dw) over.push({ id: b.id, px: d!.w - dw, side: 'wide' });
          x += dw + sp.column;
        } else {
          // Cards in a row stand as tall as the tallest.
          place(rowCards ? { ...placed[i], h: band } : placed[i], x, y0);
          if (placed[i].h > region.h)
            over.push({ id: b.id, px: placed[i].h - region.h, side: 'tall' });
          i++;
          x += tw + sp.column;
        }
      }
      if (tw < minText && texts.length)
        over.push({ id: texts[0].id, px: minText - tw, side: 'wide' });
      if (d && d.h > region.h) over.push({ id: diagram!.id, px: d.h - region.h, side: 'tall' });
    } else {
      // A stack, in block order: text at a readable measure, the diagram centred.
      const placed = new Map(texts.map(b => [b, measureText(b, measure, t, tight, b.card, look)]));
      const band =
        [...placed.values()].reduce((sum, p) => sum + p.h, 0) +
        (d?.h ?? 0) +
        sp.stack * (slide.blocks.length - 1);
      // Text alone starts under the title; a stack with a diagram or a card centres optically.
      const plain = !d && !texts.some(b => b.card);
      let y = region.y + (plain ? 0 : Math.max(0, (region.h - band) * LIFT));
      for (const b of slide.blocks) {
        if (b.kind === 'diagram') {
          placeDiagram(region.x + Math.max(0, (region.w - d!.w) / 2), y);
          if (d!.w > region.w) over.push({ id: b.id, px: d!.w - region.w, side: 'wide' });
          y += d!.h + sp.stack;
        } else {
          place(placed.get(b)!, region.x, y);
          y += placed.get(b)!.h + sp.stack;
        }
      }
      if (band > region.h) {
        const last = slide.blocks.at(-1)!;
        over.push({ id: last.id, px: band - region.h, side: 'tall' });
      }
    }
    // A word or a marker wider than its column runs past it: that is overflow too.
    for (const b of blocks)
      if (b.kind === 'text' && b.body.w + 2 * b.pad > b.w + 0.5)
        over.push({ id: b.id, px: b.body.w + 2 * b.pad - b.w, side: 'wide' });
    const covered = blocks.map(inked).reduce((sum, b) => sum + b.w * b.h, 0);
    out.push({
      arrangement: mode,
      blocks,
      over: dedupe(over),
      white: 1 - covered / (region.w * region.h),
      ...(cramped ? { cramped } : {}),
      ...(d && d.variant !== 'as written' ? { variant: d.variant } : {}),
      ...(d ? { drawn: d } : {}),
    });
  }
  return out;
}

/** What a block draws on: a text block's measured lines and padding, a diagram's frame. */
const inked = (b: Placed): Rect =>
  b.kind === 'text' ? { ...b, w: Math.min(b.w, b.body.w + 2 * b.pad) } : b;

/**
 * The share of the free area under the title that the blocks' bounding box covers: 0 for an
 * empty slide, 1 for blocks that reach every side of it.
 */
export function coverage(layout: SlideLayout) {
  const r = layout.region,
    boxes = layout.blocks.map(inked);
  if (!boxes.length || !r.h) return 0;
  const x0 = Math.min(...boxes.map(b => b.x)),
    y0 = Math.min(...boxes.map(b => b.y)),
    x1 = Math.max(...boxes.map(b => b.x + b.w)),
    y1 = Math.max(...boxes.map(b => b.y + b.h));
  return ((x1 - x0) * (y1 - y0)) / (r.w * r.h);
}

/** One entry per block: the largest shortfall on each side. */
function dedupe(over: Candidate['over']) {
  const by = new Map<string, Candidate['over'][number]>();
  for (const o of over) {
    const key = o.id + o.side,
      had = by.get(key);
    if (!had || had.px < o.px) by.set(key, o);
  }
  return [...by.values()];
}

/** A drawing's root `<svg>` turned into a nested one placed at x, y, cropped to its content. */
function nested(d: Drawn, x: number, y: number) {
  return d.svg!.replace(
    /^<svg [^>]*>/,
    `<svg x="${round(x)}" y="${round(y)}" width="${round(d.w)}" height="${round(d.h)}" viewBox="${d.x} ${d.y} ${d.w} ${d.h}" overflow="visible">`,
  );
}

const round = (n: number) => Math.round(n * 100) / 100;

// --- Drawing -----------------------------------------------------------------------------------

/** The faces a slide draws its own text in, for `@font-face` rules. */
export function slideFaces(layout: SlideLayout): FaceId[] {
  const faces = new Set<FaceId>([layout.look.title.face as FaceId, 'sans-400']);
  const all = [
    ...(layout.title ? [layout.title.layout] : []),
    ...(layout.subtitle ? [layout.subtitle.layout] : []),
    ...layout.blocks.flatMap(b =>
      b.kind === 'text' ? [b.body, ...(b.heading ? [b.heading] : [])] : [],
    ),
  ];
  for (const l of all) for (const line of l.lines) for (const r of line.runs) faces.add(r.face);
  return [...faces];
}

/** The slide as one SVG: the page in the theme's canvas color, the heading, and each block. */
export function slideSvg(layout: SlideLayout, fontCss = ''): string {
  const { w, h } = layout.page,
    look = layout.look,
    ink = {
      text: look.text,
      muted: look.muted,
      link: linkInk(look, look.canvas),
      code: swatchFor(look, 'slate', look.dark ? 800 : 100, 'group').fill,
    },
    out = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" data-slide="${esc(layout.id)}" data-theme="${look.theme}">`,
      `<defs><style>${fontCss}text.code-text{font-variant-ligatures:none}</style></defs>`,
      `<rect width="${w}" height="${h}" fill="${look.canvas}"/>`,
    ];
  // A title slide carries a short bar in the theme's second color above its title.
  if (layout.title && layout.arrangement === 'title') {
    const s = pageScale(layout.page);
    out.push(
      `<rect x="${round(layout.title.x)}" y="${round(layout.title.y - 44 * s)}" width="${round(80 * s)}" height="${round(8 * s)}" rx="${round(2 * s)}" fill="${swatchFor(look, 'secondary', look.dark ? 400 : 600).fill}"/>`,
    );
  }
  if (layout.title) out.push(proseSvg(layout.title.layout, layout.title.x, layout.title.y, ink));
  if (layout.subtitle)
    out.push(
      proseSvg(layout.subtitle.layout, layout.subtitle.x, layout.subtitle.y, {
        ...ink,
        text: look.muted,
      }),
    );
  for (const b of layout.blocks) {
    if (b.kind === 'diagram') {
      out.push(`<g data-block="${esc(b.id)}">${b.svg}</g>`);
      continue;
    }
    out.push(`<g data-block="${esc(b.id)}">`);
    if (b.card)
      out.push(
        `<rect x="${round(b.x)}" y="${round(b.y)}" width="${round(b.w)}" height="${round(b.h)}" rx="${round(look.radius * 2)}" fill="${b.card.fill}" stroke="${b.card.stroke}" stroke-width="1.5"/>`,
      );
    if (b.heading)
      out.push(
        proseSvg(b.heading, b.x + b.pad, b.y + b.pad, { ...ink, text: b.card?.ink ?? look.text }),
      );
    out.push(proseSvg(b.body, b.x + b.pad, b.y + b.bodyY, ink), '</g>');
  }
  out.push('</svg>\n');
  return out.join('\n');
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The slide `id` names, or the first; throws when there is none by that id. */
export function pickSlide(deck: Deck, id?: string) {
  if (!id) return deck.slides[0];
  const slide = deck.slides.find(x => x.id === id);
  if (!slide)
    throw new DslError(`No slide ${id}. Slides: ${deck.slides.map(x => x.id).join(', ')}.`);
  return slide;
}
