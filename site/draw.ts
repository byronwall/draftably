import type { Diagnostic, Scene } from '../src/dsl/compile';
import type { Geometry } from '../src/runtime/geometry';
import { renderWithScene } from '../src/runtime/render';
import { deckPageSvg, hasSlides, layoutDeck, parseDeck, type DeckLayout } from '../src/dsl/slides';
import { DslError, readSource } from '../src/dsl/syntax';

/** A node, group or edge and the source line that declares it. */
export interface DrawnItem {
  id: string;
  type: 'node' | 'group' | 'edge';
  label: string;
  line: number;
  /** An edge's start and finish ids. */
  from?: string;
  to?: string;
}

export interface Drawing {
  /** The SVG, or null when the source has errors. */
  svg: string | null;
  diagnostics: Diagnostic[];
  items: DrawnItem[];
  /** The compiled scene, when the source compiled. */
  scene?: Scene;
  /** Where each node, group and line is drawn, when the source drew. */
  geometry?: Geometry;
  /** A deck, laid out: its pages draw one at a time (`deckPageSvg`), and `svg` is null. */
  deck?: DeckLayout;
  /** The deck's `@font-face` rules, as `inspect` embeds them, so a page draws in its own faces. */
  fontCss?: string;
  /** A deck's pages by name, in order (`drawSource`); `svg` is the one `page` names. */
  pages?: string[];
  page?: string;
}

/** A deck laid out for the report page, or its error as a diagram's would show. */
export async function drawDeck(source: string): Promise<Drawing> {
  try {
    const deck = await layoutDeck(parseDeck(source)),
      { slideFontCss } = await import('../src/cli/svg');
    return {
      svg: null,
      diagnostics: deck.diagnostics,
      items: [],
      deck,
      fontCss: slideFontCss(deck.slides),
    };
  } catch (error) {
    if (!(error instanceof DslError)) throw error;
    return {
      svg: null,
      diagnostics: [
        { level: 'error', code: 'deck', message: error.message, line: error.line, ids: [] },
      ],
      items: [],
    };
  }
}

/**
 * Compile `.draft` source and draw it the way `draftably inspect --svg` does, or
 * `inspect --svg --state <id>` with a state. `auto` (the default) adds the dark colors.
 */
export async function draw(
  source: string,
  state?: string,
  scheme: 'auto' | 'light' = 'auto',
): Promise<Drawing> {
  const { result, scene } = await renderWithScene(source, {
    // On screen, one SVG for both schemes: its colors are light-dark() pairs, so it follows the
    // page. Downloads ask for light, as the CLI draws.
    colorScheme: scheme,
    ...(state ? { state } : {}),
  });
  if (scene) {
    const failed = !result.ok || scene.diagnostics.some(d => d.level === 'error');
    const { objects, edges } = scene.model;
    const items: DrawnItem[] = [
      ...objects.map(o => ({ id: o.id, type: o.type, label: o.label, line: o.line })),
      ...edges.map(e => ({
        id: e.id,
        type: 'edge' as const,
        label: e.label ?? '',
        line: e.line,
        from: e.source,
        to: e.target,
      })),
    ];
    return {
      svg: failed ? null : result.value.svg,
      diagnostics: result.ok
        ? scene.diagnostics
        : result.diagnostics.map(d => ({
            level: d.severity === 'info' ? 'warning' : d.severity,
            code: d.nativeCode ?? d.code,
            message: d.message,
            line: d.location?.line,
            ids: [...d.itemIds],
          })),
      items,
      scene,
      ...(!failed && result.ok && result.value.geometry ? { geometry: result.value.geometry } : {}),
    };
  }
  const issue = result.ok ? undefined : result.diagnostics[0];
  return {
    svg: null,
    diagnostics: [
      {
        level: 'error',
        code: 'compile',
        message: issue?.message ?? 'The diagram could not be drawn.',
        line: issue?.location?.line,
        ids: [...(issue?.itemIds ?? [])],
      },
    ],
    items: [],
  };
}

/**
 * Draw any `.draft` source: a diagram as `draw` does, or one page of a deck, a slide or a print
 * page as `inspect file#page --svg` does. `page` names it; an unknown name draws the first page.
 */
export async function drawSource(source: string, page?: string): Promise<Drawing> {
  if (!hasSlides(readSource(source))) return draw(source);
  const d = await drawDeck(source);
  if (!d.deck) return d;
  const pages = d.deck.slides.map(l => l.name),
    name = page && pages.includes(page) ? page : pages[0];
  return { ...d, pages, page: name, svg: deckPageSvg(d.deck, name, d.fontCss) };
}

/** The drawing's paper color, so whatever frames it can match: a hex, or a light-dark() pair. */
export const paperOf = (svg: string) =>
  /<rect[^>]*fill="(#[0-9a-f]+|light-dark\([^)]*\))"/i.exec(svg)?.[1];

/**
 * The viewer build, served next to the site. Links to it need `rel="external"`, or the site's
 * router takes the click and shows the landing page at the editor's URL.
 */
export const appUrl = (example?: string) =>
  `${import.meta.env.BASE_URL}app/${example ? `?example=${encodeURIComponent(example)}` : ''}`;
