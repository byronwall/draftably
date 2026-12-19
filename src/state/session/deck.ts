/**
 * A deck in the editor: the same `layoutDeck` result the CLI draws, as pages the canvas shows one
 * at a time. A page's diagram block is drawn by the canvas itself from its own scene, so every
 * diagram tool works on it; the rest of the page is `slideSvg` drawn under and over it.
 */
import { compileParsed, type Scene } from '../../dsl/compile';
import {
  hasSlides,
  layoutDeck,
  parseDeck,
  type DeckLayout,
  type PlacedDiagram,
  type SlideLayout,
} from '../../dsl/slides';
import { parseModel, readSource } from '../../dsl/syntax';
import type { CodeFiles } from '../../model/code-src';
import type { ImageFiles } from '../../model/image-file';

/** Whether `source` is a deck: it has a `slide` or `panel` line. The test is cheap for a diagram. */
export const isDeckSource = (source: string) =>
  /^[ \t]*(slide|panel)\b/m.test(source) && hasSlides(readSource(source));

export interface DeckPage {
  /** `why`, `runbook~2` for the second part of a continued slide, or `p2` for a print page. */
  name: string;
  /** On a print page, the panel whose diagram the canvas draws and edits. */
  panel?: string;
  /** A print page's panels with a diagram, each as the page with that panel live. */
  live?: DeckPage[];
  /** Its position in the deck, from 1. */
  n: number;
  layout: SlideLayout;
  /** The slide's diagram block, which the canvas draws and edits. */
  diagram?: PlacedDiagram;
  /** The page's top left corner in world space: the diagram's scene keeps its own coordinates. */
  origin: { x: number; y: number };
  /** World units per page pixel: more than 1 when a panel's diagram draws smaller (#1033). */
  unit: number;
}

export interface DeckView {
  layout: DeckLayout;
  pages: DeckPage[];
  /** What the canvas draws for a page with no diagram. */
  empty: Scene;
}

let empty: Promise<Scene> | undefined;

/** Read and lay out a deck, as `draftably inspect` and `pdf` do. Throws `DslError` as they do. */
export async function layoutDeckView(
  source: string,
  files?: CodeFiles,
  images?: ImageFiles,
): Promise<DeckView> {
  const layout = await layoutDeck(parseDeck(source, files, images));
  const page = (l: SlideLayout, n: number, diagram?: PlacedDiagram, panel?: string): DeckPage => ({
    name: l.name,
    n,
    layout: l,
    ...(panel ? { panel } : {}),
    ...(diagram ? { diagram } : {}),
    // A panel's blocks are placed on the page, so its diagram's origin is found as a slide's is.
    origin: diagram
      ? {
          x: diagram.drawn.x - diagram.x / (diagram.scale ?? 1),
          y: diagram.drawn.y - diagram.y / (diagram.scale ?? 1),
        }
      : { x: 0, y: 0 },
    unit: 1 / (diagram?.scale ?? 1),
  });
  const diagramOf = (l: SlideLayout) =>
    l.blocks.find((b): b is PlacedDiagram => b.kind === 'diagram');
  const pages = layout.slides.map((l, i): DeckPage => {
    if (!l.panels) return page(l, i + 1, diagramOf(l));
    const live = l.panels.flatMap(p => {
      const d = diagramOf(p.layout);
      return d ? [page(l, i + 1, d, p.layout.name)] : [];
    });
    return { ...page(l, i + 1), ...(live.length ? { live } : {}) };
  });
  empty ??= compileParsed(parseModel(''));
  return { layout, pages, empty: await empty };
}

/**
 * The page `name` names: a page, or a slide whose first part it is; else the first page. A name
 * from an older revision (a slide removed or renamed) falls back too. A part of a continued slide
 * (`runbook~3`) that an edit removed falls back to the slide's last part left. A print page comes
 * with a panel live: the one `name` names, else its first with a diagram.
 */
export function pageOf(view: DeckView, name: string | null | undefined): DeckPage {
  const page =
    view.pages.find(p => p.name === name) ??
    view.pages.find(p => p.layout.panels?.some(x => x.layout.name === name)) ??
    lastPart(view, name) ??
    view.pages[0];
  return page.live?.find(p => p.panel === name) ?? page.live?.[0] ?? page;
}

/** The last page left of the slide that part `name` (`<slide>~<n>`) belonged to. */
function lastPart(view: DeckView, name: string | null | undefined) {
  const slide = name?.match(/^(.+)~\d+$/)?.[1];
  return slide
    ? view.pages.findLast(p => p.name === slide || p.name.startsWith(`${slide}~`))
    : undefined;
}

/** The name that shows `page` again: its live panel's, or its own. */
export const pageKey = (page: DeckPage) => page.panel ?? page.name;

/** Build step `step` (from 1; 0 draws the page whole) hides the page's diagram block (#962). */
export const hidesDiagram = (page: DeckPage, step: number) =>
  step > 0 && !!page.layout.steps[step - 1]?.hiddenBlocks.has(`${page.layout.slide.id}.diagram`);

/** The scene the canvas draws and edits for a page: its diagram's, or an empty one. */
export const sceneOf = (view: DeckView, page: DeckPage) => page.diagram?.scene ?? view.empty;

/**
 * A print page's title band as a click target: the deck's title and the subtitle lines under it.
 * A slide's own title is the slide's, so a slide has none.
 */
export function titleBand(l: SlideLayout) {
  if (!l.panels || !l.title) return undefined;
  const t = l.title,
    sub = l.subtitle,
    bottom = sub ? sub.y + sub.layout.h : t.y + t.layout.h;
  return {
    x: Math.min(t.x, sub?.x ?? t.x),
    y: t.y,
    w: Math.max(t.layout.w, sub?.layout.w ?? 0),
    h: bottom - t.y,
  };
}
