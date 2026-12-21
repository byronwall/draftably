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
import { checkSource, compileParsed, layoutFor, type Diagnostic, type Scene } from './compile';
import { projectScene } from './project';
import {
  hasSlides,
  isSection,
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
  CONTRAST,
  ensureContrast,
  linkInk,
  resolveAppearance,
  swatchFor,
  type DiagramAppearance,
  type ResolvedAppearance,
} from '../model/appearance';
import {
  measureText as measureWidth,
  truncateText,
  type FaceId,
  drawnFaces,
  type TypeProfile,
} from '../model/fonts';
import { edgeLabelType, LABEL_WRAP, MESSAGE_WRAP, PHASE_WRAP } from '../model/labels';
import { FRAME_PAD } from '../model/frame';
import {
  layoutProse,
  proseSvg,
  readProse,
  readSpans,
  proseRefs,
  badgeAt,
  fontAttrs,
  type ProseItem,
  type ProseLayout,
} from '../model/prose';
import { unsafeLinks } from '../model/rich-text';
import { rangeRect } from '../model/ranges';
import { route } from '../graph-api/route';
import type { RouteScope } from '../model/routes';
import type { Diagram, Rect } from '../model/types';
import { renderSvg } from '../runtime/svg-renderer';
import { CONTEXT_FADE, withState } from '../model/status';
import { styleOf } from '../model/graph';
import {
  MAX_VIEW,
  membersOf,
  readShow,
  viewOf,
  type ModelSource,
  type Show,
  type View,
} from './views';
import {
  BLOCK_WORDS,
  bleedImage,
  checkImageCount,
  embedImage,
  imageSvg,
  measureImage,
  measureQuote,
  measureStat,
  measureTable,
  quoteSvg,
  readImageBlock,
  readQrBlock,
  readQuote,
  readStat,
  readTableBlock,
  statInk,
  statSize,
  deltaUnder,
  statSteps,
  statSvg,
  tableSvg,
  type ImageBlock,
  type ImageHref,
  type Inks,
  type OtherBlock,
  type PlacedImage,
  type PlacedQuote,
  type PlacedStat,
  type PlacedTable,
  type StatBlock,
  type TableBlock,
} from './slide-blocks';
import { IMAGE_LIMITS, type ImageFiles } from '../model/image-file';
import { contrast } from '../model/appearance';
import { linePaints } from '../model/paint';
import { rowInk } from '../model/legend';
import { flows, KINDS, kindOf, pageUnit, PX_PER_MM, readPage, type Page } from './pages';
import { layoutFlow } from './flow';
import { esc } from '../model/xml';

export type { Page } from './pages';

/** Limits, so a large file reports a problem instead of hanging. */
const MAX_SLIDES = 200,
  /** Panels on one poster: past this, panels are too small to read across a room. */
  MAX_PANELS = 40,
  MAX_BLOCKS = 12,
  MAX_BODY_LINES = 120,
  MAX_BODY_CHARS = 12_000;
/** A PDF of a deck holds at most this many pages: slides and build steps. */
export const MAX_PAGES = 1000;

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
  /** What the slide's `show` lines draw of the deck's model. */
  view?: View;
  /** `map=on`: the whole model, for the locator. */
  whole?: Model;
  /** `like=`: the label, gap scale and reading the slide it matches drew at. */
  fix?: Fix;
  /** The slide's build or state steps: its key lists a line's color any of them draws. */
  steps?: Step[];
  /** The host's routing limit, one for the whole deck; unset draws in full. */
  scope?: RouteScope;
}

/** A drawing held to one label size, and to one gap scale and root variant when they are set. */
export interface Fix {
  label: number;
  gaps?: number;
  variant?: string;
}

export type Block = TextBlock | DiagramBlock | OtherBlock;

/** A `fit=bleed` image: it fills the page behind the title and takes no slot. */
export const isBleed = (b: Block): b is ImageBlock => b.kind === 'image' && b.fit === 'bleed';
/** The blocks the arrangement places: all but a bleed image. */
export const slotsOf = (slide: Pick<Slide, 'blocks'>) => slide.blocks.filter(b => !isBleed(b));
const bleedOf = (slide: Pick<Slide, 'blocks'>) => slide.blocks.find(isBleed);
/** A diagram, an image in a slot or a table: what text sits beside in two columns. */
const isFigure = (b: Block): b is DiagramBlock | TableBlock | ImageBlock =>
  b.kind === 'diagram' || b.kind === 'table' || (b.kind === 'image' && !isBleed(b));

/** A `state` line in a slide: one step that puts `ids` in focus. */
export interface SlideState {
  id: string;
  label: string;
  /** Diagram ids, text block ids and `<text>.<anchor>` line ids. */
  ids: string[];
  rest: 'dim' | 'plain';
  line: number;
}

/** An `edge` with a text block or one of its lines at an end; the slide draws it. */
export interface TextLink {
  id: string;
  from: string;
  to: string;
  label?: string;
  dashed: boolean;
  line: number;
}

export interface Slide {
  id: string;
  title: string;
  subtitle?: string;
  blocks: Block[];
  /** `layout <slideId> row|column`. */
  arrange?: { mode: 'row' | 'column'; line: number };
  /** `say` lines: speaker notes, never drawn. */
  say: string[];
  /** `build`: a step per top-level bullet, or per block; with no `by=`, bullets when there are any. */
  build?: { by?: 'bullet' | 'block'; line: number };
  /** `state` lines: a step each, in file order. */
  states: SlideState[];
  links: TextLink[];
  /** The slide's `show` lines: what it draws of the deck's model. */
  view?: View;
  /** A view past `MAX_VIEW` boxes: the slide draws no diagram, and `check` says it is crowded. */
  crowded?: boolean;
  /** `span=2` or `span=all` on a poster's panel: the columns it crosses. */
  span?: number;
  /**
   * The statements the diagram block's model is read from, in order: the file's shared lines, the
   * lines its `show` lines draw, and its own lines (`layout <id>.diagram` as `layout root`).
   */
  parts: { shared: Statement[]; shown: Statement[]; own: Statement[] };
  line: number;
}

export interface Deck {
  title?: string;
  page: Page;
  appearance: DiagramAppearance;
  slides: Slide[];
  /** `config fit=strict`: smaller type than the preferred body, or a continued slide, is an error. */
  strict: boolean;
  /** The lines above the first slide that declare objects: the model the slides show. */
  model?: ModelSource;
  /** A print page's `subtitle` lines above the first panel: under the title, then authors. */
  subtitles?: string[];
}

export { hasSlides, isSection };

/**
 * Refuse a file the CLI cannot read: a diagram that does not compile, or a deck that does not parse.
 * Throws `DslError`.
 */
export function checkFile(source: string, files?: CodeFiles) {
  const doc = readSource(source);
  if (hasSlides(doc)) parseDeck(doc, files);
  else checkSource(source, files);
}

/** Lines the file shares with every slide: the theme and its colors and the file's settings. */
const SHARED = ['theme', 'theme-color', 'config'];

/**
 * Read a deck. Throws `DslError` with a line number for the first problem, as `parseModel`
 * does; each slide's diagram goes through `parseModel` itself, so its errors are the same.
 */
export function parseDeck(
  source: string | SourceDoc,
  files?: CodeFiles,
  images?: ImageFiles,
): Deck {
  const doc = typeof source === 'string' ? readSource(source) : source;
  const statements = doc.lines.filter((l): l is Statement => l.kind === 'statement');
  const shared: Statement[] = [],
    modelLines: Statement[] = [];
  let page: Page | undefined,
    title: string | undefined,
    strict = false;
  const sections: Array<{ head: Statement; lines: Statement[] }> = [],
    subtitles: Statement[] = [];
  for (const s of statements) {
    const fail = (message: string): never => {
      throw new DslError(message, s.line);
    };
    if (isSection(s.command)) {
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
      // `config fit=` is the deck's own setting; the rest of the line is the diagram's.
      const fit = s.command === 'config' ? s.attrs.find(([k]) => k === 'fit') : undefined;
      if (fit) {
        if (fit[1].value !== 'strict' && fit[1].value !== 'auto')
          fail(`Expected config fit=strict|auto; got ${fit[1].value}.`);
        strict = fit[1].value === 'strict';
        const rest = s.attrs.filter(a => a !== fit);
        if (rest.length || s.args.length) shared.push({ ...s, attrs: rest });
      } else shared.push(s);
    } else if (!sections.length) {
      // A print page's title band takes `subtitle` lines; the page may come after them.
      if (s.command === 'subtitle') {
        subtitles.push(s);
        continue;
      }
      // Lines above the first slide are the model, drawn where a slide's `show` asks.
      if (SLIDE_ONLY.includes(s.command))
        fail(
          `${s.command} belongs to a slide. Lines above the first slide are the model: nodes, groups, edges and their layout. Move this line under a slide line.`,
        );
      modelLines.push(s);
    } else sections.at(-1)!.lines.push(s);
  }
  page ??= { w: 1920, h: 1080, line: 0 };
  const flow = flows(page);
  if (subtitles.length && !flow)
    throw new DslError(
      'subtitle belongs to a slide. Lines above the first slide are the model: nodes, groups, edges and their layout. Move this line under a slide line.',
      subtitles[0].line,
    );
  const heads = subtitles.map(s => {
    if (s.args.length !== 1 || !s.args[0].quoted || !s.args[0].value.trim() || s.attrs.length)
      throw new DslError(
        'subtitle takes one quoted line: subtitle "B. Wall · December 2026".',
        s.line,
      );
    return s.args[0].value;
  });
  if (heads.length > 3)
    throw new DslError(
      'A print page takes at most three subtitle lines under its title.',
      subtitles[3].line,
    );
  if (flow && sections.length > MAX_PANELS && kindOf(page) === 'poster')
    throw new DslError(
      `Limit: ${MAX_PANELS} panels on a poster. Move some to a second poster or a handout.`,
      sections[MAX_PANELS].head.line,
    );
  const appearance = parseModel({ lines: shared }).appearance;
  let model: ModelSource | undefined;
  if (modelLines.length) {
    // The model parser's own limits (500 nodes and groups) bound the model.
    const m = parseModel({ lines: [...shared, ...modelLines] }, files);
    if (!m.objects.length)
      throw new DslError(
        'The lines above the first slide are the model, and it has no node or group. Add nodes, or move these lines into a slide.',
        modelLines[0].line,
      );
    model = { model: m, lines: modelLines };
  }
  const ids = new Set<string>();
  const imageLines = statements.filter(s => s.command === 'image');
  checkImageCount(imageLines.length, imageLines[IMAGE_LIMITS.count]?.line ?? 0);
  const slides = sections.map(({ head, lines }) => {
    const slide = readSlide(head, lines, shared, files, model, [...ids], images, page);
    if (ids.has(slide.id)) throw new DslError(`Duplicate slide ${slide.id}.`, head.line);
    const diagram = slide.blocks.find((x): x is DiagramBlock => x.kind === 'diagram');
    if (diagram) diagram.steps = stepsOf(slide);
    ids.add(slide.id);
    return slide;
  });
  return {
    ...(title ? { title } : {}),
    page,
    appearance,
    slides,
    strict,
    ...(model ? { model } : {}),
    ...(heads.length ? { subtitles: heads } : {}),
  };
}

/** Words that belong to a slide and never to the model above the first one. */
const SLIDE_ONLY = ['text', 'show', 'build', 'say', 'subtitle', ...BLOCK_WORDS];

