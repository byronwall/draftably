/**
 * Print pages: a poster's panels flow down its columns, and a document's sections flow over its
 * pages. Each panel is a slide laid out by `layoutSlide` in a frame as wide as its columns, with
 * blocks from the top, so its height is what its content needs. The poster takes the largest body
 * step at which the balanced columns fit the page, down to its floor; the document keeps one body
 * and breaks between blocks, top-level points or table rows. One page is one `SlideLayout` whose
 * `panels` hold the panels' own layouts, so SVG, PNG, PDF, the sheet and `outline` read one result.
 */
import type { Diagnostic } from './compile';
import { DslError } from './syntax';
import { resolveAppearance } from '../model/appearance';
import type { FaceId } from '../model/fonts';
import { layoutProse, type ProseItem } from '../model/prose';
import type { Rect } from '../model/types';
import { KINDS, kindOf, PX_PER_MM } from './pages';
import {
  expandFooter,
  fitFooter,
  fitPlaced,
  floorStep,
  footerLong,
  layoutSlide,
  once,
  pageScale,
  pointNotes,
  pointsOf,
  sourceNotes,
  spacing,
  typeScale,
  type Block,
  type Deck,
  type DeckLayout,
  type DiagramBlock,
  type PlacedPanel,
  type Slide,
  type SlideLayout,
} from './slides';

/** Most pages a document runs to. */
const MAX_DOC_PAGES = 200;
/** A document's margin on every side. */
const DOC_MARGIN = 20 * PX_PER_MM;

export function layoutFlow(deck: Deck): Promise<DeckLayout> {
  return kindOf(deck.page) === 'poster' ? layoutPoster(deck) : layoutDocument(deck);
}

/** The page's title band: the deck's title at the cover size, and its subtitle lines under it. */
function bandOf(deck: Deck, width: number, b: number) {
  const look = resolveAppearance(deck.appearance),
    t = typeScale(deck.page, b),
    s = pageScale(deck.page),
    para = (text: string): ProseItem => ({ kind: 'para', level: 0, spans: [{ text }], line: 0 }),
    title = deck.title
      ? layoutProse([{ ...para(deck.title), kind: 'heading' }], width, {
          size: t.body,
          heading: t.cover,
          tight: true,
          headingFace: look.title.face as FaceId,
        })
      : undefined,
    sub = deck.subtitles?.length
      ? layoutProse(deck.subtitles.map(para), width, {
          size: t.coverSub,
          heading: t.heading,
          tight: true,
        })
      : undefined,
    titleH = title ? title.h - t.body * 0.15 : 0,
    gap = title && sub ? 28 * s : 0;
  return { title, sub, titleH, gap, h: titleH + gap + (sub?.h ?? 0) };
}

/** Each panel with a `compare` diagram, drawn as one merged drawing: kept, so its fit search is. */
const mergedPanels = new WeakMap<Slide, Slide>();

/**
 * The panel with its `compare` diagram drawn merged, as the editor's canvas shows it; undefined
 * when it has none, or when the `compare` line names its arrangement.
 */
function mergedOf(slide: Slide): Slide | undefined {
  const d = slide.blocks.find((x): x is DiagramBlock => x.kind === 'diagram'),
    compare = d?.model.appearance.compare;
  if (!d || !compare || compare.direction) return undefined;
  if (!mergedPanels.has(slide)) {
    const { compare: _, ...appearance } = d.model.appearance;
    const block: DiagramBlock = { ...d, model: { ...d.model, appearance } };
    mergedPanels.set(slide, { ...slide, blocks: slide.blocks.map(x => (x === d ? block : x)) });
  }
  return mergedPanels.get(slide);
}

const labelOf = (l: SlideLayout) => l.blocks.find(p => p.kind === 'diagram')?.label ?? 0;

/**
 * A panel laid out at body step `b` in `frame`: as wide as its columns, as tall as the page lets.
 * A `compare` diagram draws Before and After side by side only when they fit at the label size of
 * the merged drawing; otherwise it draws merged, so the panel prints what the editor shows.
 */
