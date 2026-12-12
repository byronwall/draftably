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
  /** Its position in the deck, from 1. */
  n: number;
  layout: SlideLayout;
  /** The slide's diagram block, which the canvas draws and edits. */
  diagram?: PlacedDiagram;
  /** The page's top left corner in world space: the diagram's scene keeps its own coordinates. */
  origin: { x: number; y: number };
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
  const pages = layout.slides.map((l, i): DeckPage => {
    const diagram = l.panels ? undefined : l.blocks.find(b => b.kind === 'diagram');
    return {
      name: l.name,
      n: i + 1,
      layout: l,
      ...(diagram ? { diagram } : {}),
      origin: diagram
        ? { x: diagram.drawn.x - diagram.x, y: diagram.drawn.y - diagram.y }
        : { x: 0, y: 0 },
    };
  });
  empty ??= compileParsed(parseModel(''));
  return { layout, pages, empty: await empty };
}

/**
 * The page `name` names: a page, or a slide whose first part it is; else the first page. A name
 * from an older revision (a slide removed or renamed) falls back too.
 */
export function pageOf(view: DeckView, name: string | null | undefined): DeckPage {
  return (
    view.pages.find(p => p.name === name) ??
    view.pages.find(p => p.layout.panels?.some(x => x.layout.name === name)) ??
    view.pages[0]
  );
}

/** The scene the canvas draws and edits for a page: its diagram's, or an empty one. */
export const sceneOf = (view: DeckView, page: DeckPage) => page.diagram?.scene ?? view.empty;