function readSlide(
  head: Statement,
  lines: Statement[],
  shared: Statement[],
  files?: CodeFiles,
  src?: ModelSource,
  earlier: string[] = [],
  images?: ImageFiles,
  page?: Page,
) {
  const fail = (message: string, line = head.line): never => {
    throw new DslError(message, line);
  };
  const word = head.command,
    [idWord, titleWord, ...extra] = head.args;
  if (!idWord || idWord.quoted || !isIdentifier(idWord.value))
    fail(`A ${word} needs an id and its title: ${word} why "Orders persist before payment".`);
  if ((titleWord && !titleWord.quoted) || extra.length || head.attrs.some(([k]) => k !== 'span'))
    fail(`${word} takes an id and one quoted title: ${word} why "Orders persist before payment".`);
  const columns = page?.columns,
    spanWord = head.attrs.find(([k]) => k === 'span')?.[1].value;
  let span: number | undefined;
  if (spanWord !== undefined) {
    if (!columns)
      fail(
        'span= makes a panel cross a poster\'s columns: page a1 portrait columns=3, then panel id "Heading" span=2.',
      );
    span = spanWord === 'all' ? columns! : Number(spanWord);
    if (!Number.isInteger(span) || span < 1 || span > columns!)
      fail(`span= takes 1 to ${columns} or all on this page; got ${spanWord}.`);
  }
  const id = idWord.value,
    diagramId = `${id}.diagram`;
  const slide: Slide = {
    id,
    title: titleWord?.value ?? '',
    blocks: [],
    say: [],
    states: [],
    links: [],
    ...(span && span > 1 ? { span } : {}),
    parts: { shared, shown: [], own: [] },
    line: head.line,
  };
  // Text blocks first, so an edge, note or state above a text line can name it.
  const texts = new Map<Statement, TextBlock>();
  for (const s of lines)
    if (s.command === 'text') texts.set(s, readText(s, `${id}.text${texts.size + 1}`));
  const textOf = (ref: string) =>
    [...texts.values()].find(b => ref === b.id || ref.startsWith(b.id + '.'));
  // Stats, quotes, tables and images, each named `<slide>.<word><N>` when it has no id.
  const others = new Map<Statement, OtherBlock>(),
    counts = new Map<string, number>();
  for (const s of lines) {
    if (!(BLOCK_WORDS as readonly string[]).includes(s.command)) continue;
    const n = (counts.get(s.command) ?? 0) + 1,
      auto = `${id}.${s.command}${n}`;
    counts.set(s.command, n);
    others.set(
      s,
      s.command === 'stat'
        ? readStat(s, auto)
        : s.command === 'quote'
          ? readQuote(s, auto)
          : s.command === 'table'
            ? readTableBlock(s, auto)
            : s.command === 'qr'
              ? readQrBlock(s, auto)
              : readImageBlock(s, auto, images),
    );
  }
  if ([...others.values()].filter(isBleed).length > 1)
    fail(`Slide ${id} has two fit=bleed images. A bleed fills the page: keep one.`);
  const print = !!page && flows(page);
  if (print)
    for (const [s, b] of others)
      if (isBleed(b))
        fail(
          `fit=bleed fills a slide's page, and ${id} is a panel of a print page. Use fit=cover to fill the panel's width.`,
          s.line,
        );
  const diagramLines: Statement[] = [],
    shows: Statement[] = [],
    asides: Array<{ text: string; near: string; line: number }> = [];
  let diagramAt = -1,
    order: { ids: string[]; line: number } | undefined;
  for (const s of lines) {
    const scope = s.args[0]?.value,
      quoted = (message: string) => {
        if (s.args.length !== 1 || !s.args[0].quoted || !s.args[0].value.trim() || s.attrs.length)
          fail(message, s.line);
        return s.args[0].value;
      };
    if (s.command === 'subtitle') {
      if (slide.subtitle !== undefined) fail('A slide has one subtitle.', s.line);
      slide.subtitle = quoted('subtitle takes one quoted line: subtitle "The one-line takeaway".');
    } else if (s.command === 'text') {
      slide.blocks.push(texts.get(s)!);
    } else if (others.has(s)) {
      slide.blocks.push(others.get(s)!);
    } else if (s.command === 'say') {
      slide.say.push(quoted('say takes one quoted line: say "What to tell the room".'));
    } else if (print && (s.command === 'build' || s.command === 'state')) {
      fail(
        `${s.command} makes the steps of a slide shown in turn; a print page is one picture. Remove the line.`,
        s.line,
      );
    } else if (s.command === 'build') {
      if (slide.build) fail('A slide has one build line.', s.line);
      const by = s.attrs.find(([k]) => k === 'by')?.[1].value;
      if (
        s.args.length ||
        s.attrs.some(([k]) => k !== 'by') ||
        (by && by !== 'bullet' && by !== 'block')
      )
        fail('build takes by=bullet or by=block: build by=bullet.', s.line);
      slide.build = { ...(by ? { by: by as 'bullet' | 'block' } : {}), line: s.line };
    } else if (s.command === 'state') {
      slide.states.push(...readState(s, slide.states));
    } else if (
      s.command === 'edge' &&
      (textOf(s.args[1]?.value ?? '') || textOf(s.args[3]?.value ?? ''))
    ) {
      const [eid, from, arrow, to, label, ...more] = s.args;
      if (
        !eid ||
        eid.quoted ||
        !from ||
        !to ||
        arrow?.value !== '->' ||
        more.length ||
        (label && !label.quoted)
      )
        fail('Edges use: edge id source -> target "label".', s.line);
      if (s.attrs.some(([k, w]) => k !== 'kind' || (w.value !== 'async' && w.value !== 'sync')))
        fail('An edge from a text line takes only kind=async.', s.line);
      slide.links.push({
        id: eid.value,
        from: from.value,
        to: to.value,
        ...(label ? { label: label.value } : {}),
        dashed: s.attrs.some(([, w]) => w.value === 'async'),
        line: s.line,
      });
    } else if (
      s.command === 'note' &&
      textOf(s.attrs.find(([k]) => k === 'near')?.[1].value ?? '')
    ) {
      const near = s.attrs.find(([k]) => k === 'near')![1].value;
      if (s.args.length !== 1 || !s.args[0].quoted || s.attrs.length !== 1)
        fail(
          `A note on a text line takes its text and near= only: note "Why" near=${near}.`,
          s.line,
        );
      asides.push({ text: s.args[0].value, near, line: s.line });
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
    } else if (s.command === 'show') {
      if (diagramAt < 0) diagramAt = slide.blocks.length;
      shows.push(s);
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
  if (slide.build && slide.states.length)
    fail(
      `Slide ${id} has a build line and state lines. Use one: build makes the steps from the bullets, state lines name each step.`,
      slide.build.line,
    );
  // Model ids name one object in every slide, so a slide's own lines may not reuse them.
  const modelIds = new Set([
    ...(src?.model.objects.map(o => o.id) ?? []),
    ...(src?.model.edges.map(e => e.id) ?? []),
  ]);
  for (const s of diagramLines)
    if (
      ['node', 'group', 'edge', 'milestone', 'action'].includes(s.command) &&
      modelIds.has(s.args[0]?.value ?? '')
    )
      fail(
        `${s.command} ${s.args[0].value} on slide ${id} has the id of a model object. Draw the model's with show ${s.args[0].value}, or give this one another id.`,
        s.line,
      );
  let viewLines: Statement[] = [];
  if (shows.length) {
    if (!src)
      fail(
        'show draws objects of the model, and this file has none. Write node, group and edge lines above the first slide.',
        shows[0].line,
      );
    const made = viewOf(readShow(shows), src!, id, earlier);
    slide.view = made.view;
    // A view far past what a slide holds is crowded without a fit search (`MAX_VIEW`).
    if (made.view.boxes > MAX_VIEW) slide.crowded = true;
    else viewLines = made.lines;
  }
  slide.parts = { shared, shown: viewLines, own: diagramLines };
  if (viewLines.length || diagramLines.length) {
    const visible = new Set(slide.view?.shown);
    const unitView =
      slide.view && src
        ? new Map(src.model.objects.filter(o => o.chart && visible.has(o.id)).map(o => [o.id, o]))
        : undefined;
    const model = parseModel(
      { lines: [...shared, ...viewLines, ...diagramLines] },
      files,
      unitView,
    );
    if (src && unitView?.size)
      for (const e of src.model.edges)
        if (e.unitTie && visible.has(e.source) && visible.has(e.target)) model.edges.push({ ...e });
    if (!model.objects.length)
      fail(
        `Slide ${id} has diagram lines but no node or group. Add a node, or remove the lines.`,
        (shows[0] ?? diagramLines[0]).line,
      );
    slide.blocks.splice(diagramAt < 0 ? slide.blocks.length : diagramAt, 0, {
      kind: 'diagram',
      id: diagramId,
      model,
      line: Math.min(...[...shows, ...diagramLines].map(s => s.line)),
      ...(slide.view ? { view: slide.view } : {}),
      ...(slide.view?.map ? { whole: src!.model } : {}),
    });
  }
  if (slide.blocks.length > MAX_BLOCKS)
    fail(
      `Limit: ${MAX_BLOCKS} blocks on a slide; slide ${id} has ${slide.blocks.length}. Split it.`,
    );
  const model = slide.blocks.find((b): b is DiagramBlock => b.kind === 'diagram')?.model,
    objects = new Set(model?.objects.map(o => o.id) ?? []);
  for (const b of slide.blocks)
    if (
      b.kind !== 'diagram' &&
      (objects.has(b.id) || slide.blocks.some(x => x !== b && x.id === b.id))
    )
      fail(
        `Duplicate id ${b.id} on slide ${id}: a ${b.kind} block's id must differ from every other id.`,
        b.line,
      );
  // A line id names a text block, or one of its `{#id}` lines.
  const known = (ref: string) => {
    const b = textOf(ref);
    return b && (ref === b.id || b.items.some(it => `${b.id}.${it.anchor}` === ref));
  };
  const diagramIds = new Set([
    ...objects,
    ...(model?.edges.map(e => e.id) ?? []),
    ...(model?.objects.flatMap(o => o.code?.ranges?.map(r => `${o.id}.${r.name}`) ?? []) ?? []),
  ]);
  const lineIds = () =>
    [...texts.values()].flatMap(b => [
      b.id,
      ...b.items.flatMap(it => (it.anchor ? [`${b.id}.${it.anchor}`] : [])),
    ]);
  for (const a of asides) {
    if (!known(a.near))
      fail(`Unknown text line ${a.near} in note near=. Lines: ${lineIds().join(', ')}.`, a.line);
    const b = textOf(a.near)!,
      at = b.items.findIndex(it => `${b.id}.${it.anchor}` === a.near);
    // The note goes under its line and the lines nested in it.
    let end = at < 0 ? b.items.length : at + 1;
    while (at >= 0 && end < b.items.length && b.items[end].level > b.items[at].level) end++;
    b.items.splice(end, 0, {
      kind: 'note',
      level: at < 0 ? 0 : b.items[at].level + 1,
      spans: readSpans(a.text),
      line: 0,
    });
  }
  for (const l of slide.links) {
    for (const end of [l.from, l.to])
      if (!known(end) && !objects.has(end))
        fail(
          `Unknown ${end} in edge ${l.id}. An edge on a slide joins a text line (${lineIds().join(', ')}) and a box (${[...objects].join(', ') || 'none'}).`,
          l.line,
        );
    if (!!textOf(l.from) === !!textOf(l.to) && known(l.from) && known(l.to))
      fail(`Edge ${l.id} joins two text lines. Join a text line and a box.`, l.line);
  }
  for (const st of slide.states)
    for (const x of st.ids)
      if (!known(x) && !diagramIds.has(x) && ![...others.values()].some(b => b.id === x))
        fail(
          `Unknown id ${x} in state ${st.id}. A slide state names boxes, lines, code ranges, blocks or text lines.`,
          st.line,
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

/** A `state` line in a slide; a second line with the same id adds to its ids. */
function readState(s: Statement, states: SlideState[]): SlideState[] {
  const fail = (message: string): never => {
    throw new DslError(message, s.line);
  };
  const [sid, maybeLabel] = s.args;
  if (!sid || sid.quoted || !isIdentifier(sid.value))
    fail('A state needs an id: state s1 "Orders first" orders points.first.');
  const label = maybeLabel?.quoted ? maybeLabel.value : undefined,
    ids = s.args.slice(label === undefined ? 1 : 2).map(w => w.value);
  for (const [k, w] of s.attrs)
    if (k !== 'rest' || (w.value !== 'dim' && w.value !== 'plain'))
      fail(`A state takes rest=dim|plain only; got ${k}=${w.value}.`);
  const rest = s.attrs.find(([k]) => k === 'rest')?.[1].value as 'dim' | 'plain' | undefined;
  const had = states.find(x => x.id === sid.value);
  if (had) {
    had.ids.push(...ids);
    if (rest) had.rest = rest;
    return [];
  }
  return [{ id: sid.value, label: label ?? sid.value, ids, rest: rest ?? 'dim', line: s.line }];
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
  const items = readProse(body),
    anchors = new Map<string, number>();
  for (const it of items) {
    if (!it.anchor) continue;
    const at = s.line + it.line,
      first = anchors.get(it.anchor);
    if (first !== undefined)
      throw new DslError(
        `Duplicate anchor {#${it.anchor}} in text ${id}: lines ${first} and ${at} both have it. Give each line its own anchor.`,
        at,
      );
    anchors.set(it.anchor, at);
  }
  return {
    kind: 'text',
    id,
    ...(heading !== undefined ? { heading } : {}),
    items,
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
/** The largest diagram label step beside text; the label also stays at least one step under the body. */
const LABEL_TOP = 32;
/** The largest label of a diagram that is the slide's only block: one step under the title. */
const ALONE_TOP = 48;

/**
 * Pixels per ladder pixel (`pageUnit`): 1 on a 16:9 slide, a 1200×630 card and a poster, 0.375 on
 * a document. A screen page's unit is its short side over 1080.
 */
export const pageScale = (page: Pick<Page, 'w' | 'h' | 'kind'>) => pageUnit(page);

/** The index of the least step a page's text takes: its kind's floor. */
export const floorStep = (page: Pick<Page, 'w' | 'h' | 'kind'>) => KINDS[kindOf(page)].floor;

/** The sizes a slide draws in, at body step `b`. Each page kind sets its floor and fixed roles. */
export function typeScale(page: Pick<Page, 'w' | 'h' | 'kind'>, b: number) {
  const s = pageScale(page),
    k = KINDS[kindOf(page)],
    at = (i: number) => STEPS[Math.max(k.floor, Math.min(STEPS.length - 1, i))] * s;
  return {
    /** Pixels per ladder pixel: what the blocks scale their rules and gaps by. */
    unit: s,
    floor: STEPS[k.floor] * s,
    title: k.title * s,
    /** The line under a slide title reads at the body size, in the muted ink. */
    subtitle: at(b),
    body: at(b),
    heading: at(b + 1),
    label: labelStep(page),
    /** Title slide; on a print page, the page's title band. */
    cover: k.cover * s,
    coverSub: k.coverSub * s,
    /** A reference badge's number, and the footer: the floor, or a little under the body. */
    badge: Math.max(STEPS[k.floor] * s, at(b) * 0.55),
    /** Nested points and notes: a step under the body, never under the floor. */
    nested: at(b - 1),
    /** A stat's value, and a lone stat row's: display steps well above the body. */
    display: k.display * s,
    /** A quote, a step above the body; a lone quote two. */
    quote: at(b + 2),
    quoteAlone: at(b + 3),
  };
}

/**
 * The diagram's least label: node titles at the page kind's floor, 20 px at 1080p on a screen
 * slide (Byron's call, W11) and 24 px on a card or poster. A theme's annotations run smaller than
 * its titles (0.73 to 0.88 of them), so on a slide they draw at about 15 to 18 px.
 */
export function labelStep(page: Pick<Page, 'w' | 'h' | 'kind'>) {
  return (LABEL_FLOOR || STEPS[floorStep(page)]) * pageScale(page);
}

/**
 * A measurement knob, not part of the language: `DRAFTABLY_LABEL_FLOOR=18` sets the least diagram
 * label in px at 1080p, for `scripts/slide-views.ts` to measure how many examples another floor
 * would fit. It takes an integer from 16 to 24; any other value is ignored, so `check` never
 * passes labels under 16 px. Unset, the floor is `labelStep`'s.
 */
export const readLabelFloor = (raw: string | undefined) => {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 16 && n <= 24 ? n : 0;
};
const LABEL_FLOOR = readLabelFloor(
  typeof process !== 'undefined' ? process.env?.DRAFTABLY_LABEL_FLOOR : undefined,
);

/** The label sizes from `top` down to `least`, largest first: the scale's steps, and `least`. */
const labelsDown = (top: number, least: number, s: number) => {
  const out = STEPS.map(x => x * s).filter(x => x <= top + 1e-9 && x > least + 1e-9);
  return [least, ...out].reverse();
};

/** The widest a diagram's gaps grow on a slide with room to spare. */
const ROOMY = 1.4;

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
export const spacing = (s: number, tight: boolean) => ({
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
  /** The drawing it was cut from: a build step draws it again in an emphasis state. */
  drawn: Drawn;
  /** `map=on`: the whole model, drawn small at `drawn.map`. */
  locator?: ModelMap;
  /** Drawn at this share of its size, to stay inside a print panel (#1033); 1 when unset. */
  scale?: number;
}

/** A point of a placed diagram's drawing on the page. */
export const toPage = (p: PlacedDiagram, x: number, y: number) => {
  const k = p.scale ?? 1;
  return { x: p.x + (x - p.drawn.x) * k, y: p.y + (y - p.drawn.y) * k };
};

/**
 * Draw a print panel's diagram smaller when it runs past `room`, the panel's frame, so it never
 * draws over the next panel or off the page (#1033). Its badges and text lines move with it.
 * Returns the share it is drawn at.
 */
export function fitPlaced(l: SlideLayout, room: Rect): number {
  const p = l.blocks.find((b): b is PlacedDiagram => b.kind === 'diagram');
  if (!p?.drawn.svg) return 1;
  const d = p.drawn,
    k = Math.min(1, (room.x + room.w - p.x) / d.w, (room.y + room.h - p.y) / d.h);
  if (k >= 1 - 1e-6 || k <= 0) return 1;
  Object.assign(p, { scale: k, w: d.w * k, h: d.h * k, svg: nested(d.svg!, d, p.x, p.y, k) });
  l.marks = objectMarks(l);
  l.links = placeLinks(l.slide, l);
  return k;
}

export type Placed =
  PlacedText | PlacedDiagram | PlacedStat | PlacedQuote | PlacedTable | PlacedImage;

export interface SlideLayout {
  overflow?: Candidate['over'];
  id: string;
  page: Pick<Page, 'w' | 'h' | 'kind'>;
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
  /** The slide it draws: the source slide, or one part of a continued one. */
  slide: Slide;
  /** `why`, or `why~2` for the second part of a continued slide. */
  name: string;
  /** The steps a build or state lines make; none when the slide is one picture. */
  steps: Step[];
  /** Each reference's number and colors, by object id. */
  refs: Map<string, RefMark>;
  /** Where each referenced object's badge sits on the slide. */
  marks: Array<{ id: string; x: number; y: number }>;
  links: PlacedLink[];
  footer?: { text: string; x: number; y: number; size: number };
  /**
   * A bleed image's scrim: `color` at `alpha` from `top` to the page's foot, fading in over `fade`
   * above it. Title, subtitle and footer draw in `ink` on it.
   */
  scrim?: Scrim & { top: number; fade: number };
  /** A panel of a print page, laid out in its column (`flow.ts`). */
  flow?: true;
  /** A print page: its panels, each laid out at its place on the page. */
  panels?: PlacedPanel[];
  /** A print page's title band: the rule under it, at this y. */
  band?: { rule: number };
}

/** A panel on a print page: its layout, and the box it takes, from its heading to its last block. */
export interface PlacedPanel extends Rect {
  layout: SlideLayout;
  /** The first column it sits in, and how many it crosses. */
  column: number;
  span: number;
}

/** A scrim's color and opacity, and the ink that reads on it. */
export interface Scrim {
  color: string;
  alpha: number;
  ink: string;
}

const hexRgb = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));

/** `color` at `alpha` over `under`, as a renderer composites it in sRGB. */
export const composite = (color: string, alpha: number, under: string) =>
  '#' +
  hexRgb(color)
    .map((v, i) => Math.round(v * alpha + hexRgb(under)[i] * (1 - alpha)))
    .map(v => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

/**
 * The lightest the scrim can read: over a white part of the picture. The title is held to the
 * theme's contrast target against this, so it reads on any picture without decoding a pixel.
 */
export const scrimBackdrop = (sc: Scrim) => composite(sc.color, sc.alpha, '#FFFFFF');

/**
 * A scrim in the theme's darker ink with the title in its lighter one, at the least opacity at
 * which the title meets `CONTRAST.darkInk` over white, to at most 0.9.
 */
function scrimFor(look: ResolvedAppearance): Scrim {
  const [ink, color] =
    contrast(look.canvas, '#000000') >= contrast(look.text, '#000000')
      ? [look.canvas, look.text]
      : [look.text, look.canvas];
  let alpha = 0.35;
  while (alpha < 0.9 && contrast(ink, composite(color, alpha, '#FFFFFF')) < CONTRAST.darkInk)
    alpha = Math.round((alpha + 0.01) * 100) / 100;
  return { color, alpha, ink };
}

/** What to do about a block that runs out of its slot. */
function fixFor(b: Block | undefined) {
  if (b?.kind === 'diagram') return 'Remove boxes, or move text to another slide.';
  if (b?.kind === 'table') return 'Remove rows or columns, or split the table across slides.';
  if (b?.kind === 'stat') return 'Shorten the value or the label.';
  if (b?.kind === 'quote') return 'Cut the quote, or give it a slide of its own.';
  if (b?.kind === 'image') return 'Give the picture a slide of its own, or move text off it.';
  return 'Remove a bullet or split the slide.';
}

/** The least resolution a raster takes on a print page, in pixels per printed inch. */
export const PRINT_DPI = 150;

/**
 * `image-dpi`: a raster drawn at more than twice its pixel size on a screen page, which reads as
 * blurred; on a print page, one under 150 pixels per inch at the size it prints.
 */
function dpiNotes(slide: Slide, placed: Placed[], page: Page): Diagnostic[] {
  return placed.flatMap((p): Diagnostic[] => {
    if (p.kind !== 'image' || !p.img || p.img.type === 'svg') return [];
    if (page.print) {
      // A print page is in CSS pixels, 96 to the inch.
      const dpi = (p.img.w * 96) / p.pic.w;
      if (dpi >= PRINT_DPI - 1e-9) return [];
      const mm = (px: number) => Math.round(px / PX_PER_MM);
      return [
        {
          level: 'warning',
          code: 'image-dpi',
          message: `Panel ${slide.id}: ${p.id} (${p.img.w}×${p.img.h} px) prints at ${mm(p.pic.w)}×${mm(p.pic.h)} mm, which is ${Math.floor(dpi)} dpi, under the ${PRINT_DPI} dpi print needs. Use a file of at least ${Math.ceil((p.pic.w * PRINT_DPI) / 96)}×${Math.ceil((p.pic.h * PRINT_DPI) / 96)} px, or an SVG.`,
          line: slide.blocks.find(x => x.id === p.id)!.line,
          ids: [slide.id, p.id],
        },
      ];
    }
    const k = p.pic.w / p.img.w;
    if (k <= 2) return [];
    const b = slide.blocks.find(x => x.id === p.id)!;
    return [
      {
        level: 'warning',
        code: 'image-dpi',
        message: `Slide ${slide.id}: ${p.id} (${p.img.w}×${p.img.h} px) draws at ${k.toFixed(1)} times its size, so it reads blurred. Use a file of at least ${Math.ceil(p.pic.w / 2)}×${Math.ceil(p.pic.h / 2)} px.`,
        line: b.line,
        ids: [slide.id, p.id],
      },
    ];
  });
}

/** A reference's number and colors: its phrase, its badge's disc and the number on it. */
export interface RefMark {
  n: number;
  text: string;
  fill: string;
  on: string;
}

/** An `edge` from a text line, routed on the slide. */
export interface PlacedLink {
  id: string;
  /** Text block and line it leaves from, and the object it reaches. */
  block: string;
  item?: number;
  to: string;
  path: string;
  head: { x: number; y: number; angle: number };
  label?: { text: string; x: number; y: number; w: number };
  dashed: boolean;
}

/**
 * One build step or state. Hidden content keeps its space; `focus` names what the step is about,
 * and with `rest=dim` everything else fades, as `state` does in a diagram.
 */
export interface Step {
  label: string;
  /** Text items not yet shown, by block id; and whole blocks not yet shown. */
  hidden: Map<string, Set<number>>;
  hiddenBlocks: Set<string>;
  /** Diagram ids in focus; none means the diagram draws as it is. */
  focus: string[];
  /** Text items in focus by block id, when the step fades the text round them. */
  textFocus?: Map<string, Set<number>>;
  /** Stats, quotes, tables and images in focus, when the step fades the others. */
  blockFocus?: Set<string>;
  rest: 'dim' | 'plain';
}

/** A drawn diagram at one spacing and one root variant, with its drawing's size. */
export interface Drawn {
  /** The drawing's markup, once it is routed; until then its box is an estimate. */
  svg?: string;
  /** The compiled drawing as projected; `stepDoc` gives what each page draws of it. */
  doc?: Diagram;
  prefix?: string;
  view?: View;
  steps?: Step[];
  w: number;
  h: number;
  /** The frame's corner in the drawing's own coordinates. */
  x: number;
  y: number;
  scene: Scene;
  label: number;
  variant: string;
  /** The gap scale it was laid out with. */
  gaps: number;
  /** `map=on`: where the locator sits, in the drawing's coordinates, inside `x, y, w, h`. */
  map?: Rect;
}

/**
 * The fit search's work on one slide's diagram. A compile is cheap; routing a drawing (what
 * `frameOf` does) is not: about 190 ms for 12 boxes and 30 lines. So the search sizes drawings
 * from their boxes and routes only the ones a fit depends on, and both are bounded by count.
 */
interface Search {
  block: DiagramBlock;
  drawings: Map<string, Promise<Drawn[]>>;
  /** `map=on`: the whole model's drawing, height over width, once it is compiled. */
  map?: number;
  /** `map=on`: the page's least label step, which sets the locator's one size on the page. */
  unit?: number;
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
async function drawDiagram(block: DiagramBlock, label: number, tight: boolean): Promise<Drawn[]> {
  const search = searchOf(block),
    key = `${label}:${tight}`;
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
        if (block.whole && search.map === undefined)
          search.map = (await modelMap(block.whole)).aspect;
        if (block.fix?.variant) search.variant ??= block.fix.variant;
        const scales = block.fix?.gaps ? [block.fix.gaps] : tight ? [0.75] : [1, ROOMY];
        for (const gaps of scales)
          for (const v of rootVariants(m)) {
            if (search.variant && v.label !== search.variant) continue;
            if (search.compiles >= MAX_COMPILES && out.length) break;
            search.compiles++;
            const scene = await compileParsed(atSlideType(m, k, gaps, widths, v.layout)),
              d: Drawn = { ...boxOf(scene), scene, label, variant: v.label, gaps };
            // The first drawing is routed, to learn what a frame adds round the boxes.
            if (!search.margin) routeDrawing(d, search);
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
  return withMap(
    {
      ...d,
      x: box.x - m.l * l,
      y: box.y - m.t * l,
      w: box.w + (m.l + m.r) * l,
      h: box.h + (m.t + m.b) * l,
    },
    search,
  );
}

/** Route `d` and take its real frame. The first routed drawing sets the search's margin. */
function routeDrawing(d: Drawn, search: Search) {
  if (d.svg) return d;
  search.routed++;
  const f = frameOf(d.scene, search.block),
    box = boxOf(d.scene),
    l = d.label;
  search.margin ??= {
    l: (box.x - f.x) / l,
    t: (box.y - f.y) / l,
    r: (f.x + f.w - box.x - box.w) / l,
    b: (f.y + f.h - box.y - box.h) / l,
  };
  return withMap(Object.assign(d, f, { map: undefined }), search);
}

/**
 * `map=on`: the locator goes in a corner of the drawing that no box comes near, or, when every
 * corner is taken, just outside it: below a wide drawing, right of a tall one. Mutates `d`.
 */
function withMap(d: Drawn, search: Search): Drawn {
  if (search.map === undefined) return d;
  const { w, h } = mapBox(search.map, search.unit ?? d.label),
    pad = d.label * 0.8,
    clear = (r: Rect) =>
      d.scene.objects.every(
        o =>
          o.x > r.x + r.w + pad ||
          o.x + o.w < r.x - pad ||
          o.y > r.y + r.h + pad ||
          o.y + o.h < r.y - pad,
      );
  const right = d.x + d.w - w,
    bottom = d.y + d.h - h;
  for (const [x, y] of [
    [right, bottom],
    [right, d.y],
    [d.x, bottom],
    [d.x, d.y],
  ]) {
    const r = { x, y, w, h };
    if (w < d.w && h < d.h && clear(r)) return Object.assign(d, { map: r });
  }
  if (d.w >= d.h * 1.6) {
    const width = Math.max(d.w, w);
    return Object.assign(d, {
      map: { x: d.x + width - w, y: d.y + d.h + pad, w, h },
      w: width,
      h: d.h + pad + h,
    });
  }
  const height = Math.max(d.h, h);
  return Object.assign(d, {
    map: { x: d.x + d.w + pad, y: d.y + height - h, w, h },
    w: d.w + pad + w,
    h: height,
  });
}

/**
 * The fit search by block. A drawing depends on its block alone, so the parts of a continued
 * slide and every body size tried share its drawings, and its count of work.
 */
const searches = new WeakMap<DiagramBlock, Search>();

const searchOf = (block: DiagramBlock) => {
  if (!searches.has(block))
    searches.set(block, { block, drawings: new Map(), compiles: 0, routed: 0 });
  return searches.get(block)!;
};

/**
 * The renderer paints a canvas rect FRAME_PAD past the drawing. The slide paints the page, and
 * that rect would cover the text next to a cropped drawing (break-it C3), so it goes.
 */
const dropCanvas = (svg: string) =>
  svg.replace(
    /(<\/defs>\s*)<rect x="[-\d.]+" y="[-\d.]+" width="[\d.]+" height="[\d.]+" fill="[^"]+"\/>/,
    '$1',
  );

/** The drawing of a compiled diagram as markup, cropped to its content (no frame padding). */
function frameOf(scene: Scene, block: DiagramBlock) {
  const doc = projectScene(scene),
    steps = block.steps ?? [],
    page = stepDoc(doc, block.view, steps),
    prefix = `slide-${block.id.replace(/[^A-Za-z0-9_-]/g, '-')}`,
    draw = () => renderSvg(page, { idPrefix: prefix }),
    svg = dropCanvas(block.scope ? block.scope.run(draw) : draw()),
    box = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)!.slice(1).map(Number),
    keyed = !!page.appearance.legend?.length || !!page.appearance.footnotes?.length,
    bottom = keyed ? 0 : FRAME_PAD;
  return {
    svg,
    doc,
    view: block.view,
    steps,
    prefix,
    scene,
    x: box[0] + FRAME_PAD,
    y: box[1] + FRAME_PAD,
    w: box[2] - 2 * FRAME_PAD,
    h: box[3] - FRAME_PAD - bottom,
  };
}

/**
 * A view's stubs: the lines to them fade, so the reader sees where a line goes without taking the
 * stub for part of the view. The stub boxes themselves are dashed and neutral (`stubOf`).
 */
function paintView(doc: Diagram, view?: View): Diagram {
  if (!view?.stubs.length) return doc;
  const stubs = new Set(view.stubs),
    styles = { ...doc.styles };
  // Dashed and with faded ink, as a vacant role draws, but with no "Open role" line.
  for (const id of stubs) styles[id] = { ...styleOf(doc, id), role: 'vacant' };
  return {
    ...doc,
    styles,
    graph: {
      ...doc.graph,
      edges: doc.graph.edges.map(e =>
        stubs.has(e.from) || stubs.has(e.to) ? { ...e, stub: stubs.has(e.to) ? e.to : e.from } : e,
      ),
    },
  };
}

/** A build step's emphasis: its focus, drawn as a `state` draws it. */
const stepState = (doc: Diagram, step: Step) =>
  withState(
    {
      ...doc,
      appearance: {
        ...doc.appearance,
        states: [{ id: '__step', label: step.label, ids: step.focus, rest: step.rest }],
      },
    },
    '__step',
  );

/** Whether a step draws its own emphasis, in place of the view's. */
const ownFocus = (step?: Step): step is Step => !!step && (!!step.focus.length || !!step.textFocus);

/**
 * A slide diagram's document as one page draws it: lines to stubs faded, the key cut to the
 * colors its lines wear, then the view's emphasis, or a build step's in its place. The export,
 * each build step and the viewer all draw this.
 */
export function stepDoc(doc: Diagram, view: View | undefined, steps: Step[], step?: Step) {
  const painted = keyed(paintView(doc, view), view, steps);
  return ownFocus(step) ? stepState(painted, step) : emphasized(painted, view);
}

/**
 * The key a slide draws. A colored `legend line` row stays when a line draws in its ink, and a
 * swatch only a line can wear (`view.lineKeys`) when a line wears its color: on the page or on
 * any build step, as `linePaints` paints them. One key for every step, so nothing moves.
 */
function keyed(doc: Diagram, view: View | undefined, steps: Step[]): Diagram {
  const legend = doc.appearance.legend,
    swatches = view?.lineKeys ?? [];
  if (!legend?.some(e => (e.line && e.color) || (e.family && swatches.includes(e.family))))
    return doc;
  const look = resolveAppearance(doc.appearance),
    pages = [emphasized(doc, view), ...steps.filter(ownFocus).map(s => stepState(doc, s))],
    paints = pages.flatMap(p => [...linePaints(p, look).values()]).filter(p => p.by === 'color'),
    inks = new Set(paints.map(p => p.ink)),
    families = new Set(paints.map(p => p.family)),
    keep = legend.filter(e =>
      e.line
        ? !e.color || inks.has(rowInk(look, e))
        : !e.family || !swatches.includes(e.family) || families.has(e.family),
    );
  return keep.length === legend.length
    ? doc
    : { ...doc, appearance: { ...doc.appearance, legend: keep } };
}

/** `focus=` and `state=`: the view's own emphasis, drawn as a `state` draws it. Moves nothing. */
function emphasized(doc: Diagram, view?: View): Diagram {
  if (!view?.emphasis.length && !view?.state) return doc;
  const named = view.state ? doc.appearance.states?.find(x => x.id === view.state) : undefined,
    state = {
      id: '__view',
      label: '',
      ids: [...(named?.ids ?? []), ...view.emphasis],
      rest: view.emphasis.length ? ('dim' as const) : (named?.rest ?? ('dim' as const)),
    };
  return withState({ ...doc, appearance: { ...doc.appearance, states: [state] } }, '__view');
}

/** Most model objects the `map=on` locator draws; a larger model draws no locator. */
const MAP_LIMIT = 400;

/** The whole model drawn once at normal type: what the `map=on` locator shrinks. */
export interface ModelMap {
  /** Height over width of the drawing; undefined when the model is past `MAP_LIMIT`. */
  aspect?: number;
  box: Rect;
  objects: Array<{ id: string; type: 'node' | 'group'; parent: string; rect: Rect }>;
}

const maps = new WeakMap<Model, Promise<ModelMap>>();

function modelMap(whole: Model): Promise<ModelMap> {
  if (!maps.has(whole))
    maps.set(
      whole,
      (async () => {
        if (whole.objects.length > MAP_LIMIT)
          return { box: { x: 0, y: 0, w: 1, h: 1 }, objects: [] };
        const scene = await compileParsed(whole),
          box = boxOf(scene);
        return {
          aspect: box.w ? Math.min(3, Math.max(0.3, box.h / box.w)) : 1,
          box,
          objects: scene.objects.map(o => ({
            id: o.id,
            type: o.type,
            parent: o.parent,
            rect: { x: o.x, y: o.y, w: o.w, h: o.h },
          })),
        };
      })(),
    );
  return maps.get(whole)!;
}

/** The locator's size at a label size: about nine labels wide, at most five and a half tall. */
function mapBox(aspect: number, label: number) {
  let w = label * 9,
    h = w * aspect;
  if (h > label * 5.5) [h, w] = [label * 5.5, (label * 5.5) / aspect];
  return { w: Math.max(w, label * 3), h };
}

/** A text block measured at `width`. */
function measureText(
  b: TextBlock,
  width: number,
  t: ReturnType<typeof typeScale>,
  tight: boolean,
  asCard: boolean,
  look: ResolvedAppearance,
  badges?: ReadonlyMap<string, number>,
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
          nested: t.nested,
        })
      : undefined,
    body = layoutProse(b.items, inner, {
      size: t.body,
      heading: t.heading,
      tight,
      headingFace: face,
      floor: t.floor,
      nested: t.nested,
      ...(badges?.size ? { badges, badgeSize: t.badge } : {}),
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
  over: Array<{ id: string; px: number; available: number; side: 'tall' | 'wide'; stack?: true }>;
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
    figures = blocks.filter(isFigure);
  // Rule 3: one diagram, image or table with text makes two columns; the tool tries each side
  // and above.
  // A picture with text always sits beside it.
  if (figures.length === 1 && texts.length && texts.length + 1 === blocks.length)
    return figures[0].kind === 'image'
      ? ['text-left', 'text-right']
      : ['text-left', 'text-right', 'text-above'];
  // Rule 2: a run of two to four text blocks with headings makes a row.
  if (
    texts.length === blocks.length &&
    texts.length >= 2 &&
    texts.length <= 4 &&
    texts.every(b => b.heading !== undefined)
  )
    return ['row'];
  // Rule 4: other blocks stack; a run of two to four stats is one row of the stack (rule 2).
  return ['column'];
}

/** The title and subtitle at body step `b`, and the height they take. */
function headerOf(deck: Deck, slide: Slide, b: number, tight: boolean) {
  const page = deck.page,
    look = resolveAppearance(deck.appearance),
    s = pageScale(page),
    t = typeScale(page, b),
    sp = spacing(s, tight),
    width = frameOn(page, sp).w,
    face = look.title.face as FaceId,
    cover = isCover(page, slide),
    title = slide.title
      ? layoutProse(
          [{ kind: 'heading', level: 0, spans: [{ text: slide.title }], line: 0 }],
          width * (cover ? 0.82 : 1),
          { size: t.body, heading: cover ? t.cover : t.title, tight: true, headingFace: face },
        )
      : undefined,
    sub = slide.subtitle
      ? layoutProse(
          [{ kind: 'para', level: 0, spans: [{ text: slide.subtitle }], line: 0 }],
          width * (cover ? 0.82 : 1),
          { size: cover ? t.coverSub : t.subtitle, heading: t.heading, tight: true },
        )
      : undefined,
    titleH = title ? title.h - t.body * 0.15 : 0,
    subGap = title && sub ? (cover ? 28 : 18) * s : 0;
  return { t, sp, title, sub, titleH, subGap, h: titleH + subGap + (sub?.h ?? 0) };
}

/** A slide with a title and no blocks is a title slide; a panel of a print page never is. */
const isCover = (page: Pick<Page, 'frame'>, slide: Pick<Slide, 'blocks'>) =>
  !slide.blocks.length && !page.frame;

/** Where a slide's title and blocks go: inside the margins, or a panel's own frame. */
const frameOn = (page: Pick<Page, 'w' | 'h' | 'frame'>, sp: ReturnType<typeof spacing>) =>
  page.frame ?? {
    x: sp.margin,
    y: sp.top,
    w: page.w - 2 * sp.margin,
    h: page.h - sp.top - sp.margin * 0.85,
  };

const regionOf = (page: Pick<Page, 'w' | 'h' | 'frame'>, h: ReturnType<typeof headerOf>) => {
  const f = frameOn(page, h.sp),
    // A panel's heading sits closer to its blocks than panels sit to each other.
    top = f.y + (h.h ? h.h + (page.frame ? h.t.body * 0.75 : h.sp.belowHeader) : 0);
  return { x: f.x, y: top, w: f.w, h: f.y + f.h - top };
};

/** A slide placed at one body step, spacing and label size. */
interface Fit {
  c: Candidate;
  b: number;
  tight: boolean;
  label: number;
}

/**
 * Fit ladder steps 1 and 2 at body step `b`: each arrangement and diagram label size, then the
 * same with tighter spacing. A fit with a cramped text column waits for a smaller label with a
 * comfortable one. `worst` is the candidate that misses by least, for `overflow`.
 */
async function fitAt(deck: Deck, slide: Slide, b: number): Promise<{ fit?: Fit; worst: Fit }> {
  const s = pageScale(deck.page),
    diagram = slide.blocks.find((x): x is DiagramBlock => x.kind === 'diagram'),
    search = diagram ? searchOf(diagram) : undefined;
  let worst: Fit | undefined;
  if (search) search.unit = typeScale(deck.page, b).label;
  for (const tight of [false, true]) {
    const h = headerOf(deck, slide, b, tight);
    // The diagram takes the largest label step that fits, from LABEL_TOP and one step under the
    // body down to the least step its annotations allow. A diagram alone on its slide grows to
    // ALONE_TOP: its size at the least step, scaled to the slot, says where to start, since a
    // drawing grows close to linearly with its type. `like=` holds the label to the one the
    // matched slide drew at.
    const labels = diagram?.fix
      ? [diagram.fix.label]
      : diagram && deck.page.frame
        ? // A panel's diagram is as large as its width allows, to the body size alone, under it
          // beside other blocks.
          slotsOf(slide).length === 1
          ? labelsDown(h.t.body, h.t.label, s)
          : labelsDown(Math.min(LABEL_TOP * s, h.t.body - 1e-6), h.t.label, s).filter(
              x => x < h.t.body - 1e-9,
            )
        : diagram && slotsOf(slide).length === 1
          ? await aloneLabels(diagram, h.t.label, regionOf(deck.page, h), tight, s)
          : diagram
            ? labelsDown(Math.min(LABEL_TOP * s, h.t.body - 1e-6), h.t.label, s).filter(
                x => x < h.t.body - 1e-9,
              )
            : [];
    let cramped: Fit | undefined;
    const floor = labels.at(-1);
    for (const label of labels.length ? labels : [h.t.label]) {
      // A larger label that breaks a word its least step keeps whole is no fit: the wrap widths
      // of line labels and phases do not grow with the type.
      if (
        diagram &&
        !diagram.fix &&
        floor !== undefined &&
        label > floor + 1e-9 &&
        (await brokenAt(diagram, label, tight)) > (await brokenAt(diagram, floor, tight))
      )
        continue;
      let cands = await rungAt(deck, slide, b, tight, label);
      // Each rung tries every reading direction and fold until half the compiles are spent;
      // then the best so far is kept, and the rest of the ladder only steps type.
      if (search && !search.variant && search.compiles >= MAX_COMPILES / 2) {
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
            search!.routed >= MAX_ROUTED ||
            total(near) > 0.15 * Math.max(d.w, d.h)
          )
            break;
          routeDrawing(d, search!);
          cands = await rungAt(deck, slide, b, tight, label);
          continue;
        }
        const top = best(roomy);
        if (!top.drawn || top.drawn.svg || search!.routed >= MAX_ROUTED)
          return { fit: { c: top, b, tight, label }, worst: worst! };
        routeDrawing(top.drawn, search!);
        cands = await rungAt(deck, slide, b, tight, label);
      }
      worst = { c: least(cands), b, tight, label };
      if (search && search.compiles >= MAX_COMPILES) return { fit: cramped, worst };
    }
    if (cramped) return { fit: cramped, worst: worst! };
  }
  return { worst: worst! };
}

/** Mid-word breaks in the diagram's line and phase labels at `label` type. */
async function brokenAt(block: DiagramBlock, label: number, tight: boolean) {
  const [d] = await drawDiagram(block, label, tight);
  return d ? brokenWords(d.scene) : 0;
}

/**
 * Mid-word breaks in a drawing's line and phase labels: a word wider than the width its label
 * wraps to breaks about once per wrap width it runs past.
 */
function brokenWords(scene: Scene) {
  const look = scene.look;
  let n = 0;
  const count = (text: string, width: number, type: TypeProfile) => {
    for (const word of text.split(/\s+/))
      if (word) n += Math.max(0, Math.ceil(measureWidth(word, type) / width - 1e-6) - 1);
  };
  for (const e of scene.edges) {
    const message = e.row !== undefined;
    if (e.label) count(e.label, message ? MESSAGE_WRAP : LABEL_WRAP, edgeLabelType(look, message));
  }
  for (const ph of scene.model.phases) count(ph.label, PHASE_WRAP, look.annotation);
  return n;
}

/**
 * The label steps to try, largest first, for a diagram alone on its slide: from one step past
 * the size its drawing at the least step scales to in the slot, down to the least step.
 */
async function aloneLabels(block: DiagramBlock, least: number, r: Rect, tight: boolean, s: number) {
  const drawn = await drawDiagram(block, least, tight),
    grow = Math.max(...drawn.map(d => Math.min(r.w / d.w, r.h / d.h))),
    steps = labelsDown(ALONE_TOP * s, least, s).reverse(),
    above = steps.find(x => x > least * grow + 1e-9);
  return steps.filter(x => above === undefined || x <= above + 1e-9).reverse();
}

const total = (c: Candidate) => c.over.reduce((sum, o) => sum + o.px, 0),
  best = (cs: Candidate[]) => cs.reduce((a, c) => (c.white < a.white - 1e-6 ? c : a)),
  least = (cs: Candidate[]) => cs.reduce((a, c) => (total(c) < total(a) ? c : a));

/** Every arrangement of `slide` at one rung of the ladder. */
async function rungAt(deck: Deck, slide: Slide, b: number, tight: boolean, label: number) {
  const look = resolveAppearance(deck.appearance),
    s = pageScale(deck.page),
    modes: Arrangement[] = slide.arrange ? [slide.arrange.mode] : arrangementsFor(slotsOf(slide)),
    h = headerOf(deck, slide, b, tight),
    region = regionOf(deck.page, h),
    t = { ...h.t, label },
    cands: Candidate[] = [];
  for (const mode of modes)
    cands.push(
      ...(await arrange(
        mode,
        slide,
        region,
        t,
        tight,
        look,
        s,
        kindOf(deck.page) === 'card',
        !!deck.page.frame,
      )),
    );
  return cands;
}

/**
 * The fit with its drawing routed: the slide laid out again at the same rung with the real
 * frame, and the diagram's markup placed.
 */
async function routed(deck: Deck, slide: Slide, pick: Fit): Promise<Fit> {
  const d = pick.c.drawn;
  if (!d) return pick;
  let c = pick.c;
  if (!d.svg) {
    const block = slide.blocks.find((x): x is DiagramBlock => x.kind === 'diagram')!;
    routeDrawing(d, searchOf(block));
    c = (await rungAt(deck, slide, pick.b, pick.tight, pick.label)).find(
      x => x.drawn === d && x.arrangement === pick.c.arrangement,
    )!;
  }
  return {
    ...pick,
    c: {
      ...c,
      blocks: c.blocks.map(p =>
        p.kind === 'diagram' ? { ...p, svg: nested(d.svg!, d, p.x, p.y) } : p,
      ),
    },
  };
}

/** The largest body step at which `slide` fits by the ladder, or -1 when none does. */
async function largestBody(deck: Deck, slide: Slide) {
  if (!slotsOf(slide).length) return BODY;
  for (let b = BODY; b >= floorStep(deck.page); b--)
    if ((await fitAt(deck, slide, b)).fit) return b;
  return -1;
}

/**
 * Lay out one slide: the fit ladder of the design. 1. Try the arrangements. 2. Tighten spacing a
 * step. 3. Take the body type down a step, to the floor. With `body` (a step of `STEPS`), only
 * that body size is tried: the size `layoutDeck` chose for the deck. A slide that does not fit
 * reports `overflow` for each block that runs out of its slot.
 */
export async function layoutSlide(
  deck: Deck,
  slide: Slide,
  body?: number,
  name = slide.id,
): Promise<SlideLayout> {
  const page = deck.page,
    look = resolveAppearance(deck.appearance),
    diagnostics: Diagnostic[] = [];
  let pick: Fit | undefined;
  if (body === undefined) {
    const b = await largestBody(deck, slide);
    pick = (await fitAt(deck, slide, Math.max(floorStep(page), b))).fit;
    pick ??= (await fitAt(deck, slide, floorStep(page))).worst;
  } else {
    const r = await fitAt(deck, slide, body);
    pick = r.fit ?? r.worst;
  }
  pick = await routed(deck, slide, pick);
  const diagram = slide.blocks.find((x): x is DiagramBlock => x.kind === 'diagram'),
    work = diagram ? searchOf(diagram) : { compiles: 0, routed: 0 };
  for (const p of pick.c.blocks)
    if (p.kind === 'diagram' && p.drawn.map && diagram?.whole)
      p.locator = await modelMap(diagram.whole);
  const h = headerOf(deck, slide, pick.b, pick.tight),
    f = frameOn(page, h.sp),
    cover = isCover(page, slide),
    bleed = bleedOf(slide),
    bleedOnly = !!bleed && !slotsOf(slide).length,
    // A title slide stands a little above the middle; a title over a picture sits at its foot;
    // any other heading sits at the top.
    headY = cover
      ? f.y + Math.max(0, (f.h - h.h) * 0.42)
      : bleedOnly
        ? f.y + Math.max(0, f.h - h.h)
        : f.y;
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
  let crowded = false;
  for (const o of pick.c.over)
    if (diagram?.view && o.id === diagram.id) {
      // A view that does not fit says which part to show instead.
      if (!crowded && pick.c.drawn)
        diagnostics.push(
          await crowdedNote(deck, pick.b, slide, name, diagram, pick.c.drawn, regionOf(page, h)),
        );
      crowded = true;
    } else
      diagnostics.push({
        // A card or poster cannot continue: what does not fit at its floor is an error.
        level: KINDS[kindOf(page)].continues ? 'warning' : 'error',
        code: 'overflow',
        message: `Slide ${name}: ${o.id} is ${Math.ceil(o.px)} px too ${o.side} at ${pick.b > floorStep(page) ? `body ${Math.round(h.t.body)} px` : 'the floor size'}. ${fixFor(slide.blocks.find(b => b.id === o.id))}`,
        line: slide.blocks.find(b => b.id === o.id)?.line ?? slide.line,
        ids: [slide.id, o.id],
      });
  if (!cover && !bleedOnly && slotsOf(slide).length)
    diagnostics.push({
      level: 'info',
      code: 'arrangement',
      message: arrangementNote(slide, name, pick.c, h.t.body),
      line: slide.arrange?.line ?? slide.line,
      ids: [slide.id],
    });
  for (const p of pick.c.blocks)
    if (p.kind === 'diagram')
      // Line 0 is a line the slide wrote (a `like=` stay), not one the author can change.
      diagnostics.push(
        ...p.scene.diagnostics.filter(
          d => (d.level !== 'info' || d.code !== 'fit') && d.line !== 0,
        ),
      );
  const layout: SlideLayout = {
    id: slide.id,
    name,
    slide,
    page: { w: page.w, h: page.h, ...(page.kind ? { kind: page.kind } : {}) },
    look,
    type: { ...h.t, label: pick.label },
    frame: f,
    region: regionOf(page, h),
    ...(h.title ? { title: { layout: h.title, x: f.x, y: headY } } : {}),
    ...(h.sub ? { subtitle: { layout: h.sub, x: f.x, y: headY + h.titleH + h.subGap } } : {}),
    blocks: bleed ? [bleedImage(bleed, page, h.t), ...pick.c.blocks] : pick.c.blocks,
    ...(pick.c.over.length ? { overflow: pick.c.over } : {}),
    arrangement: pick.c.arrangement,
    tight: pick.tight,
    work: { compiles: work.compiles, routed: work.routed },
    diagnostics,
    steps: [],
    refs: new Map(),
    marks: [],
    links: [],
    ...(page.frame ? { flow: true as const } : {}),
  };
  if (bleed) {
    const sc = scrimFor(look),
      top = bleedOnly ? headY - 44 * pageScale(page) : 0;
    layout.scrim = { ...sc, top, fade: bleedOnly ? Math.min(top, page.h * 0.3) : 0 };
    if (contrast(sc.ink, scrimBackdrop(sc)) < CONTRAST.darkInk)
      diagnostics.push({
        level: 'warning',
        code: 'image-contrast',
        message: `Slide ${slide.id}: the title over ${bleed.id} reaches ${contrast(sc.ink, scrimBackdrop(sc)).toFixed(1)}:1 against the scrim at its lightest, under the theme's ${CONTRAST.darkInk}:1. Use a theme with a darker text ink, or drop fit=bleed.`,
        line: bleed.line,
        ids: [slide.id, bleed.id],
      });
  }
  diagnostics.push(...dpiNotes(slide, layout.blocks, page));
  layout.refs = refMarks(slide, look);
  layout.marks = objectMarks(layout);
  layout.links = placeLinks(slide, layout);
  layout.steps = stepsOf(slide);
  return layout;
}

/**
 * `crowded-view`: a view that does not fit at the floor. It names the boxes, the size they need at
 * slide type and the room there is, and a fix: collapse the largest group, or split the groups
 * between two slides.
 */
/**
 * Whether a `show` fits a slide of its own at body step `b`: the check `crowded-view` makes, run
 * on a fix before `check` prints it (#1025). Kept per slide and show, so a fit search runs once.
 */
const partFits = new WeakMap<Slide, Map<string, Promise<boolean>>>();

function fitsAlone(deck: Deck, b: number, slide: Slide, block: DiagramBlock, show: Show) {
  if (!partFits.has(slide)) partFits.set(slide, new Map());
  const memo = partFits.get(slide)!,
    key = `${b}|${show.ids.join(' ')}|${show.collapse.join(',')}|${show.context}`;
  if (!memo.has(key))
    memo.set(
      key,
      (async () => {
        // A fix whose show line is an error when pasted (a collapse= its part does not show) fits
        // nowhere.
        let made: ReturnType<typeof viewOf>;
        try {
          made = viewOf(show, deck.model!, slide.id, []);
        } catch {
          return false;
        }
        if (made.view.boxes > MAX_VIEW) return false;
        const part: DiagramBlock = {
          kind: 'diagram',
          id: block.id,
          model: parseModel({ lines: [...slide.parts.shared, ...made.lines] }),
          line: block.line,
          view: made.view,
        };
        const alone: Slide = {
          ...slide,
          view: made.view,
          blocks: [part],
          states: [],
          build: undefined,
          links: [],
        };
        const r = await fitAt(deck, alone, b);
        return !!r.fit;
      })(),
    );
  return memo.get(key)!;
}

/**
 * `crowded-view`: a view that does not fit at the floor. It names the boxes, the size they need,
 * and a fix: collapse the largest group, show the groups on two slides, or show the boxes in
 * runs. Each fix it prints fits at `b` on a slide of its own, so pasting it ends the warning; when
 * none does, it says so (#1025).
 */
async function crowdedNote(
  deck: Deck,
  b: number,
  slide: Slide,
  name: string,
  block: DiagramBlock,
  d: { w: number; h: number; label: number; scene: Scene },
  region: Rect,
): Promise<Diagnostic> {
  const m = block.model,
    view = slide.view!,
    boxes = d.scene.objects.filter(o => o.type === 'node').length,
    nodes = (id: string) => membersOf(m, id).filter(o => o.type === 'node').length,
    groups = m.objects
      .filter(o => o.type === 'group' && nodes(o.id) > 1)
      .sort((a, b) => nodes(b.id) - nodes(a.id)),
    top = groups.filter(o => o.parent === 'root'),
    halves: string[][] = [[], []],
    sizes = [0, 0];
  for (const g of top) {
    const k = sizes[0] <= sizes[1] ? 0 : 1;
    halves[k].push(g.id);
    sizes[k] += nodes(g.id);
  }
  const shown = (ids: string[], collapse: string[] = view.collapse): Show => ({
      ids,
      collapse,
      focus: [],
      context: view.context,
      map: false,
      line: view.line,
    }),
    fits = async (...shows: Show[]) => {
      for (const sh of shows) if (!(await fitsAlone(deck, b, slide, block, sh))) return false;
      return true;
    };
  // One group shown: collapse the groups inside it, and give each its own slide.
  const inner = top.length === 1 ? groups.filter(o => o.parent === top[0].id) : [];
  const fixes: string[] = [];
  if (top.length >= 2) {
    if (await fits(shown(view.ids, [...view.collapse, groups[0].id])))
      fixes.push(`collapse=${groups[0].id} (${nodes(groups[0].id)} boxes as one)`);
    if (await fits(shown(halves[0]), shown(halves[1])))
      fixes.push(`show ${halves[0].join(' ')} and ${halves[1].join(' ')} on two slides`);
  } else if (inner.length) {
    const folded = inner.map(g => g.id);
    if (
      await fits(shown(view.ids, [...view.collapse, ...folded]), ...folded.map(id => shown([id])))
    )
      fixes.push(
        `collapse=${folded.join(',')}, then show ${inner.length > 1 ? `each of ${folded.join(', ')}` : folded[0]} on its own slide`,
      );
  }
  if (!fixes.length)
    fixes.push(
      await splitNote(slide, d, region, ids =>
        fits(...ids.map(x => ({ ...shown(x.ids, x.collapse), context: x.context }))),
      ),
    );
  return {
    level: 'warning',
    code: 'crowded-view',
    message: `Slide ${name}: show draws ${boxes} boxes; at slide type (${Math.round(d.label)} px labels) they need ${Math.ceil(d.w)}×${Math.ceil(d.h)}, and the space under the title is ${Math.floor(region.w)}×${Math.floor(region.h)}. Show a part: ${fixes.join(', or ')}.`,
    line: slide.view?.line ?? block.line,
    ids: [slide.id, block.id],
  };
}

/**
 * A view with no group to collapse, cut in rank order: its shown boxes sorted by their step along
 * the edges (sources first), in runs, each run starting with the box the one before it ended on,
 * so the reader keeps their place. A drawing grows about in proportion to its boxes, so the first
 * count tried comes from the size: the larger of how far it overflows on its worse side and how
 * far its area does, with room to spare. Each count is checked with `fits`, the fit search on
 * each run as a slide of its own, and the fewest runs that all fit are printed (#1025).
 */
const SPLIT_ROOM = 1.5;

async function splitNote(
  slide: Slide,
  d: { w: number; h: number; label: number; scene: Scene },
  region: Rect,
  fits: (parts: Array<{ ids: string[]; collapse: string[]; context: number }>) => Promise<boolean>,
) {
  const view = slide.view!,
    boxes = d.scene.objects.filter(
      o => o.type === 'node' && view.covers.has(o.id) && !view.stubs.includes(o.id),
    );
  // Stubs crowd a part as much as its own boxes: drop them first.
  const stubs = view.stubs.length ? `drop context= (${view.stubs.length} stubs), or ` : '';
  if (boxes.length < 3) return `${stubs}show each id on its own slide`;
  // Each box's step: the longest run of edges into it from a box with none.
  const ids = new Set(boxes.map(o => o.id)),
    edges = d.scene.edges.filter(
      e => ids.has(e.source) && ids.has(e.target) && e.source !== e.target,
    ),
    rank = new Map(boxes.map(o => [o.id, 0]));
  for (let pass = 0; pass < boxes.length; pass++) {
    let changed = false;
    for (const e of edges)
      if (rank.get(e.target)! < rank.get(e.source)! + 1 && rank.get(e.source)! < boxes.length) {
        rank.set(e.target, rank.get(e.source)! + 1);
        changed = true;
      }
    if (!changed) break;
  }
  const order = [...boxes].sort(
      (a, b) => rank.get(a.id)! - rank.get(b.id)! || a.y - b.y || a.x - b.x,
    ),
    room = { w: region.w - 2 * d.label, h: region.h - 2 * d.label },
    over = Math.max(d.w / room.w, d.h / room.h, (d.w * d.h) / (room.w * room.h)),
    most = Math.floor(order.length / 2),
    first = Math.max(2, Math.min(Math.ceil(over * SPLIT_ROOM), most));
  // Runs share their end boxes, so a chain keeps every edge. Any other edge joins two runs, and
  // `context=1` draws it on each as a stub to the box the other run shows.
  const at = new Map(order.map((o, i) => [o.id, i])),
    chain = edges.every(e => Math.abs(at.get(e.source)! - at.get(e.target)!) === 1);
  const runs = (k: number) => {
    const size = Math.ceil((order.length + k - 1) / k),
      parts: Scene['objects'][] = [];
    for (let i = 0; i < order.length - 1; i += size - 1)
      parts.push(order.slice(i, Math.min(order.length, i + size)));
    return parts.map(part => {
      const shown = part.map(o => o.id);
      return {
        ids: shown,
        collapse: shown.filter(id => view.collapsed.has(id)),
        context: chain ? 0 : 1,
      };
    });
  };
  const line = (p: { ids: string[]; collapse: string[]; context: number }) =>
    `\`show ${p.ids.join(' ')}${p.collapse.length ? ` collapse=${p.collapse.join(',')}` : ''}${chain ? '' : ' context=1'}\``;
  let last = 0;
  for (let k = first; k <= most; k++) {
    const parts = runs(k);
    if (parts.length === last) continue;
    last = parts.length;
    if (await fits(parts))
      return `${stubs}show it on ${parts.length} slides: ${parts.map(line).join(' then ')}`;
  }
  return last
    ? `${stubs}show fewer boxes on each slide: no cut into ${last} runs or fewer fits at this size`
    : `${stubs}show fewer boxes on this slide`;
}

/** `crowded-view` for a view past `MAX_VIEW` boxes, which is never laid out: its size is estimated. */
function crowdedEstimate(deck: Deck, slide: Slide): Diagnostic {
  const view = slide.view!,
    label = labelStep(deck.page),
    m = deck.model!.model,
    drawn = new Set([...view.shown, ...view.stubs]),
    widths = m.objects
      .filter(o => drawn.has(o.id) && (o.type === 'node' || view.collapsed.has(o.id)))
      .map(o => measureWidth(o.label, { face: 'sans-400', size: label }) + label * 2),
    across = Math.ceil(Math.sqrt(view.boxes * 1.8)),
    w = Math.round(
      (widths.reduce((a, b) => a + b, 0) / Math.max(1, widths.length) + label * 3) * across,
    ),
    h = Math.round(Math.ceil(view.boxes / across) * label * 5),
    top = m.objects.filter(o => o.type === 'group' && o.parent === 'root' && drawn.has(o.id));
  return {
    level: 'warning',
    code: 'crowded-view',
    message: `Slide ${slide.id}: show draws ${view.boxes} boxes, past the ${MAX_VIEW} a slide can lay out; at slide type they need about ${w}×${h}. Show a part: ${
      top.length >= 2
        ? `collapse=${top.map(o => o.id).join(',')}, or show each of ${top.map(o => o.id).join(', ')} on its own slide`
        : 'collapse its groups, or show fewer ids on each of several slides'
    }.`,
    line: view.line,
    ids: [slide.id],
  };
}

/** `check`'s line for the chosen arrangement, with the `layout` line that changes it. */
function arrangementNote(slide: Slide, name: string, c: Candidate, body: number) {
  const id = slide.id,
    size = `body ${Math.round(body)} px`,
    fig = slotsOf(slide).find(isFigure)?.kind ?? 'diagram';
  switch (c.arrangement) {
    case 'text-left':
    case 'text-right':
      return `Slide ${name}: text ${c.arrangement === 'text-left' ? 'left' : 'right'} of the ${fig}, ${size}${c.variant ? `, diagram ${c.variant}` : ''}. To stack them, write: layout ${id} column`;
    case 'text-above':
      return `Slide ${name}: text above the ${fig}, ${size}${c.variant ? `, diagram ${c.variant}` : ''}. To set them side by side, write: layout ${id} row`;
    case 'row':
      return `Slide ${name}: blocks in a row, ${size}. To stack them, write: layout ${id} column`;
    default: {
      const lone = loneOf(slotsOf(slide));
      if (lone)
        return `Slide ${name}: ${lone === 'quote' ? 'the quote' : 'the stats'} centred, ${size}.`;
      const slots = slotsOf(slide);
      if (slots.length === 1 && slots[0].kind !== 'text')
        return `Slide ${name}: one block, ${size}.`;
      return `Slide ${name}: blocks stacked, ${size}. To set them side by side, write: layout ${id} row`;
    }
  }
}

/** A lone quote, or a lone row of one to four stats: it centres on the slide at a larger step. */
function loneOf(blocks: Block[]): 'quote' | 'stats' | undefined {
  if (blocks.length === 1 && blocks[0].kind === 'quote') return 'quote';
  if (blocks.length && blocks.length <= 4 && blocks.every(b => b.kind === 'stat')) return 'stats';
  return undefined;
}

/** Runs of stats cut into rows of at most four, as even as the run allows: 5 is 3 and 2. */
function statRows(run: StatBlock[]) {
  const rows = Math.ceil(run.length / 4),
    size = Math.ceil(run.length / rows),
    out: StatBlock[][] = [];
  for (let i = 0; i < run.length; i += size) out.push(run.slice(i, i + size));
  return out;
}

/** The bands of a stack, top to bottom: one block each, and each run of stats as rows. */
function bandsOf(blocks: Block[]): Block[][] {
  const out: Block[][] = [];
  let run: StatBlock[] = [];
  const flush = () => {
    out.push(...statRows(run));
    run = [];
  };
  for (const b of blocks) {
    if (b.kind === 'stat') run.push(b);
    else {
      flush();
      out.push([b]);
    }
  }
  flush();
  return out;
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
  card = false,
  /** A panel of a print page: blocks start at the top of the panel, which is as tall as they are. */
  flow = false,
): Promise<Candidate[]> {
  if (mode === 'title') return [{ arrangement: 'title', blocks: [], over: [], white: 0 }];
  const lift = flow ? 0 : LIFT,
    sp = spacing(s, tight),
    slots = slotsOf(slide),
    texts = slots.filter((b): b is TextBlock => b.kind === 'text'),
    diagram = slots.find((b): b is DiagramBlock => b.kind === 'diagram'),
    figure = slots.find(isFigure),
    drawings = diagram ? await drawDiagram(diagram, t.label, tight) : [undefined],
    badges = refNumbers(slide),
    lone = loneOf(slots),
    // In a row with a card, every block draws as a card, so their text and edges line up.
    rowCards = texts.some(b => b.card),
    // A line of body text reads best under about 80 characters.
    measure = Math.min(region.w, t.body * 40),
    minText = t.body * 9,
    // Beside an image or a table, text keeps a comfortable column; the figure takes the rest.
    besideText = Math.max(minText, Math.min(region.w * 0.4, t.body * 22));
  const textStack = (width: number) => {
    const placed = texts.map(b => measureText(b, width, t, tight, b.card, look, badges));
    return {
      placed,
      h: placed.reduce((sum, p) => sum + p.h, 0) + sp.stack * Math.max(0, placed.length - 1),
    };
  };
  /** A block other than text and the diagram, measured in a slot `w` by `h`. */
  const measureOther = (b: OtherBlock, w: number, h: number, statAt?: number, statUnder = false) =>
    b.kind === 'stat'
      ? measureStat(b, w, statAt ?? t.display, t, look, lone === 'stats', statUnder)
      : b.kind === 'quote'
        ? measureQuote(b, w, lone ? t.quoteAlone : t.quote, t, look)
        : b.kind === 'table'
          ? measureTable(b, w, t, look, slots.length === 1)
          : measureImage(b, w, h, t);
  const out: Candidate[] = [];
  for (const d of drawings) {
    const over: Candidate['over'] = [],
      blocks: Placed[] = [];
    let cramped = false;
    const put = (p: Omit<Placed, 'x' | 'y'>, x: number, y: number) =>
      blocks.push({ ...p, x, y } as Placed);
    const drawingOf = (): Omit<PlacedDiagram, 'x' | 'y'> => ({
      kind: 'diagram',
      id: diagram!.id,
      w: d!.w,
      h: d!.h,
      label: d!.label,
      scene: d!.scene,
      drawn: d!,
      // Filled in once the slide's pick is routed (`routed`).
      svg: '',
    });
    /** The figure in a slot: the diagram as drawn, an image fitted to it, a table at its width. */
    const figureIn = (w: number, h: number) => {
      const f = figure!.kind === 'diagram' ? drawingOf() : measureOther(figure as OtherBlock, w, h);
      if ('wide' in f && f.wide > 0)
        over.push({ id: f.id, px: f.wide, available: w, side: 'wide' });
      return f;
    };
    const stackAt = (placed: Array<Omit<PlacedText, 'x' | 'y'>>, x: number, y: number) => {
      for (const p of placed) {
        put(p, x, y);
        y += p.h + sp.stack;
      }
    };
    if (mode === 'text-left' || mode === 'text-right') {
      // The text takes the width the figure leaves, to a readable measure; both columns meet
      // the margins.
      // On a card, a picture beside text is at most 40% of the page wide and as tall as the text.
      const small = card && figure!.kind === 'image',
        slot = region.w - sp.column - besideText,
        first = figureIn(small ? Math.min(slot, (region.w + 2 * sp.margin) * 0.4) : slot, region.h),
        tw = Math.min(region.w - sp.column - first.w, t.body * 40),
        stack = textStack(Math.max(tw, minText)),
        f = small ? figureIn(first.w, Math.min(region.h, stack.h)) : first,
        dw = f.w;
      if (tw < minText) over.push({ id: f.id, px: minText - tw, available: tw, side: 'wide' });
      cramped = tw < t.body * EM_PER_CHAR * MEASURE_CHARS;
      const band = Math.max(stack.h, f.h),
        y0 = region.y + (small ? 0 : Math.max(0, (region.h - band) * lift)),
        right = region.x + region.w,
        [tx, dx] =
          mode === 'text-left' ? [region.x, right - dw] : [right - Math.max(tw, minText), region.x];
      stackAt(stack.placed, tx, y0 + (small ? 0 : (band - stack.h) / 2));
      put(f, dx, y0 + (small ? 0 : (band - f.h) / 2));
      for (const p of stack.placed)
        if (stack.h > region.h)
          over.push({
            id: p.id,
            stack: true,
            px: stack.h - region.h,
            available: region.h,
            side: 'tall',
          });
      if (f.h > region.h)
        over.push({ id: f.id, px: f.h - region.h, available: region.h, side: 'tall' });
    } else if (mode === 'text-above') {
      const stack = textStack(measure),
        room = region.h - stack.h - sp.stack,
        f = figureIn(region.w, room),
        band = stack.h + sp.stack + f.h,
        y0 = region.y + Math.max(0, (region.h - band) * lift);
      stackAt(stack.placed, region.x, y0);
      // A table lines up with the text's left edge; a drawing or a picture centres.
      put(
        f,
        region.x + (f.kind === 'table' ? 0 : Math.max(0, (region.w - f.w) / 2)),
        y0 + stack.h + sp.stack,
      );
      if (f.w > region.w)
        over.push({ id: f.id, px: f.w - region.w, available: region.w, side: 'wide' });
      if (f.h > room) over.push({ id: f.id, px: f.h - room, available: room, side: 'tall' });
    } else if (mode === 'row') {
      const n = slots.length,
        dw = d ? Math.min(d.w, region.w * 0.6) : 0,
        rest = slots.filter((b): b is TextBlock | OtherBlock => b.kind !== 'diagram'),
        tw = (region.w - dw - sp.column * (n - 1)) / Math.max(1, rest.length),
        stats = rest.filter((b): b is StatBlock => b.kind === 'stat'),
        statAt = statSize(stats, tw, t.display, t, look),
        placed = rest.map(b =>
          b.kind === 'text'
            ? measureText(b, tw, t, tight, rowCards, look, badges)
            : measureOther(b, tw, region.h, statAt, deltaUnder(stats, tw, statAt, t, look)),
        ),
        // Cards hug their text: as tall as the tallest card's content, equal across the row.
        band = Math.max(d?.h ?? 0, ...placed.map(p => p.h)),
        y0 = region.y + Math.max(0, (region.h - band) * lift);
      let x = region.x,
        i = 0;
      for (const b of slots) {
        if (b.kind === 'diagram') {
          put(drawingOf(), x, y0 + (band - d!.h) / 2);
          if (d!.w > dw) over.push({ id: b.id, px: d!.w - dw, available: dw, side: 'wide' });
          x += dw + sp.column;
        } else {
          const p = placed[i];
          // Cards in a row stand as tall as the tallest.
          put(p.kind === 'text' && rowCards ? { ...p, h: band } : p, x, y0);
          if (p.h > region.h)
            over.push({ id: b.id, px: p.h - region.h, available: region.h, side: 'tall' });
          if ('wide' in p && p.wide > 0)
            over.push({ id: b.id, px: p.wide, available: tw, side: 'wide' });
          i++;
          x += tw + sp.column;
        }
      }
      if (tw < minText && texts.length)
        over.push({ id: texts[0].id, px: minText - tw, available: tw, side: 'wide' });
      if (d && d.h > region.h)
        over.push({ id: diagram!.id, px: d.h - region.h, available: region.h, side: 'tall' });
    } else {
      // A stack of bands, in block order: text at a readable measure, a row of stats across the
      // width, the diagram and pictures centred. Pictures share the height the rest leave.
      const bands = bandsOf(slots),
        shapes = new Map<Block, Omit<Placed, 'x' | 'y'>>(),
        flexible = bands.filter(r => r[0].kind === 'image');
      // A row of stats or a quote stands apart from what follows it.
      let fixed =
        sp.stack * (bands.length - 1) +
        bands.slice(0, -1).filter(r => r[0].kind === 'stat' || r[0].kind === 'quote').length *
          sp.stack *
          0.6;
      for (const row of bands) {
        const b = row[0];
        if (b.kind === 'image' || b.kind === 'stat') continue;
        const p =
          b.kind === 'text'
            ? measureText(b, measure, t, tight, b.card, look, badges)
            : b.kind === 'diagram'
              ? drawingOf()
              : measureOther(
                  b,
                  b.kind === 'quote' && lone
                    ? Math.min(region.w, t.body * 30)
                    : b.kind === 'quote'
                      ? measure
                      : region.w,
                  region.h,
                );
        shapes.set(b, p);
        fixed += p.h;
      }
      // Stats are the slide's headline: their values take the largest display step at which the
      // stack still leaves each picture a readable height, and each value fits its column.
      const statBands = bands.filter(r => r[0].kind === 'stat') as StatBlock[][],
        columnOf = (row: StatBlock[]) => (region.w - sp.column * (row.length - 1)) / row.length,
        statsAt = (top: number) =>
          statBands.map(row => {
            const at = statSize(row, columnOf(row), top, t, look),
              under = deltaUnder(row, columnOf(row), at, t, look);
            return row.map(x =>
              measureStat(x, columnOf(row), at, t, look, lone === 'stats', under),
            );
          }),
        tallOf = (rows: ReturnType<typeof statsAt>) =>
          rows.reduce((sum, ps) => sum + Math.max(...ps.map(p => p.h)), 0),
        room = region.h - fixed - flexible.length * t.body * 3;
      let stats = statsAt(t.display);
      if (statBands.length)
        // On a print page the room is the page's: a value stops at the kind's display size.
        for (const top of statSteps(t).filter(x => !flow || x <= t.display + 1e-9)) {
          stats = statsAt(top);
          if (tallOf(stats) <= room) break;
        }
      stats.forEach((ps, k) => ps.forEach((p, i) => shapes.set(statBands[k][i], p)));
      fixed += tallOf(stats);
      // In a panel's column the height is the column's; a picture takes at most 3:4 of the width.
      const share = flexible.length
        ? Math.min((region.h - fixed) / flexible.length, flow ? region.w * 0.75 : Infinity)
        : 0;
      for (const [b] of flexible) shapes.set(b, measureOther(b as ImageBlock, region.w, share));
      const total = fixed + flexible.reduce((sum, [b]) => sum + shapes.get(b)!.h, 0);
      // Text alone starts under the title; a stack with anything else centres optically.
      const plain = slots.every(b => b.kind === 'text' && !b.card);
      let y = region.y + (plain ? 0 : Math.max(0, (region.h - total) * lift));
      for (const row of bands) {
        const k = row.length,
          cw = (region.w - sp.column * (k - 1)) / k;
        let h = 0;
        row.forEach((b, i) => {
          const p = shapes.get(b)!,
            x =
              b.kind === 'stat'
                ? region.x + i * (cw + sp.column)
                : b.kind === 'text' || b.kind === 'table' || (b.kind === 'quote' && !lone)
                  ? region.x
                  : region.x + Math.max(0, (region.w - p.w) / 2);
          put(p, x, y);
          h = Math.max(h, p.h);
          if (p.w > region.w && b.kind !== 'stat')
            over.push({ id: b.id, px: p.w - region.w, available: region.w, side: 'wide' });
          const wide = (p as { wide?: number }).wide ?? 0;
          if (wide > 0) over.push({ id: b.id, px: wide, available: p.w - wide, side: 'wide' });
          // A picture squeezed under a readable size is overflow too.
          if (b.kind === 'image' && p.h < t.body * 3)
            over.push({ id: b.id, px: t.body * 3 - p.h, available: p.h, side: 'tall' });
        });
        y +=
          h + sp.stack + (row[0].kind === 'stat' || row[0].kind === 'quote' ? sp.stack * 0.6 : 0);
      }
      if (total > region.h) {
        const last = slots.at(-1)!;
        over.push({
          id: last.id,
          stack: true,
          px: total - region.h,
          available: region.h,
          side: 'tall',
        });
      }
    }
    // A word, a marker or a stat's value wider than its column runs past it: that is overflow too.
    for (const b of blocks) {
      if (b.kind === 'text' && b.body.w + 2 * b.pad > b.w + 0.5)
        over.push({ id: b.id, px: b.body.w + 2 * b.pad - b.w, available: b.w, side: 'wide' });
      if (b.kind === 'stat' && statInk(b) > b.w + 0.5)
        over.push({ id: b.id, px: statInk(b) - b.w, available: b.w, side: 'wide' });
    }
    const covered = blocks.map(inked).reduce((sum, b) => sum + b.w * b.h, 0),
      // A panel is as tall as its blocks: the best is the shortest.
      used = Math.max(0, ...blocks.map(b => b.y + b.h)) - region.y;
    out.push({
      arrangement: mode,
      blocks,
      over: dedupe(over),
      white: flow ? used / region.h : 1 - covered / (region.w * region.h),
      ...(cramped ? { cramped } : {}),
      ...(d && d.variant !== 'as written' ? { variant: d.variant } : {}),
      ...(d ? { drawn: d } : {}),
    });
  }
  return out;
}

/** What a block draws on: a text block's measured lines and padding, a stat's widest line. */
const inked = (b: Placed): Rect =>
  b.kind === 'text'
    ? { ...b, w: Math.min(b.w, b.body.w + 2 * b.pad) }
    : b.kind === 'stat'
      ? { ...b, w: Math.min(b.w, statInk(b)) }
      : b;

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
function nested(svg: string, d: Drawn, x: number, y: number, k = 1) {
  return svg.replace(
    /^<svg [^>]*>/,
    `<svg x="${round(x)}" y="${round(y)}" width="${round(d.w * k)}" height="${round(d.h * k)}" viewBox="${d.x} ${d.y} ${d.w} ${d.h}" overflow="visible">`,
  );
}

const round = (n: number) => Math.round(n * 100) / 100;

// --- References, links and steps --------------------------------------------------------------

/** The ids a reference may name on a slide: its diagram's boxes and code ranges. */
function referable(slide: Slide) {
  const m = slide.blocks.find((b): b is DiagramBlock => b.kind === 'diagram')?.model;
  return new Set([
    ...(m?.objects.map(o => o.id) ?? []),
    ...(m?.objects.flatMap(o => o.code?.ranges?.map(r => `${o.id}.${r.name}`) ?? []) ?? []),
    // A stat, quote, table or image takes its badge at its top-left corner.
    ...slide.blocks.filter(b => b.kind !== 'text' && b.kind !== 'diagram').map(b => b.id),
  ]);
}

const textBlocks = (slide: Slide) => slide.blocks.filter((b): b is TextBlock => b.kind === 'text');

/** Each referenced object's number, in the order the slide's text first names them. */
function refNumbers(slide: Slide) {
  const ok = referable(slide),
    out = new Map<string, number>();
  for (const b of textBlocks(slide))
    for (const id of proseRefs(b.items)) if (ok.has(id) && !out.has(id)) out.set(id, out.size + 1);
  return out;
}

/** A reference's colors: its object's color family, or the theme's link ink. */
function refMarks(slide: Slide, look: ResolvedAppearance) {
  const m = slide.blocks.find((b): b is DiagramBlock => b.kind === 'diagram')?.model,
    out = new Map<string, RefMark>();
  for (const [id, n] of refNumbers(slide)) {
    const o = m?.objects.find(x => x.id === id),
      range = m?.objects
        .flatMap(x => x.code?.ranges?.map(r => ({ id: `${x.id}.${r.name}`, color: r.color })) ?? [])
        .find(r => r.id === id),
      family = o ? (o.color !== 'auto' ? o.color : undefined) : range?.color;
    if (family) {
      const fill = swatchFor(look, family, look.dark ? 400 : 600).fill;
      out.set(id, {
        n,
        text: ensureContrast(
          swatchFor(look, family, look.dark ? 300 : 700).fill,
          look.canvas,
          CONTRAST.connection,
        ),
        fill,
        on: ensureContrast(look.canvas, fill, 4.5),
      });
    } else {
      const ink = linkInk(look, look.canvas);
      out.set(id, { n, text: ink, fill: ink, on: look.canvas });
    }
  }
  return out;
}

/** Where each referenced object's badge sits: a box's top-left corner, a code range's left edge. */
function objectMarks(layout: SlideLayout) {
  const p = layout.blocks.find((b): b is PlacedDiagram => b.kind === 'diagram'),
    rects = new Map<string, Rect>(p?.scene.objects.map(o => [o.id, o]) ?? []),
    at = (x: number, y: number) => toPage(p!, x, y);
  return [...layout.refs.keys()].flatMap(id => {
    const block = layout.blocks.find(b => b.id === id && b.kind !== 'text' && b.kind !== 'diagram');
    if (block) return [{ id, x: block.x, y: block.y }];
    if (!p) return [];
    const o = p.scene.byId.get(id);
    if (o) return [{ id, ...at(o.x, o.y) }];
    const r = rangeRect(p.drawn.doc!, p.scene.look, rects, id);
    return r ? [{ id, ...at(r.x, r.y + r.h / 2) }] : [];
  });
}

/** The text block an id names, alone or as `<text>.<anchor>`, and the item the anchor marks. */
function lineOf(slide: Slide, ref: string) {
  const b = textBlocks(slide).find(x => ref === x.id || ref.startsWith(x.id + '.'));
  if (!b) return undefined;
  const item = b.items.findIndex(it => `${b.id}.${it.anchor}` === ref);
  return { block: b, item: item < 0 ? undefined : item };
}

/** An item and the deeper items under it. */
function itemWithChildren(items: ProseItem[], at: number) {
  const out = [at];
  for (let i = at + 1; i < items.length && items[i].level > items[at].level; i++) out.push(i);
  return out;
}

/**
 * Route each `edge` between a text line and a box on the slide, with the router `route()` uses:
 * the text block and every box of the diagram are obstacles, so the line leaves the text from the
 * side that faces the box and goes round what is in the way. The arrows spend from the deck's
 * routing limit, as its diagrams do (#1040).
 */
function placeLinks(slide: Slide, layout: SlideLayout): PlacedLink[] {
  const d = layout.blocks.find((b): b is PlacedDiagram => b.kind === 'diagram');
  if (!d || !slide.links.length) return [];
  const scope = slide.blocks.find((b): b is DiagramBlock => b.kind === 'diagram')?.scope,
    within = <T>(draw: () => T) => (scope ? scope.run(draw) : draw());
  const boxes = d.scene.objects
    .filter(o => o.type === 'node')
    .map(o => ({
      id: o.id,
      ...toPage(d, o.x, o.y),
      width: o.w * (d.scale ?? 1),
      height: o.h * (d.scale ?? 1),
    }));
  const out: PlacedLink[] = [];
  for (const l of slide.links) {
    const fromText = !!lineOf(slide, l.from),
      line = lineOf(slide, fromText ? l.from : l.to),
      other = fromText ? l.to : l.from,
      p = layout.blocks.find((b): b is PlacedText => b.kind === 'text' && b.id === line?.block.id),
      box = boxes.find(b => b.id === other);
    if (!line || !p || !box) continue;
    const first = p.body.lines.find(x => x.item === line.item),
      at = first ? p.bodyY + first.y + first.h / 2 : p.h / 2,
      cx = box.x + box.width / 2,
      inkW = Math.min(p.w, p.body.w + 2 * p.pad),
      side = cx >= p.x + inkW ? 'right' : cx <= p.x ? 'left' : undefined,
      // The text as drawn, its widest line and a little room, not the whole column it was given.
      text = { id: '__text', x: p.x, y: p.y, width: inkW + layout.type.body * 0.4, height: p.h };
    const routed = within(() =>
      route({
        nodes: [text, ...boxes],
        // One edge is always routed in full: `auto` would first route it in quick mode to
        // measure it, which under a limit reports rough routing for a line drawn in full.
        routing: { quality: 'full' },
        edges: [
          {
            id: l.id,
            source: fromText ? '__text' : other,
            target: fromText ? other : '__text',
            ...(l.label ? { label: l.label } : {}),
            ...(side && fromText ? { sourceSide: side, sourceAt: at } : {}),
            ...(side && !fromText ? { targetSide: side, targetAt: at } : {}),
          },
        ],
      }),
    ).edges[l.id];
    if (!routed?.points.length) continue;
    const [a, b] = routed.points.slice(-2);
    out.push({
      id: l.id,
      block: p.id,
      ...(line.item !== undefined ? { item: line.item } : {}),
      to: other,
      path: routed.path,
      head: { x: b.x, y: b.y, angle: Math.atan2(b.y - a.y, b.x - a.x) },
      ...(l.label && routed.label
        ? {
            label: {
              text: l.label,
              x: routed.label.x + routed.label.width / 2,
              y: routed.label.y + routed.label.height / 2,
              w:
                measureWidth(l.label, { face: 'sans-400', size: layout.type.floor }) +
                12 * pageScale(layout.page),
            },
          }
        : {}),
      dashed: l.dashed,
    });
  }
  return out;
}

const isList = (it: ProseItem) => it.kind === 'bullet' || it.kind === 'number';

/**
 * A text block's top-level points: each starts at a top-level bullet or numbered item and holds
 * the items under it. `lead` is what comes before the first point.
 */
export function pointsOf(items: ProseItem[]) {
  const points: number[][] = [],
    lead: number[] = [];
  items.forEach((it, i) => {
    if (isList(it) && it.level === 0) points.push([i]);
    else (points.at(-1) ?? lead).push(i);
  });
  return { lead, points };
}

/**
 * The steps of a slide. State lines: one step each, everything shown, the named ids in focus.
 * `build`: step k shows points (or blocks) 1 to k and puts the references of point k in focus.
 * Nothing moves between steps: hidden content keeps its space.
 */
function stepsOf(slide: Slide): Step[] {
  const texts = textBlocks(slide),
    ok = referable(slide);
  if (slide.states.length)
    return slide.states.map(st => {
      const textFocus = new Map<string, Set<number>>(texts.map(b => [b.id, new Set<number>()]));
      for (const x of st.ids) {
        const line = lineOf(slide, x);
        if (!line) continue;
        const items =
          line.item === undefined
            ? line.block.items.map((_, i) => i)
            : itemWithChildren(line.block.items, line.item);
        for (const i of items) textFocus.get(line.block.id)!.add(i);
      }
      return {
        label: st.label,
        hidden: new Map(),
        hiddenBlocks: new Set(),
        focus: st.ids.filter(x => !lineOf(slide, x)),
        textFocus,
        blockFocus: new Set(st.ids.filter(x => slide.blocks.some(b => b.id === x))),
        rest: st.rest,
      };
    });
  if (!slide.build) return [];
  const bullets = texts.some(b => pointsOf(b.items).points.length),
    by = slide.build.by ?? (bullets ? 'bullet' : 'block');
  const refsIn = (b: TextBlock, items: number[]) =>
    [...new Set(proseRefs(items.map(i => b.items[i])))].filter(id => ok.has(id));
  if (by === 'block')
    return slide.blocks.map((block, k) => ({
      label: `${k + 1} of ${slide.blocks.length}`,
      hidden: new Map(),
      hiddenBlocks: new Set(slide.blocks.slice(k + 1).map(b => b.id)),
      focus:
        block.kind === 'text'
          ? refsIn(
              block,
              block.items.map((_, i) => i),
            )
          : [],
      rest: 'dim' as const,
    }));
  const units = texts.flatMap(b => pointsOf(b.items).points.map(items => ({ b, items })));
  return units.map((u, k) => {
    const hidden = new Map<string, Set<number>>();
    for (const later of units.slice(k + 1)) {
      if (!hidden.has(later.b.id)) hidden.set(later.b.id, new Set());
      for (const i of later.items) hidden.get(later.b.id)!.add(i);
    }
    return {
      label: `${k + 1} of ${units.length}`,
      hidden,
      hiddenBlocks: new Set<string>(),
      focus: refsIn(u.b, u.items),
      rest: 'dim' as const,
    };
  });
}

// --- The deck ----------------------------------------------------------------------------------

export interface DeckLayout {
  deck: Deck;
  /** The deck's body step, an index into `STEPS`. */
  body: number;
  /** Every slide in order, a continued slide as its parts. */
  slides: SlideLayout[];
  diagnostics: Diagnostic[];
}

/**
 * A slide's units of continuation: its text blocks, each cut at its top-level points. The diagram
 * is not one: every part of a continued slide shows it, so the points keep walking the picture.
 */
interface Unit {
  block: Block;
  items: number[];
}

function unitsOf(slide: Slide): Unit[] {
  return slide.blocks.flatMap((block): Unit[] => {
    // A picture stays on every part, as the diagram does; a stat and a quote are never split; a
    // table continues by rows, its header repeated.
    if (block.kind === 'diagram' || block.kind === 'image') return [];
    if (block.kind === 'stat' || block.kind === 'quote') return [{ block, items: [0] }];
    if (block.kind === 'table') return block.rows.map((_, i) => ({ block, items: [i] }));
    const { lead, points } = pointsOf(block.items);
    if (!points.length) return [{ block, items: block.items.map((_, i) => i) }];
    points[0].unshift(...lead);
    return points.map(items => ({ block, items }));
  });
}

/** Part `n` of a continued slide: its units, with "(continued)" after the title from part 2. */
function partOf(slide: Slide, units: Unit[], n: number): Slide {
  const blocks = slide.blocks.flatMap((block): Block[] => {
    if (block.kind === 'diagram' || block.kind === 'image') return [block];
    const mine = units.filter(u => u.block === block);
    if (!mine.length) return [];
    if (block.kind === 'stat' || block.kind === 'quote') return [block];
    const items = mine.flatMap(u => u.items).sort((a, b) => a - b);
    if (block.kind === 'table')
      return [
        {
          ...block,
          rows: items.map(i => block.rows[i]),
          ...(items[0] === 0 && block.caption !== undefined
            ? { caption: block.caption }
            : { caption: undefined }),
        },
      ];
    const first = items[0] === unitsOf({ ...slide, blocks: [block] })[0].items[0];
    return [
      {
        ...block,
        items: items.map(i => block.items[i]),
        ...(first && block.heading !== undefined
          ? { heading: block.heading }
          : { heading: undefined }),
      },
    ];
  });
  const part = { ...slide, blocks };
  // An edge or a state that names a `{#id}` line belongs to the part that holds that line.
  const gone = (ref: string) =>
    lineOf(slide, ref)?.item !== undefined && lineOf(part, ref)?.item === undefined;
  return {
    ...part,
    title: n > 1 ? `${slide.title} (continued)` : slide.title,
    ...(n > 1 ? { subtitle: undefined, say: [] } : {}),
    links: slide.links.filter(l => !gone(l.from) && !gone(l.to)),
    states: slide.states.map(st => ({ ...st, ids: st.ids.filter(x => !gone(x)) })),
  };
}

/**
 * Fit ladder step 4: a slide that does not fit at the floor continues on the next slide at a
 * block or top-level bullet boundary. Each part takes as many units as fit at body step `body`.
 */
async function continueSlide(deck: Deck, slide: Slide, body: number) {
  const units = unitsOf(slide);
  if (units.length < 2) return [{ part: slide, name: slide.id }];
  const parts: Slide[] = [],
    // A part is cut where it still fits at normal spacing; tight spacing is for slides that must.
    roomy = async (part: Slide) => (await fitAt(deck, part, body)).fit?.tight === false;
  let cur: Unit[] = [];
  for (const u of units) {
    const trial = [...cur, u];
    if (!cur.length || (await roomy(partOf(slide, trial, parts.length + 1)))) cur = trial;
    else {
      parts.push(partOf(slide, cur, parts.length + 1));
      cur = [u];
    }
  }
  parts.push(partOf(slide, cur, parts.length + 1));
  // The greedy cut fills the first parts to the brim; the same number of parts, evened out by
  // lines, reads better when each still fits.
  const even = balanced(units, parts.length).map((us, i) => partOf(slide, us, i + 1));
  let fits = even.length === parts.length;
  for (const part of even) fits &&= await roomy(part);
  return (fits ? even : parts).map((part, i) => ({
    part: ownKey(part),
    name: i ? `${slide.id}~${i + 1}` : slide.id,
  }));
}

/**
 * A part of a continued slide with its own key (#1074): its diagram block takes the part's steps,
 * so a row a line decides stays only when a line on this part's pages draws in it. Only a key
 * with such rows needs it; any other part keeps the shared block and its drawings. The cut was
 * measured with the whole key, and a part's key has no more rows, so the part still fits.
 */
function ownKey(part: Slide): Slide {
  const lineKeys = (b: DiagramBlock) =>
    b.model.appearance.legend?.some(
      e => (e.line && e.color) || (e.family && b.view?.lineKeys?.includes(e.family)),
    );
  if (!part.blocks.some(b => b.kind === 'diagram' && lineKeys(b))) return part;
  return {
    ...part,
    blocks: part.blocks.map(b =>
      b.kind === 'diagram' && lineKeys(b) ? { ...b, steps: stepsOf(part) } : b,
    ),
  };
}

/** Units cut into `n` runs with about the same number of items. */
function balanced(units: Unit[], n: number): Unit[][] {
  const size = (u: Unit) => u.items.length,
    total = units.reduce((sum, u) => sum + size(u), 0),
    out: Unit[][] = [[]];
  let used = 0;
  for (const [i, u] of units.entries()) {
    const left = units.length - i;
    // Start the next run when this one has its share, keeping a unit for every run still to come.
    if (
      out.at(-1)!.length &&
      out.length < n &&
      (used + size(u) / 2 > (total * out.length) / n || left <= n - out.length)
    )
      out.push([]);
    out.at(-1)!.push(u);
    used += size(u);
  }
  return out;
}

/**
 * Lay out a deck with one body size for every slide. Each slide with blocks finds the largest
 * step at which it fits by the ladder; the deck takes the median of those, kept in its page
 * kind's body range (`KINDS`: 30 to 40 px on a screen). A slide that does not fit at the deck's
 * body continues on further slides, so one dense slide does not shrink the rest. Title slides
 * and slide titles keep their fixed roles. With `config fit=strict`, a slide that would continue
 * is an error instead. A card never continues: it reports `overflow`.
 */
export async function layoutDeck(deck: Deck): Promise<DeckLayout> {
  // A poster's panels flow down its columns, and a document's over its pages.
  if (flows(deck.page)) return layoutFlow(deck);
  const diagnostics: Diagnostic[] = [],
    best: number[] = [],
    kind = KINDS[kindOf(deck.page)],
    range = kind.body;
  for (const slide of deck.slides) best.push(await largestBody(deck, slide));
  const own = best.filter((_, i) => slotsOf(deck.slides[i]).length).sort((a, b) => a - b),
    // The lower median of an even count: the deck leans small rather than continue more slides.
    median = own.length ? own[Math.floor((own.length - 1) / 2)] : range.most,
    body = Math.max(range.least, Math.min(range.most, median));
  const likes = await settleLikes(deck, body);
  diagnostics.push(...likes.notes);
  const parts: Array<{ part: Slide; name: string; source: Slide }> = [];
  for (const [i, own] of deck.slides.entries()) {
    const slide = likes.slides.get(own) ?? own,
      fits = slide === own ? best[i] >= body : !!(await fitAt(deck, slide, body)).fit;
    // A card is one picture: what does not fit is an overflow error, never a second card.
    if (fits || !slotsOf(slide).length || deck.strict || !kind.continues)
      parts.push({ part: slide, name: slide.id, source: own });
    else for (const p of await continueSlide(deck, slide, body)) parts.push({ ...p, source: own });
    if (parts.length > MAX_SLIDES)
      throw new DslError(
        `Limit: ${MAX_SLIDES} slides. Slide ${slide.id} continues past it; split the deck.`,
        slide.line,
      );
  }
  const slides: SlideLayout[] = [];
  for (const p of parts) {
    const l = await layoutSlide(deck, p.part, body, p.name),
      shift = likes.shifts.get(p.source);
    if (shift && p.name === p.source.id) moveDiagram(l, shift.dx, shift.dy);
    slides.push(l);
  }
  const t = typeScale(deck.page, body);
  for (const [i, slide] of deck.slides.entries()) {
    if (!deck.strict || !slotsOf(slide).length || best[i] >= body) continue;
    diagnostics.push({
      level: 'error',
      code: 'overflow',
      message:
        best[i] < 0
          ? `Slide ${slide.id} does not fit at the ${STEPS[0]} px floor, and fit=strict does not continue a slide. Remove a bullet or split the slide.`
          : `Slide ${slide.id} fits only at body ${STEPS[best[i]]} px, under the deck's ${STEPS[body]} px, and fit=strict does not continue a slide. Remove a bullet or split the slide.`,
      line: slide.line,
      ids: [slide.id],
    });
  }
  let cut = 0;
  for (const [i, l] of slides.entries()) {
    const n = i + 1;
    diagnostics.push(...l.diagnostics, ...pointNotes(l));
    if (deck.page.footer && l.arrangement !== 'title') {
      const text = fitFooter(
        expandFooter(deck.page.footer, deck.title, n, slides.length),
        l.frame.w,
        t.floor,
      );
      if (text.cut) cut++;
      l.footer = {
        text: text.text,
        x: l.frame.x,
        y: (l.frame.y + l.frame.h + l.page.h) / 2,
        size: t.floor,
      };
    }
  }
  if (cut) diagnostics.push(footerLong(deck.page, cut, 'slide'));
  diagnostics.push(...sourceNotes(deck));
  return { deck, body, slides, diagnostics: once(diagnostics) };
}

/** The checks on the source of every slide: images, points, references, views and the model. */
export function sourceNotes(deck: Deck): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const slide of deck.slides) out.push(...slideNotes(slide));
  for (const slide of deck.slides) if (slide.crowded) out.push(crowdedEstimate(deck, slide));
  out.push(...modelNotes(deck));
  return out;
}

/** Each note once: a continued slide's parts share its diagram, and with it the diagram's notes. */
export function once(diagnostics: Diagnostic[]) {
  const said = new Set<string>();
  return diagnostics.filter(d => {
    const key = `${d.level}|${d.code}|${d.line}|${d.message}`;
    return !said.has(key) && !!said.add(key);
  });
}

/** A footer with `{title}`, `{n}` and `{total}` filled in. */
export const expandFooter = (footer: string, title: string | undefined, n: number, total: number) =>
  footer
    .replace(/\{title\}/g, title ?? '')
    .replace(/\{n\}/g, String(n))
    .replace(/\{total\}/g, String(total));

/** The footer as drawn: cut with an ellipsis when it is wider than `width` at `size`. */
export function fitFooter(text: string, width: number, size: number) {
  const fitted = truncateText(text, width, { face: 'sans-400', size });
  return { text: fitted, cut: fitted !== text };
}

/** `footer-long`: the expanded footer is wider than the content on `count` pages. */
export const footerLong = (page: Page, count: number, noun: string): Diagnostic => ({
  level: 'warning',
  code: 'footer-long',
  message: `The footer is wider than the page's content on ${count} ${noun}${count === 1 ? '' : 's'}, so it ends in an ellipsis. Shorten footer= or the title it expands.`,
  line: page.line,
  ids: [],
});

// --- like= --------------------------------------------------------------------------------------

/**
 * `like=`: slides that keep another slide's places. A slide and every slide that names it (or a
 * slide that names it) draw their diagrams at one label size, with the first slide's gap scale and
 * reading, and each shared object written as a `stay` where the slide it names drew it. When every
 * slide in the run holds only its diagram, the run is placed as one picture: the shared boxes land
 * at the same page coordinates, and the union of the drawings sits where one drawing would.
 *
 * The label is tried from the largest any slide of the run takes alone, down to the floor; each
 * try lays out each slide once, so the work is bounded by the label steps times the run's length.
 * Returns the slides to lay out in place of the written ones, how far to move each diagram, and
 * `check` notes.
 */
async function settleLikes(deck: Deck, body: number) {
  const slides = new Map<Slide, Slide>(),
    shifts = new Map<Slide, { dx: number; dy: number }>(),
    notes: Diagnostic[] = [];
  const byId = new Map(deck.slides.map(x => [x.id, x])),
    target = (x: Slide) => (x.view?.like ? byId.get(x.view.like) : undefined),
    rootOf = (x: Slide): Slide => {
      const t = target(x);
      return t ? rootOf(t) : x;
    },
    runs = new Map<Slide, Slide[]>();
  for (const x of deck.slides)
    if (target(x) && diagramOf(x) && diagramOf(rootOf(x))) {
      const r = rootOf(x);
      if (!runs.has(r)) runs.set(r, [r]);
      runs.get(r)!.push(x);
    }
  const s = pageScale(deck.page),
    t = typeScale(deck.page, body);
  for (const run of runs.values()) {
    // Each slide's own label at the deck's body: the run starts at the smallest of them.
    // A run of diagrams alone on their slides grows as each of them does (see fitAt).
    const alone = run.every(x => x.blocks.length === 1);
    let top = (alone ? ALONE_TOP : LABEL_TOP) * s;
    for (const x of run) top = Math.min(top, (await fitAt(deck, x, body)).fit?.label ?? t.label);
    // Largest first: the run takes the largest label at which it is one picture.
    const labels = labelsDown(top, t.label, s).filter(x => alone || x < t.body - 1e-9);
    let fallback: Awaited<ReturnType<typeof tryRun>> | undefined,
      done = false;
    for (const label of labels.length ? labels : [t.label]) {
      const tried = await tryRun(deck, body, run, label, target);
      if (!tried) continue;
      fallback ??= tried;
      if (tried.together === 'apart') continue;
      for (const [x, y] of tried.slides) slides.set(x, y);
      for (const [x, d] of tried.shifts) shifts.set(x, d);
      notes.push(...tried.notes);
      done = true;
      break;
    }
    if (done) continue;
    if (fallback) {
      // Each fits, but no label puts the run on one picture: places match relative to each other.
      for (const [x, y] of fallback.slides) slides.set(x, y);
      notes.push(...fallback.notes.filter(n => n.code !== 'like'));
      for (const x of run.slice(1))
        notes.push(
          likeNote(
            x,
            `${x.id} and ${target(x)!.id} need more room together than the space under the title, at every label size. The shared boxes keep their places relative to each other, not on the page`,
          ),
        );
    } else
      for (const x of run.slice(1))
        notes.push(
          likeNote(
            x,
            `${x.id} does not fit at the label size ${target(x)!.id} draws at, so it is laid out on its own`,
          ),
        );
  }
  return { slides, shifts, notes };
}

const diagramOf = (x: Slide) => x.blocks.find((b): b is DiagramBlock => b.kind === 'diagram');

const likeNote = (x: Slide, text: string): Diagnostic => ({
  level: 'info',
  code: 'like',
  message: `Slide ${x.id}: like=${x.view!.like}: ${text}.`,
  line: x.view!.line,
  ids: [x.id],
});

/**
 * One try of a `like=` run at one label: each slide laid out at it, in deck order, with stays from
 * the slide it names. Undefined when a slide's diagram does not fit. `together` says whether the
 * run is placed as one picture (`page`), cannot be (`apart`: the union does not fit), or has slots
 * that differ, so positions match only relative to each other (`relative`).
 */
async function tryRun(
  deck: Deck,
  body: number,
  run: Slide[],
  label: number,
  target: (x: Slide) => Slide | undefined,
) {
  const laid = new Map<Slide, SlideLayout>(),
    slides = new Map<Slide, Slide>(),
    shared = new Map<Slide, string[]>(),
    notes: Diagnostic[] = [];
  let first: Drawn | undefined;
  for (const x of run) {
    const block = diagramOf(x)!,
      ref = target(x),
      refLaid = ref ? laid.get(ref) : undefined,
      fix: Fix = { label, ...(first ? { gaps: first.gaps, variant: first.variant } : {}) },
      swap = (b: DiagramBlock) => ({ ...x, blocks: x.blocks.map(o => (o === block ? b : o)) });
    // The slide alone at this label, so the shared boxes go where it would put them itself and
    // the boxes it adds keep their room round them.
    const alone = refLaid
        ? placed(await layoutSlide(deck, swap({ ...block, fix }), body))
        : undefined,
      stays = refLaid ? staysFrom(refLaid, block.model, alone?.scene) : [],
      y = swap({
        ...block,
        model: stays.length
          ? { ...block.model, hints: [...block.model.hints, ...stays] }
          : block.model,
        fix,
      });
    const l = await layoutSlide(deck, y, body);
    if (
      l.diagnostics.some(
        d => (d.code === 'overflow' || d.code === 'crowded-view') && d.ids.includes(block.id),
      )
    )
      return undefined;
    first ??= placed(l)!.drawn;
    laid.set(x, l);
    slides.set(x, y);
    shared.set(
      x,
      stays.map(h => (h as { id: string }).id),
    );
  }
  // Where each slide's diagram goes so its shared boxes land where the slide it names drew them.
  const off = new Map<Slide, { dx: number; dy: number }>([[run[0], { dx: 0, dy: 0 }]]);
  for (const x of run.slice(1)) {
    const ref = target(x)!,
      a = laid.get(ref)!,
      b = laid.get(x)!,
      ids = shared.get(x)!,
      base = off.get(ref)!;
    if (!ids.length) {
      off.set(x, { dx: 0, dy: 0 });
      notes.push(likeNote(x, `it shares no box with ${ref.id}, so nothing is kept in place`));
      continue;
    }
    const deltas = ids.map(id => {
      const p = pagePos(a, id)!,
        q = pagePos(b, id)!;
      return { id, dx: p.x - q.x, dy: p.y - q.y };
    });
    const d0 = deltas[0],
      moved = deltas.filter(d => Math.hypot(d.dx - d0.dx, d.dy - d0.dy) > 1).map(d => d.id);
    if (moved.length)
      notes.push(
        likeNote(
          x,
          `${ids.length - moved.length} of ${ids.length} shared boxes keep their places; ${moved.join(', ')} moved to make room`,
        ),
      );
    off.set(x, { dx: base.dx + d0.dx, dy: base.dy + d0.dy });
  }
  // One picture when every slide holds only its diagram, under a heading of the same height.
  const r0 = laid.get(run[0])!.region,
    same = run.every(x => {
      const l = laid.get(x)!;
      return (
        l.blocks.length === 1 &&
        Math.abs(l.region.y - r0.y) < 0.5 &&
        Math.abs(l.region.h - r0.h) < 0.5
      );
    });
  const shifts = new Map<Slide, { dx: number; dy: number }>();
  if (!same) {
    for (const x of run.slice(1))
      if (shared.get(x)!.length)
        notes.push(
          likeNote(
            x,
            `its diagram's space differs from ${target(x)!.id}'s (text beside it, or a taller title), so the shared boxes keep their places relative to each other, not on the page`,
          ),
        );
    return { slides, shifts, notes, together: 'relative' as const };
  }
  const rects = run.map(x => {
    const p = placed(laid.get(x)!)!,
      o = off.get(x)!;
    return { x: p.x + o.dx, y: p.y + o.dy, w: p.w, h: p.h };
  });
  const ux = Math.min(...rects.map(q => q.x)),
    uy = Math.min(...rects.map(q => q.y)),
    uw = Math.max(...rects.map(q => q.x + q.w)) - ux,
    uh = Math.max(...rects.map(q => q.y + q.h)) - uy;
  if (uw > r0.w + 0.5 || uh > r0.h + 0.5)
    return { slides, shifts, notes, together: 'apart' as const };
  const cx = r0.x + (r0.w - uw) / 2 - ux,
    cy = r0.y + Math.max(0, (r0.h - uh) * LIFT) - uy;
  for (const x of run) {
    const o = off.get(x)!;
    shifts.set(x, { dx: o.dx + cx, dy: o.dy + cy });
  }
  return { slides, shifts, notes, together: 'page' as const };
}

const placed = (l: SlideLayout) => l.blocks.find((b): b is PlacedDiagram => b.kind === 'diagram');

/** An object's top-left corner on the page. */
function pagePos(l: SlideLayout, id: string) {
  const p = placed(l),
    o = p?.scene.byId.get(id);
  return p && o ? toPage(p, o.x, o.y) : undefined;
}

/**
 * A `stay` for each object `model` shares with the slide laid out as `l`: same id, same kind and
 * same parent, at the local position that slide drew it at. Soft groups take no stay. The stays at
 * the root move together to where `alone` (this slide laid out on its own) has the shared boxes,
 * so the boxes this slide adds keep the room the layout gave them; the page placement then lines
 * the shared boxes up.
 */
function staysFrom(l: SlideLayout, model: Model, alone?: Scene) {
  const scene = placed(l)?.scene;
  if (!scene) return [];
  const stays = model.objects.flatMap(o => {
    const r = scene.byId.get(o.id);
    if (!r || r.type !== o.type || r.parent !== o.parent || o.frame || r.frame) return [];
    return [{ type: 'stay' as const, id: o.id, x: r.localX, y: r.localY, weight: 100, line: 0 }];
  });
  const top = stays.filter(h => model.objects.find(o => o.id === h.id)!.parent === 'root'),
    own = top.flatMap(h => {
      const r = alone?.byId.get(h.id);
      return r ? [{ dx: r.localX - h.x, dy: r.localY - h.y }] : [];
    });
  if (own.length) {
    const dx = own.reduce((a, d) => a + d.dx, 0) / own.length,
      dy = own.reduce((a, d) => a + d.dy, 0) / own.length;
    for (const h of top) Object.assign(h, { x: h.x + dx, y: h.y + dy });
  }
  return stays;
}

/** Move a laid-out slide's diagram, and what is drawn from its place: badges and text links. */
function moveDiagram(l: SlideLayout, dx: number, dy: number) {
  const p = placed(l);
  if (!p || (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01)) return;
  p.x += dx;
  p.y += dy;
  p.svg = nested(p.drawn.svg!, p.drawn, p.x, p.y, p.scale);
  l.marks = objectMarks(l);
  l.links = placeLinks(l.slide, l);
}

/**
 * `unshown`: a model object no slide shows. A collapsed group's members count as shown; a stub
 * does not. And a hint for two slides in a row that share boxes but not places (`like=`).
 */
function modelNotes(deck: Deck): Diagnostic[] {
  const out: Diagnostic[] = [],
    model = deck.model?.model;
  if (!model) return out;
  const covered = new Set(deck.slides.flatMap(x => [...(x.view?.covers ?? [])]));
  for (const o of model.objects)
    if (!covered.has(o.id))
      out.push({
        level: 'warning',
        code: 'unshown',
        message: `${o.type === 'group' ? 'Group' : 'Node'} ${o.id} is in the model, and no slide shows it. Add it to a show line (show ${o.id}), or remove it.`,
        line: o.line,
        ids: [o.id],
      });
  // An edge between two boxes the deck shows, which no slide draws: a split cut it.
  const views = deck.slides.flatMap(x => (x.view ? [x.view] : [])),
    shown = new Set(views.flatMap(v => v.shown.filter(id => !v.collapsed.has(id)))),
    drawn = new Set(views.flatMap(v => [...v.edges])),
    cut = model.edges.filter(
      e => !e.unitTie && shown.has(e.source) && shown.has(e.target) && !drawn.has(e.id),
    );
  if (cut.length)
    out.push({
      level: 'warning',
      code: 'edge-unshown',
      message: `${cut.length} edge${cut.length === 1 ? '' : 's'} of the model join${cut.length === 1 ? 's' : ''} boxes the deck shows, and no slide draws ${cut.length === 1 ? 'it' : 'them'}: ${cut
        .slice(0, 3)
        .map(e => `${e.id} (${e.source} -> ${e.target})`)
        .join(
          ', ',
        )}${cut.length > 3 ? ', …' : ''}. Show both ends on one slide, or add context=1 to a show line to draw each as a stub.`,
      line: cut[0].line,
      ids: cut.map(e => e.id),
    });
  for (const [i, x] of deck.slides.entries()) {
    const before = deck.slides[i - 1];
    if (!x.view || x.view.like || !before?.view) continue;
    const a = before.view,
      both = x.view.shown.filter(
        id => a.shown.includes(id) && !x.view!.collapsed.has(id) && !a.collapsed.has(id),
      );
    if (both.length >= 2)
      out.push({
        level: 'info',
        code: 'like',
        message: `Slide ${x.id} shows ${both.length} boxes that slide ${before.id} shows too, and lays them out on its own. To keep them in place, add like=${before.id} to its show line.`,
        line: x.view.line,
        ids: [x.id],
      });
  }
  return out;
}

/** `title-wraps` and `long-point` on a laid-out slide. */
export function pointNotes(l: SlideLayout): Diagnostic[] {
  const out: Diagnostic[] = [];
  const titleLines = l.title?.layout.lines.length ?? 0;
  if (titleLines > 2)
    out.push({
      level: 'warning',
      code: 'title-wraps',
      message: `Slide ${l.name}: the title runs to ${titleLines} lines. Say the claim in fewer words, and move the rest to the subtitle.`,
      line: l.slide.line,
      ids: [l.slide.id],
    });
  for (const p of l.blocks) {
    if (p.kind !== 'text') continue;
    const b = textBlocks(l.slide).find(x => x.id === p.id)!,
      counts = new Map<number, number>(),
      points = pointsOf(b.items).points;
    for (const line of p.body.lines) counts.set(line.item, (counts.get(line.item) ?? 0) + 1);
    for (const [i, n] of counts) {
      const it = b.items[i];
      if (!isList(it) || n <= 2) continue;
      out.push({
        level: 'warning',
        code: 'long-point',
        message: `Slide ${l.name}: ${it.level ? 'a line under ' : ''}point ${points.findIndex(pt => pt.includes(i)) + 1} of ${b.id} runs to ${n} lines. Keep a point to two lines: cut words, or move detail to a nested bullet or a say line.`,
        line: b.line + it.line,
        ids: [l.slide.id, b.id],
      });
    }
  }
  return out;
}

/** `many-points`, `ref-missing` and the image notes on a source slide. */
function slideNotes(slide: Slide): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const b of slide.blocks) {
    if (b.kind !== 'image' || b.qr) continue;
    const ids = [slide.id, b.id];
    if (b.problem)
      out.push({
        level: b.problem.level,
        code: 'image-src',
        message: b.problem.message,
        line: b.line,
        ids,
      });
    if (b.alt === undefined)
      out.push({
        level: 'warning',
        code: 'image-alt',
        message: `Slide ${slide.id}: ${b.id} has no alt=. Say what the picture shows: alt="Workers loading a truck".`,
        line: b.line,
        ids,
      });
    // resvg, which draws PNG and PDF exports, has no WebP decoder.
    if (b.img?.type === 'webp')
      out.push({
        level: 'warning',
        code: 'image-format',
        message: `Slide ${slide.id}: ${b.src} is WebP. SVG exports draw it, but PNG and PDF exports draw a placeholder. Convert it to PNG or JPEG.`,
        line: b.line,
        ids,
      });
  }
  out.push(...pointNotesOf(slide));
  return out;
}