async function panelAt(deck: Deck, slide: Slide, b: number, frame: Rect, name = slide.id) {
  const at = { ...deck, page: { ...deck.page, frame } },
    merged = mergedOf(slide);
  let l = await layoutSlide(at, slide, b, name);
  if (merged) {
    const m = await layoutSlide(at, merged, b, name),
      [side, one] = [labelOf(l), labelOf(m)];
    if (overflows(l) || side < one - 0.01) {
      l = m;
      l.diagnostics.push({
        level: 'info',
        code: 'compare-merged',
        message: `Panel ${name}: Before and After draw as one drawing with change marks, as the editor shows it. Side by side, its labels would draw at ${Math.round(side)} px, not ${Math.round(one)} px. To set them side by side, widen the panel (span=2) or write compare … direction=right.`,
        line: slide.line,
        ids: [slide.id],
      });
    }
  }
  // A drawing never draws outside its panel: one too large for it is drawn smaller (#1033).
  const k = fitPlaced(l, frame),
    block = l.slide.blocks.find(x => x.kind === 'diagram');
  l.diagnostics = l.diagnostics.map(d => ({
    ...d,
    message:
      d.message.replace(/^Slide /, 'Panel ') +
      (k < 1 &&
      block &&
      d.ids.includes(block.id) &&
      (d.code === 'crowded-view' || d.code === 'overflow')
        ? ` It draws at ${Math.round(k * 100)}% to stay inside its panel: labels ${Math.round(labelOf(l) * k * 10) / 10} px, under the ${Math.round(typeScale(deck.page, b).label)} px floor.`
        : ''),
  }));
  return l;
}

/** How tall a panel draws: from its frame's top to the foot of its last block or heading. */
function heightOf(l: SlideLayout) {
  const bottom = Math.max(
    l.frame.y,
    l.title ? l.title.y + l.title.layout.h : 0,
    l.subtitle ? l.subtitle.y + l.subtitle.layout.h : 0,
    ...l.blocks.map(b => b.y + b.h),
  );
  return bottom - l.frame.y;
}

const overflows = (l: SlideLayout) =>
  l.diagnostics.some(d => d.code === 'overflow' || d.code === 'crowded-view');

/** Notes on a placed panel: its own, and its title and points. */
const panelNotes = (l: SlideLayout) => [
  ...l.diagnostics,
  ...pointNotes(l).map(d => ({ ...d, message: d.message.replace(/^Slide /, 'Panel ') })),
];

/** The page as one layout: its band, footer and panels. */
function pageOf(
  deck: Deck,
  n: number,
  b: number,
  frame: Rect,
  region: Rect,
  panels: PlacedPanel[],
  band?: { layout: ReturnType<typeof bandOf>; rule: number },
): SlideLayout {
  const id = `p${n}`,
    work = panels.reduce(
      (w, p) => ({
        compiles: w.compiles + p.layout.work.compiles,
        routed: w.routed + p.layout.work.routed,
      }),
      { compiles: 0, routed: 0 },
    );
  return {
    id,
    name: id,
    slide: {
      id,
      title: deck.title ?? '',
      blocks: [],
      say: [],
      states: [],
      links: [],
      parts: { shared: [], shown: [], own: [] },
      line: deck.page.line,
    },
    page: { w: deck.page.w, h: deck.page.h, kind: kindOf(deck.page) },
    look: resolveAppearance(deck.appearance),
    type: typeScale(deck.page, b),
    frame,
    region,
    ...(band?.layout.title ? { title: { layout: band.layout.title, x: frame.x, y: frame.y } } : {}),
    ...(band?.layout.sub
      ? {
          subtitle: {
            layout: band.layout.sub,
            x: frame.x,
            y: frame.y + band.layout.titleH + band.layout.gap,
          },
        }
      : {}),
    blocks: [],
    arrangement: 'column',
    tight: false,
    work,
    diagnostics: [],
    steps: [],
    refs: new Map(),
    marks: [],
    links: [],
    panels,
    ...(band ? { band: { rule: band.rule } } : {}),
  };
}

/**
 * The footer on each page, at the floor size, in the bottom margin's top, cut with an ellipsis to
 * the frame's width; `footer-long` when any is cut.
 */
function footers(deck: Deck, pages: SlideLayout[], b: number): Diagnostic[] {
  if (!deck.page.footer) return [];
  const t = typeScale(deck.page, b);
  let cut = 0;
  pages.forEach((l, i) => {
    const text = fitFooter(
      expandFooter(deck.page.footer!, deck.title, i + 1, pages.length),
      l.frame.w,
      t.floor,
    );
    if (text.cut) cut++;
    l.footer = {
      text: text.text,
      x: l.frame.x,
      y: l.frame.y + l.frame.h - t.floor * 0.7,
      size: t.floor,
    };
  });
  return cut ? [footerLong(deck.page, cut, 'page')] : [];
}

