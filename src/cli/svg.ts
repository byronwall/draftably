/** CLI exports retain embedded fonts and their existing authored-link behavior. */
import { fontFaceCss } from '../lib/font-data';
import { FACES } from '../model/fonts';
import { resolveAppearance } from '../model/appearance';
import type { Diagram } from '../model/types';
import { slideFaces, slideSvg, type SlideLayout } from '../dsl/slides';
import type { ImageHref } from '../dsl/slide-blocks';
import { renderSvg as writeSvg, type SvgOptions } from '../runtime/svg-renderer';

export { accentPath, PHASE_TAB, sequenceBackdrop, type SvgOptions } from '../runtime/svg-renderer';

export function renderSvg(doc: Diagram, options: SvgOptions = {}): string {
  const code = doc.graph.nodes.some(n => n.code);
  return writeSvg(doc, {
    fontCss: fontFaceCss(resolveAppearance(doc.appearance), code, !!doc.layout.timelines?.length),
    ...options,
  });
}

/** A slide with its fonts embedded: its own faces, and the diagram's when it has one. */
export function renderSlideSvg(layout: SlideLayout, step?: number, href?: ImageHref): string {
  return slideSvg(layout, slideFontCss([layout]), step, href);
}

/** The `@font-face` rules the slides draw with: their own faces and their diagrams'. */
export function slideFontCss(layouts: SlideLayout[]): string {
  const diagrams = layouts
      .flatMap(l => [l, ...(l.panels ?? []).map(p => p.layout)])
      .flatMap(l => l.blocks.filter(b => b.kind === 'diagram')),
    look = diagrams[0]?.scene.look ?? layouts[0].look,
    code = diagrams.some(d => d.scene.objects.some(o => o.code));
  return fontFaceCss(look, code, false, [...new Set(layouts.flatMap(slideFaces))]);
}

/**
 * Every slide of a deck on one contact sheet, four to a row, each named under its picture. A
 * slide draws as `inspect` draws it, from the same layout; the sheet holds the fonts once.
 */
export function deckSheetSvg(layouts: SlideLayout[], href?: ImageHref): string {
  const { w, h } = layouts[0].page,
    look = layouts[0].look,
    cols = Math.min(4, layouts.length),
    gap = Math.round(w * 0.04),
    band = Math.round(h * 0.12),
    cellH = h + band,
    rows = Math.ceil(layouts.length / cols),
    W = cols * w + (cols + 1) * gap,
    H = rows * cellH + (rows + 1) * gap,
    size = Math.round(h * 0.05),
    esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cells = layouts.map((l, i) => {
    const x = gap + (i % cols) * (w + gap),
      y = gap + Math.floor(i / cols) * (cellH + gap),
      inner = slideSvg(l, '', undefined, href).replace(
        /^<svg [^>]*>/,
        `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
      ),
      steps = l.steps.length ? ` · ${l.steps.length} steps` : '';
    return (
      inner +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${look.muted}" stroke-opacity="0.35" stroke-width="3"/>` +
      `<text x="${x}" y="${y + h + band * 0.55}" dominant-baseline="central" font-family="'${FACES['sans-500'].family}', Inter, sans-serif" font-weight="500" font-size="${size}" fill="${look.text}">${i + 1}. ${esc(l.name)}${steps}</text>`
    );
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
    `<defs><style>${slideFontCss(layouts)}${fontFaceCss(look, false, false, ['sans-500'])}</style></defs>` +
    `<rect width="${W}" height="${H}" fill="${look.dark ? '#111418' : '#E9ECEF'}"/>` +
    cells.join('\n') +
    '</svg>\n'
  );
}