function pointNotesOf(slide: Slide): Diagnostic[] {
  const out: Diagnostic[] = [],
    texts = textBlocks(slide),
    points = texts.reduce((n, b) => n + pointsOf(b.items).points.length, 0);
  if (points > 6)
    out.push({
      level: 'warning',
      code: 'many-points',
      message: `Slide ${slide.id} has ${points} points. Keep six or fewer: merge points, or split the slide.`,
      line: slide.line,
      ids: [slide.id],
    });
  const ok = referable(slide);
  for (const b of texts)
    for (const it of b.items)
      for (const sp of it.spans)
        if (sp.ref && !ok.has(sp.ref))
          out.push({
            level: 'warning',
            code: 'ref-missing',
            message: `Slide ${slide.id}: [${sp.text}](@${sp.ref}) names ${sp.ref}, which is not on this slide. ${
              ok.size ? `Name one of ${[...ok].join(', ')}, ` : 'Add a node with that id, '
            }or write the phrase without @.`,
            line: b.line + it.line,
            ids: [slide.id, b.id],
          });
  return out;
}

/**
 * The slide `name` names in a laid-out deck (`why`, `why~2`), and its step from `why@2`
 * (1-based); the first slide when there is no name.
 */
export function pickLayout(deck: DeckLayout, target?: string) {
  const [name, at] = (target ?? '').split('@');
  // On a print page, a panel's name draws the page that holds it.
  const layout = name
    ? deck.slides.find(l => l.name === name || l.panels?.some(p => p.layout.name === name))
    : deck.slides[0];
  if (!layout)
    throw new DslError(
      `No slide ${name}. ${deck.slides[0]?.panels ? 'Pages and panels' : 'Slides'}: ${deck.slides.flatMap(l => [l.name, ...(l.panels ?? []).map(p => p.layout.name)]).join(', ')}.`,
    );
  if (at === undefined) return { layout, step: undefined };
  const k = Number(at);
  if (!Number.isInteger(k) || k < 1 || k > layout.steps.length)
    throw new DslError(
      layout.steps.length
        ? `Slide ${layout.name} has steps 1 to ${layout.steps.length}; got @${at}.`
        : `Slide ${layout.name} has no build or state steps; draw it without @${at}.`,
    );
  return { layout, step: k - 1 };
}