/** Room a footer takes at the foot of the frame. */
const footRoom = (deck: Deck, b: number, gap: number) =>
  deck.page.footer ? typeScale(deck.page, b).floor * 1.4 + gap : 0;

// --- Poster -------------------------------------------------------------------------------------

/**
 * Heights cut in order into at most `c` runs, each run a column, so the tallest column is as short
 * as it can be. Returns each column's indices into `hs`, and its height with `gap` between panels.
 */
export function balance(hs: number[], c: number, gap: number) {
  const m = hs.length,
    k = Math.min(c, m);
  if (!m) return { cols: [] as number[][], h: 0 };
  const pre = [0];
  for (const h of hs) pre.push(pre.at(-1)! + h);
  const run = (i: number, j: number) => pre[j] - pre[i] + gap * (j - i - 1);
  // best[q][j]: the tallest column when the first j heights fill q columns.
  const best = [Array.from({ length: m + 1 }, (_, j) => (j ? Infinity : 0))],
    cut: number[][] = [[]];
  for (let q = 1; q <= k; q++) {
    best.push(Array(m + 1).fill(Infinity));
    cut.push(Array(m + 1).fill(0));
    for (let j = q; j <= m; j++)
      for (let i = q - 1; i < j; i++) {
        const v = Math.max(best[q - 1][i], run(i, j));
        if (v < best[q][j] - 1e-9) {
          best[q][j] = v;
          cut[q][j] = i;
        }
      }
  }
  const cols: number[][] = [];
  for (let q = k, j = m; q > 0; q--) {
    const i = cut[q][j];
    cols.unshift(Array.from({ length: j - i }, (_, x) => i + x));
    j = i;
  }
  return { cols, h: best[k][m] };
}

/** One band of a poster: columns of panels, each column a run from its first column. */
interface Band {
  h: number;
  cols: Array<{ col: number; span: number; items: number[] }>;
}

interface Plan {
  h: number;
  holes: number;
  bands: Band[];
}

/**
 * The poster's panels in bands, top to bottom, in source order. A band is a run of panels balanced
 * across the columns, or a panel with `span=` and the panels just before it (in the columns to its
 * left) and just after it (to its right). The plan is the one with the least height, or with
 * `holes` first, the fewest empty columns. Bounded: panels at most `MAX_PANELS`, columns at most 6.
 */
function plan(
  items: Array<{ h: number; span: number }>,
  n: number,
  gap: number,
  holesFirst: boolean,
) {
  const count = items.length,
    memo: Array<Plan | undefined> = [];
  // Ties go to fewer bands, so panels read down whole columns rather than across in rows.
  const keys = (p: Plan) =>
      holesFirst ? [p.holes, p.h, p.bands.length] : [p.h, p.holes, p.bands.length],
    better = (a: Plan, b: Plan | undefined) => {
      if (!b) return true;
      const x = keys(a),
        y = keys(b),
        k = x.findIndex((v, i) => Math.abs(v - y[i]) > 1e-6);
      return k >= 0 && x[k] < y[k];
    };
  const from = (i: number): Plan => {
    if (i >= count) return { h: 0, holes: 0, bands: [] };
    if (memo[i]) return memo[i]!;
    let top: Plan | undefined;
    const add = (band: Band, holes: number, next: number) => {
      const rest = from(next),
        p = {
          h: band.h + (next < count ? gap + rest.h : 0),
          holes: holes + rest.holes,
          bands: [band, ...rest.bands],
        };
      if (better(p, top)) top = p;
    };
    let s = i;
    while (s < count && items[s].span <= 1) s++;
    const hs = (a: number, b: number) => items.slice(a, b).map(x => x.h);
    // A run of plain panels in all the columns.
    for (let j = i + 1; j <= s; j++) {
      const b = balance(hs(i, j), n, gap);
      add(
        { h: b.h, cols: b.cols.map((c, k) => ({ col: k, span: 1, items: c.map(x => x + i) })) },
        n - b.cols.length,
        j,
      );
    }
    // The spanning panel, with the plain panels before it on its left and after it on its right.
    if (s < count) {
      const k = items[s].span,
        free = n - k,
        left = s - i;
      let end = s + 1;
      while (end < count && items[end].span <= 1) end++;
      if (!(left > 0 && free === 0))
        for (let a = left ? 1 : 0; a <= (left ? free : 0); a++)
          for (let r = 0; r <= end - s - 1; r++) {
            const bcols = free - a;
            if (r > 0 && bcols === 0) break;
            const lb = balance(hs(i, s), a, gap),
              rb = balance(hs(s + 1, s + 1 + r), bcols, gap),
              cols = [
                ...lb.cols.map((c, q) => ({ col: q, span: 1, items: c.map(x => x + i) })),
                { col: a, span: k, items: [s] },
                ...rb.cols.map((c, q) => ({
                  col: a + k + q,
                  span: 1,
                  items: c.map(x => x + s + 1),
                })),
              ];
            add(
              { h: Math.max(items[s].h, lb.h, rb.h), cols },
              a - lb.cols.length + (bcols - rb.cols.length),
              s + 1 + r,
            );
          }
    }
    memo[i] = top!;
    return top!;
  };
  return from(0);
}

