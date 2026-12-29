import type { ResolvedAppearance } from './appearance';
import type { Rect } from './types';

const GAP = 24,
  RADIUS = 1.1;

/**
 * The page's dots with `grid=dots`, or '' without. Every writer and the editor's page draw this
 * markup right over the canvas fill. `id` must be unique on the page.
 */
export const gridMarkup = (look: ResolvedAppearance, { x, y, w, h }: Rect, id: string) =>
  look.grid
    ? `<g class="page-dots"><defs><pattern id="${id}" width="${GAP}" height="${GAP}" patternUnits="userSpaceOnUse"><circle cx="${GAP / 2}" cy="${GAP / 2}" r="${RADIUS}" fill="${look.grid}"/></pattern></defs><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id})" pointer-events="none"/></g>`
    : '';

/**
 * A rendered SVG without its page: the canvas fill, which is its first rect, and the dots. A slide
 * paints its own page, and the fill would cover the text next to a cropped drawing.
 */
export const dropPage = (svg: string) =>
  svg.replace(/(<\/defs>\s*)<rect [^>]*\/>(?:\s*<g class="page-dots">.*?<\/g>)?/, '$1');