/**
 * The page `target` names (`why`, `why~2`, `why@2`; the first page with no name), drawn as
 * `inspect file#target --svg` draws it, with no embedded fonts. The report page and the service
 * draw a reported slide with this one function.
 */
export function deckPageSvg(deck: DeckLayout, target?: string, fontCss = '') {
  const { layout, step } = pickLayout(deck, target);
  return slideSvg(layout, fontCss, step);
}

/** The page `target` names, as `deckPages` lists it: a panel's name gives its print page. */
export function deckPageName(deck: DeckLayout, target?: string) {
  const { layout, step } = pickLayout(deck, target);
  return step === undefined ? layout.name : `${layout.name}@${step + 1}`;
}

/** Every page a report can name, in order: each slide, then each of its steps. */
export const deckPages = (deck: DeckLayout) =>
  deck.slides.flatMap(l => [l.name, ...l.steps.map((_, i) => `${l.name}@${i + 1}`)]);

// --- Drawing -----------------------------------------------------------------------------------

/** Every face a deck's pages draw in: their own and their diagrams'. */
export function deckFaces(layouts: SlideLayout[]): FaceId[] {
  const diagrams = layouts
      .flatMap(l => [l, ...(l.panels ?? []).map(p => p.layout)])
      .flatMap(l => l.blocks.filter(b => b.kind === 'diagram')),
    look = diagrams[0]?.scene.look ?? layouts[0].look,
    code = diagrams.some(d => d.scene.objects.some(o => o.code));
  return drawnFaces(look, code, false, [...new Set(layouts.flatMap(slideFaces))]);
}