async function layoutPoster(deck: Deck): Promise<DeckLayout> {
  const page = deck.page,
    n = page.columns ?? 1,
    s = pageScale(page),
    sp = spacing(s, false),
    gap = sp.column,
    frame = { x: sp.margin, y: sp.margin, w: page.w - 2 * sp.margin, h: page.h - 2 * sp.margin },
    colW = (frame.w - gap * (n - 1)) / n,
    widthOf = (k: number) => colW * k + gap * (k - 1),
    floor = floorStep(page),
    kind = KINDS.poster;
  const at = (b: number) => {
    const band = bandOf(deck, frame.w, b),
      rule = band.h ? frame.y + band.h + gap * 0.75 : undefined,
      top = rule === undefined ? frame.y : rule + gap * 0.75,
      bottom = frame.y + frame.h - footRoom(deck, b, gap);
    return { band, rule, top, avail: bottom - top };
  };
  const spans = deck.slides.map(x => Math.min(n, x.span ?? 1));
  /** Every panel at body `b`, at the left of the page: its height and whether it fits. */
  const measure = async (b: number) => {
    const { top, avail } = at(b),
      laid: SlideLayout[] = [];
    for (const [i, slide] of deck.slides.entries())
      laid.push(
        await panelAt(deck, slide, b, { x: frame.x, y: top, w: widthOf(spans[i]), h: avail }),
      );
    const items = laid.map((l, i) => ({ h: heightOf(l), span: spans[i] })),
      tallest = plan(items, n, gap, false),
      neat = plan(items, n, gap, true);
    return {
      laid,
      items,
      plan: neat.h <= avail + 0.5 ? neat : tallest,
      fits: !laid.some(overflows) && tallest.h <= avail + 0.5,
    };
  };
  // The largest body at which every panel fits its columns and the columns fit the page.
  let b = kind.body.most,
    m = await measure(b);
  while (!m.fits && b > floor) m = await measure(--b);
  const { band, rule, top, avail } = at(b),
    diagnostics: Diagnostic[] = [];
  if (!m.fits && m.plan.h > avail + 0.5) {
    const t = typeScale(page, b),
      tall = m.items
        .map((x, i) => ({ id: deck.slides[i].id, h: x.h }))
        .sort((p, q) => q.h - p.h)
        .slice(0, 3);
    diagnostics.push({
      level: 'error',
      code: 'overflow',
      message: `Poster: the panels need ${Math.ceil(m.plan.h)} px of height at the floor (body ${Math.round(t.body)} px, ${Math.round(t.body * 0.75)} pt), and the page has ${Math.floor(avail)} px under the title. The tallest panels are ${tall.map(x => `${x.id} (${Math.round(x.h)} px)`).join(', ')}: cut ${Math.ceil(m.plan.h - avail)} px from them (a block or bullets), or move a panel to a handout.`,
      line: page.line,
      ids: tall.map(x => x.id),
    });
  }
  // Each panel laid out again where the plan puts it.
  const panels: PlacedPanel[] = [];
  let y = top;
  for (const bandPlan of m.plan.bands) {
    for (const c of bandPlan.cols) {
      let cy = y;
      for (const i of c.items) {
        const x = frame.x + c.col * (colW + gap),
          w = widthOf(c.span),
          l = await panelAt(deck, deck.slides[i], b, { x, y: cy, w, h: avail }),
          h = heightOf(l);
        panels.push({ layout: l, x, y: cy, w, h, column: c.col, span: c.span });
        cy += h + gap;
      }
    }
    y += bandPlan.h + gap;
  }
  // Panels in source order, so `outline` and the PDF read them as the file does.
  panels.sort(
    (p, q) =>
      deck.slides.findIndex(x => x.id === p.layout.id) -
      deck.slides.findIndex(x => x.id === q.layout.id),
  );
  for (const p of panels) diagnostics.push(...panelNotes(p.layout));
  const l = pageOf(
    deck,
    1,
    b,
    frame,
    { x: frame.x, y: top, w: frame.w, h: avail },
    panels,
    rule === undefined ? undefined : { layout: band, rule },
  );
  diagnostics.push(...footers(deck, [l], b), ...sourceNotes(deck));
  return { deck, body: b, slides: [l], diagnostics: once(diagnostics) };
}

// --- Document -----------------------------------------------------------------------------------

/** What a section can break between: a top-level point, a table row, a stat row, a block. */
interface Unit {
  picks: Array<{ block: Block; items: number[] }>;
}

function unitsOf(slide: Slide): Unit[] {
  const out: Unit[] = [];
  let stats: Unit['picks'] = [];
  const flush = () => {
    if (stats.length) out.push({ picks: stats });
    stats = [];
  };
  for (const block of slide.blocks) {
    if (block.kind === 'stat') {
      stats.push({ block, items: [0] });
      continue;
    }
    flush();
    if (block.kind === 'table')
      out.push(...block.rows.map((_, i) => ({ picks: [{ block, items: [i] }] })));
    else if (block.kind === 'text') {
      const { lead, points } = pointsOf(block.items);
      if (!points.length) out.push({ picks: [{ block, items: block.items.map((_, i) => i) }] });
      else {
        points[0].unshift(...lead);
        out.push(...points.map(items => ({ picks: [{ block, items }] })));
      }
    } else out.push({ picks: [{ block, items: [0] }] });
  }
  flush();
  return out;
}

/** A section's units as a slide: its heading only with its first unit. */
function partOf(slide: Slide, units: Unit[], first: boolean): Slide {
  const picks = units.flatMap(u => u.picks);
  const blocks = slide.blocks.flatMap((block): Block[] => {
    const items = picks
      .filter(p => p.block === block)
      .flatMap(p => p.items)
      .sort((a, b) => a - b);
    if (!items.length) return [];
    if (block.kind === 'text')
      return [
        {
          ...block,
          items: items.map(i => block.items[i]),
          heading: items[0] === 0 ? block.heading : undefined,
        },
      ];
    if (block.kind === 'table')
      return [
        {
          ...block,
          rows: items.map(i => block.rows[i]),
          caption: items[0] === 0 ? block.caption : undefined,
        },
      ];
    return [block];
  });
  return {
    ...slide,
    title: first ? slide.title : '',
    subtitle: first ? slide.subtitle : undefined,
    blocks,
  };
}

/**
 * The nearest unit at or before `end - 1`, from `start`, that opens with a heading: the section's
 * title on its first unit, or a text block's heading on the block's first unit.
 */
function headingAt(slide: Slide, units: Unit[], start: number, end: number) {
  for (let i = end - 1; i >= start; i--) {
    const { block, items } = units[i].picks[0];
    if (i === 0 && slide.title) return i;
    if (block.kind === 'text' && block.heading !== undefined && items[0] === 0) return i;
  }
  return undefined;
}