/** The faces a slide draws its own text in, for `@font-face` rules. */
export function slideFaces(layout: SlideLayout): FaceId[] {
  const faces = new Set<FaceId>([layout.look.title.face as FaceId, 'sans-400']);
  for (const p of layout.panels ?? []) for (const f of slideFaces(p.layout)) faces.add(f);
  const all = [
    ...(layout.title ? [layout.title.layout] : []),
    ...(layout.subtitle ? [layout.subtitle.layout] : []),
    ...layout.blocks.flatMap(b =>
      b.kind === 'text' ? [b.body, ...(b.heading ? [b.heading] : [])] : [],
    ),
  ];
  for (const b of layout.blocks)
    if (b.kind === 'stat') {
      faces.add(b.value.face);
      all.push(b.label);
    } else if (b.kind === 'quote') {
      faces.add('serif-600');
      all.push(b.text, ...(b.by ? [b.by] : []));
    } else if (b.kind === 'table')
      all.push(...(b.caption ? [b.caption] : []), ...b.rows.flatMap(r => r.cells));
    else if (b.kind === 'image' && b.caption) all.push(b.caption);
  for (const l of all) for (const line of l.lines) for (const r of line.runs) faces.add(r.face);
  return [...faces];
}

/**
 * Which part of a slide to draw. The editor draws a slide's diagram itself, so it draws the page
 * `under` it and the badges and lines from text `over` it; everything else draws the whole slide.
 */
export type SlidePart = 'whole' | 'under' | 'over';

/**
 * The slide as one SVG: the page in the theme's canvas color, the heading, each block, badges,
 * lines from text and the footer. With `step`, it draws that build step or state: hidden content
 * is left out where it stands and the diagram draws in the step's emphasis state, so nothing moves.
 * On a print page, `live` names the panel whose diagram the editor draws: `part` applies to it,
 * and every other panel draws whole under it.
 */
export function slideSvg(
  layout: SlideLayout,
  fontCss = '',
  step?: number,
  href: ImageHref = embedImage,
  part: SlidePart = 'whole',
  live?: string,
): string {
  const { w, h } = layout.page,
    look = layout.look,
    at = step === undefined ? undefined : layout.steps[step],
    out = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" data-slide="${esc(layout.name)}"${at ? ` data-step="${step! + 1}"` : ''} data-theme="${look.theme}">`,
      `<defs><style>${fontCss}text.code-text{font-variant-ligatures:none}</style></defs>`,
      ...(part === 'over' ? [] : [`<rect width="${w}" height="${h}" fill="${look.canvas}"/>`]),
    ];
  const ink = drawSlide(layout, out, at, href, part);
  // A print page: the rule under its title band, then each panel where the flow put it.
  if (layout.band && part !== 'over')
    out.push(
      `<rect x="${round(layout.frame.x)}" y="${round(layout.band.rule)}" width="${round(layout.frame.w)}" height="${round(Math.max(1.5, 3 * pageScale(layout.page)))}" fill="${ink.rule}" data-band=""/>`,
    );
  for (const p of layout.panels ?? []) {
    const mine =
      live === undefined || p.layout.name === live ? part : part === 'over' ? null : 'whole';
    if (!mine) continue;
    out.push(`<g data-panel="${esc(p.layout.name)}">`);
    drawSlide(p.layout, out, undefined, href, mine);
    out.push('</g>');
  }
  if (layout.footer && part !== 'over')
    out.push(
      `<text x="${round(layout.footer.x)}" y="${round(layout.footer.y)}" dominant-baseline="central" ${fontAttrs('sans-400', layout.footer.size)} fill="${ink.muted}" data-footer="">${esc(layout.footer.text)}</text>`,
    );
  out.push('</svg>\n');
  return out.join('\n');
}