async function layoutDocument(deck: Deck): Promise<DeckLayout> {
  const page = deck.page,
    s = pageScale(page),
    gap = spacing(s, false).column,
    b = KINDS.document.body.most,
    frame = {
      x: DOC_MARGIN,
      y: DOC_MARGIN,
      w: page.w - 2 * DOC_MARGIN,
      h: page.h - 2 * DOC_MARGIN,
    },
    band = bandOf(deck, frame.w, b),
    rule = band.h ? frame.y + band.h + gap * 0.75 : undefined,
    bottom = frame.y + frame.h - footRoom(deck, b, gap),
    // Every part is laid out against a whole page's height, so where it lands on a page does not
    // change how it is drawn.
    full = bottom - frame.y,
    pages: Array<{ top: number; panels: PlacedPanel[] }> = [
      { top: rule === undefined ? frame.y : rule + gap * 0.75, panels: [] },
    ],
    diagnostics: Diagnostic[] = [];
  let y = pages[0].top;
  const turn = () => {
    if (pages.length >= MAX_DOC_PAGES)
      throw new DslError(`Limit: ${MAX_DOC_PAGES} pages in a document. Split the file.`, page.line);
    pages.push({ top: frame.y, panels: [] });
    y = frame.y;
  };
  const place = (l: SlideLayout) => {
    const h = heightOf(l);
    pages.at(-1)!.panels.push({ layout: l, x: frame.x, y, w: frame.w, h, column: 0, span: 1 });
    y += h + gap;
  };
  // The top of a fresh page: page 1 starts under its title band, so it has less room.
  const fresh = () => y <= frame.y + 0.5;
  for (const slide of deck.slides) {
    const units = unitsOf(slide);
    let start = 0,
      part = 1;
    const name = () => (part === 1 ? slide.id : `${slide.id}~${part}`),
      lay = (k: number, h = full) =>
        panelAt(
          deck,
          units.length ? partOf(slide, units.slice(start, start + k), start === 0) : slide,
          b,
          { x: frame.x, y, w: frame.w, h },
          name(),
        );
    for (;;) {
      const left = Math.max(1, units.length - start),
        room = bottom - y + 0.5,
        whole = await lay(left);
      if (heightOf(whole) <= room) {
        place(whole);
        break;
      }
      // The whole section in the room left: the ladder may set a diagram beside its text.
      if (!fresh()) {
        const snug = await lay(left, bottom - y);
        if (!overflows(snug) && heightOf(snug) <= room) {
          place(snug);
          break;
        }
      }
      // The most units that fit what is left of the page: heights grow with the units.
      let lo = 0,
        hi = left - 1,
        fit: SlideLayout | undefined;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2),
          l = await lay(mid);
        if (heightOf(l) <= room) {
          lo = mid;
          fit = l;
        } else hi = mid - 1;
      }
      // A diagram keeps its heading (#1030): a cut just before a diagram moves back to the
      // section title or the text heading above it, so both open the next part together. When
      // that leaves nothing here, the rest of the section starts a fresh page instead.
      if (lo > 0 && units[start + lo]?.picks[0].block.kind === 'diagram') {
        const head = headingAt(slide, units, start, start + lo);
        if (head === start && !fresh()) {
          turn();
          continue;
        }
        if (head !== undefined && head > start) {
          lo = head - start;
          fit = undefined;
        }
      }
      if (lo > 0) {
        fit ??= await lay(lo);
        place(fit);
        start += lo;
        part++;
        turn();
        continue;
      }
      // Nothing fits the room left, but a fresh page has more: go on there.
      if (!fresh()) {
        turn();
        continue;
      }
      // One unit taller than a page: it goes alone, and its layout reports the overflow.
      const one = await lay(1);
      place(one);
      start += 1;
      part++;
      if (start >= units.length) break;
      turn();
    }
  }
  if (deck.strict && pages.length > 1)
    diagnostics.push({
      level: 'error',
      code: 'overflow',
      message: `The document runs to ${pages.length} pages, and fit=strict keeps it to one. Cut sections, or drop config fit=strict.`,
      line: page.line,
      ids: [],
    });
  const laid = pages.map((p, i) =>
    pageOf(
      deck,
      i + 1,
      b,
      frame,
      { x: frame.x, y: p.top, w: frame.w, h: bottom - p.top },
      p.panels,
      i === 0 && rule !== undefined ? { layout: band, rule } : undefined,
    ),
  );
  diagnostics.push(...footers(deck, laid, b));
  for (const p of pages) for (const q of p.panels) diagnostics.push(...panelNotes(q.layout));
  // A part that ends past the foot of its page: one unit, a paragraph or a box, taller than a
  // page, or than the room under the title band.
  for (const [i, p] of pages.entries())
    for (const q of p.panels)
      if (q.y + q.h > bottom + 0.5 && !q.layout.diagnostics.some(d => d.code === 'overflow'))
        diagnostics.push({
          level: 'warning',
          code: 'overflow',
          message: `Panel ${q.layout.name}: it runs ${Math.ceil(q.y + q.h - bottom)} px past the foot of page ${i + 1}, and one paragraph or box cannot break. Split the paragraph, make the list into bullets, or cut it.`,
          line: q.layout.slide.line,
          ids: [q.layout.id],
        });
  diagnostics.push(...sourceNotes(deck));
  return { deck, body: b, slides: laid, diagnostics: once(diagnostics) };
}