/**
 * A slide's content, or a panel's, onto `out`: a bleed picture, the heading, each block, the lines
 * from text and the badges. Returns the inks it drew in.
 */
function drawSlide(
  layout: SlideLayout,
  out: string[],
  at: Step | undefined,
  href: ImageHref,
  part: SlidePart = 'whole',
) {
  const h = layout.page.h,
    w = layout.page.w,
    look = layout.look,
    sc = layout.scrim,
    // On a bleed image's scrim every word draws in the scrim's ink, held to it at its lightest.
    canvas = sc ? scrimBackdrop(sc) : look.canvas,
    refInk = (id: string) =>
      layout.refs.get(id) ?? { text: look.text, fill: look.muted, on: look.canvas },
    ink: Inks = {
      text: sc?.ink ?? look.text,
      muted: sc?.ink ?? look.muted,
      link: linkInk(look, canvas),
      code: swatchFor(look, 'slate', look.dark ? 800 : 100, 'group').fill,
      ref: refInk,
      canvas,
      accent: swatchFor(look, 'secondary', look.dark ? 400 : 600).fill,
      rule: swatchFor(look, 'slate', look.dark ? 700 : 200).fill,
    };
  const uid = (id: string) => `${layout.name}-${id}`.replace(/[^A-Za-z0-9_-]/g, '-');
  // A bleed image fills the page behind everything, under its scrim.
  const bleed = layout.blocks.find(
    (b): b is PlacedImage => b.kind === 'image' && b.fit === 'bleed',
  );
  const page = part !== 'over',
    marks = part !== 'under';
  if (page && bleed && !at?.hiddenBlocks.has(bleed.id)) {
    out.push(imageSvg(bleed, look, ink, href, uid(bleed.id)));
    if (sc) {
      const id = `scrim-${uid(bleed.id)}`,
        y = Math.max(0, sc.top - sc.fade),
        span = h - y;
      out.push(
        `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sc.color}" stop-opacity="0"/><stop offset="${round(span ? (sc.top - y) / span : 0)}" stop-color="${sc.color}" stop-opacity="${sc.alpha}"/><stop offset="1" stop-color="${sc.color}" stop-opacity="${sc.alpha}"/></linearGradient>`,
        `<rect x="0" y="${round(y)}" width="${w}" height="${round(span)}" fill="url(#${id})" data-scrim=""/>`,
      );
    }
    // Its caption sits in the bottom margin, right, where a footer leaves room.
    const caption = layout.slide.blocks.find(
      (x): x is ImageBlock => x.kind === 'image' && x.id === bleed.id,
    )?.caption;
    if (caption)
      out.push(
        `<text x="${round(layout.frame.x + layout.frame.w)}" y="${round((layout.frame.y + layout.frame.h + h) / 2)}" dominant-baseline="central" text-anchor="end" ${fontAttrs('sans-400', layout.type.floor)} fill="${ink.muted}">${esc(caption)}</text>`,
      );
  }
  // A title slide, and a print page's title band, carry a short bar in the theme's second color
  // above the title.
  if (
    page &&
    layout.title &&
    (layout.arrangement === 'title' || layout.band) &&
    !bleed &&
    !layout.flow
  ) {
    const s = pageScale(layout.page);
    out.push(
      `<rect x="${round(layout.title.x)}" y="${round(layout.title.y - 44 * s)}" width="${round(80 * s)}" height="${round(8 * s)}" rx="${round(2 * s)}" fill="${ink.accent}"/>`,
    );
  }
  if (page && layout.title)
    out.push(proseSvg(layout.title.layout, layout.title.x, layout.title.y, ink));
  if (page && layout.subtitle)
    out.push(
      proseSvg(layout.subtitle.layout, layout.subtitle.x, layout.subtitle.y, {
        ...ink,
        text: ink.muted,
      }),
    );
  // What this step shows: references in shown text draw their badges on the diagram.
  const shown = (block: string, item: number) =>
    !at?.hiddenBlocks.has(block) && !at?.hidden.get(block)?.has(item);
  const fadeText = (block: string, item: number) =>
    at?.rest === 'dim' && !!at.textFocus && !at.textFocus.get(block)?.has(item);
  const visibleRefs = new Set<string>();
  for (const b of layout.blocks) {
    if (b === bleed || at?.hiddenBlocks.has(b.id)) continue;
    if (b.kind === 'text')
      for (const line of b.body.lines)
        if (shown(b.id, line.item))
          for (const r of line.runs) if (r.mark === 'badge' && r.ref) visibleRefs.add(r.ref);
    if (!page) continue;
    if (b.kind === 'diagram') {
      if (part === 'whole')
        out.push(`<g data-block="${esc(b.id)}">${at ? stepDrawing(b, at) : b.svg}</g>`);
      if (b.locator && b.drawn.map)
        out.push(locatorSvg(b, mapSpot(layout, b), look, layout.slide.view));
      continue;
    }
    if (b.kind !== 'text') {
      // A state that names blocks fades the rest, as it fades text lines.
      const faded = at?.rest === 'dim' && !!at.textFocus && !at.blockFocus?.has(b.id);
      out.push(
        `<g data-block="${esc(b.id)}"${faded ? ` opacity="${CONTEXT_FADE}"` : ''}>`,
        b.kind === 'stat'
          ? statSvg(b, look, ink)
          : b.kind === 'quote'
            ? quoteSvg(b, ink)
            : b.kind === 'table'
              ? tableSvg(b, ink)
              : imageSvg(b, look, ink, href, uid(b.id)),
        '</g>',
      );
      continue;
    }
    out.push(`<g data-block="${esc(b.id)}">`);
    if (b.card)
      out.push(
        `<rect x="${round(b.x)}" y="${round(b.y)}" width="${round(b.w)}" height="${round(b.h)}" rx="${round(look.radius * 2)}" fill="${b.card.fill}" stroke="${b.card.stroke}" stroke-width="1.5"/>`,
      );
    if (b.heading)
      out.push(
        proseSvg(b.heading, b.x + b.pad, b.y + b.pad, { ...ink, text: b.card?.ink ?? ink.text }),
      );
    out.push(
      proseSvg(
        b.body,
        b.x + b.pad,
        b.y + b.bodyY,
        b.card ? { ...ink, text: look.text, muted: look.muted } : ink,
        {
          hidden: i => !shown(b.id, i),
          faded: i => fadeText(b.id, i),
          fade: CONTEXT_FADE,
        },
      ),
      '</g>',
    );
  }
  const s = pageScale(layout.page),
    stroke = round(Math.max(1.5, 2 * s));
  for (const l of marks ? layout.links : []) {
    if (!shown(l.block, l.item ?? -1) || at?.hiddenBlocks.has(`${layout.slide.id}.diagram`))
      continue;
    const a = l.head,
      len = 14 * s,
      wing = (sign: number) => ({
        x: a.x - len * Math.cos(a.angle) + sign * len * 0.45 * Math.sin(a.angle),
        y: a.y - len * Math.sin(a.angle) - sign * len * 0.45 * Math.cos(a.angle),
      }),
      [p, q] = [wing(1), wing(-1)];
    out.push(
      `<g data-link="${esc(l.id)}"${fadeText(l.block, l.item ?? -1) ? ` opacity="${CONTEXT_FADE}"` : ''}>`,
      `<path d="${l.path}" fill="none" stroke="${look.connection}" stroke-width="${stroke}"${l.dashed ? ` stroke-dasharray="${round(8 * s)} ${round(6 * s)}"` : ''}/>`,
      `<path d="M${round(p.x)},${round(p.y)} L${round(a.x)},${round(a.y)} L${round(q.x)},${round(q.y)} Z" fill="${look.connection}"/>`,
    );
    if (l.label)
      out.push(
        `<rect x="${round(l.label.x - l.label.w / 2)}" y="${round(l.label.y - layout.type.floor * 0.7)}" width="${round(l.label.w)}" height="${round(layout.type.floor * 1.4)}" fill="${look.canvas}"/>`,
        `<text x="${round(l.label.x)}" y="${round(l.label.y)}" dominant-baseline="central" text-anchor="middle" ${fontAttrs('sans-400', layout.type.floor)} fill="${look.muted}">${esc(l.label.text)}</text>`,
      );
    out.push('</g>');
  }
  // A referenced object carries its phrase's badge once the phrase is on the slide.
  for (const m of marks ? layout.marks : []) {
    const ref = layout.refs.get(m.id);
    if (!ref || (at && !visibleRefs.has(m.id))) continue;
    out.push(badgeAt(m.x, m.y, ref.n, layout.type.badge, ref, look.canvas));
  }
  return ink;
}

/**
 * `map=on`: the whole model in a small card, group outlines only and no labels, with what this
 * view draws filled in the theme's second color.
 */
/**
 * Where the locator draws on the page: the bottom right corner of the space under the title when
 * the diagram is the slide's only block and no box comes near it there, so every slide's locator
 * sits in one spot. Otherwise the place the fit search kept for it beside the drawing.
 */
function mapSpot(l: SlideLayout, p: PlacedDiagram): Rect {
  const r = p.drawn.map!,
    k = p.scale ?? 1,
    own = { ...toPage(p, r.x, r.y), w: r.w * k, h: r.h * k };
  if (l.blocks.length !== 1 || k < 1) return own;
  const spot = {
      x: l.region.x + l.region.w - r.w,
      y: l.region.y + l.region.h - r.h,
      w: r.w,
      h: r.h,
    },
    pad = p.label * 0.8;
  const clear = p.scene.objects.every(o => {
    const { x, y } = toPage(p, o.x, o.y);
    return (
      x > spot.x + spot.w + pad ||
      x + o.w * k < spot.x - pad ||
      y > spot.y + spot.h + pad ||
      y + o.h * k < spot.y - pad
    );
  });
  return clear ? spot : own;
}

function locatorSvg(p: PlacedDiagram, r: Rect, look: ResolvedAppearance, view?: View) {
  const m = p.locator!,
    x0 = r.x,
    y0 = r.y,
    pad = Math.min(r.w, r.h) * 0.1,
    k = Math.min((r.w - 2 * pad) / m.box.w, (r.h - 2 * pad) / m.box.h),
    ox = x0 + (r.w - m.box.w * k) / 2,
    oy = y0 + (r.h - m.box.h * k) / 2,
    accent = swatchFor(look, 'secondary', look.dark ? 400 : 500).fill,
    line = swatchFor(look, 'slate', look.dark ? 600 : 300).fill,
    covers = view?.covers ?? new Set<string>(),
    grouped = m.objects.some(o => o.type === 'group'),
    rect = (q: Rect, attrs: string) =>
      `<rect x="${round(ox + (q.x - m.box.x) * k)}" y="${round(oy + (q.y - m.box.y) * k)}" width="${round(Math.max(1, q.w * k))}" height="${round(Math.max(1, q.h * k))}" rx="${round(Math.min(3, q.h * k * 0.2))}" ${attrs}/>`;
  const out = [
    `<g data-map="">`,
    `<rect x="${round(x0)}" y="${round(y0)}" width="${round(r.w)}" height="${round(r.h)}" rx="${round(pad * 0.6)}" fill="${look.canvas}" stroke="${line}" stroke-width="1.5"/>`,
  ];
  for (const o of m.objects) {
    const on = covers.has(o.id);
    if (o.type === 'group')
      out.push(
        rect(
          o.rect,
          on
            ? `fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-width="1.5"`
            : `fill="none" stroke="${line}" stroke-width="1.2"`,
        ),
      );
    else if (on) out.push(rect(o.rect, `fill="${accent}"`));
    // A node outside every group shows where the model's loose ends are, faintly.
    else if (!grouped || o.parent === 'root')
      out.push(rect(o.rect, `fill="none" stroke="${line}" stroke-width="1"`));
  }
  out.push('</g>');
  return out.join('');
}

/** The diagram drawn in a step's emphasis state, by `withState`, at the same place and size. */
function stepDrawing(b: PlacedDiagram, step: Step) {
  if (!ownFocus(step)) return b.svg;
  const focused = stepDoc(b.drawn.doc!, b.drawn.view, b.drawn.steps ?? [], step);
  return nested(
    dropCanvas(renderSvg(focused, { idPrefix: b.drawn.prefix })),
    b.drawn,
    b.x,
    b.y,
    b.scale,
  );
}

/** The slide `id` names, or the first; throws when there is none by that id. */
export function pickSlide(deck: Deck, id?: string) {
  if (!id) return deck.slides[0];
  const slide = deck.slides.find(x => x.id === id);
  if (!slide)
    throw new DslError(`No slide ${id}. Slides: ${deck.slides.map(x => x.id).join(', ')}.`);
  return slide;
}
