import type { DeckLayout } from '../dsl/slides';

/** The PDF exporter uses these page-space boxes directly. Rows and diagram keys
 * travel inside their blocks, so a table continuation starts at a whole row. */
export function pageReport(laid: DeckLayout, maxPages: number) {
  const issues: { page: number; panel: string; block?: string; reason: string }[] = [];
  const pages = laid.slides.map((sheet, i) => {
    const page = i + 1;
    const panels = sheet.panels!.map(({ layout, x, y, w, h }) => {
      const panel = layout.name;
      // Placement can emit side-by-side text first. Follow the panel's reading order.
      const order = new Map(layout.slide.blocks.map((b, i) => [b.id, i]));
      const blocks = [...layout.blocks]
        .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
        .map(b => {
          const box = { page, panel, id: b.id, kind: b.kind, x: b.x, y: b.y, w: b.w, h: b.h };
          const problem = (reason: string) => issues.push({ page, panel, block: b.id, reason });
          if (b.y + b.h > sheet.region.y + sheet.region.h + 0.5) problem('past-page-foot');
          if (b.kind === 'text' && b.heading && !b.body.lines.length)
            problem('heading-without-content');
          if (b.kind === 'table') {
            const rows = b.rows.map((r, i) => ({ header: i === 0, y: b.y + r.y, h: r.h }));
            if (rows.some(r => r.y + r.h > sheet.page.h)) problem('row-past-page');
            return { ...box, rows };
          }
          if (b.kind === 'diagram')
            return { ...box, legendRows: b.scene.model.appearance.legend?.length ?? 0 };
          return box;
        });
      if (layout.title && !blocks.length)
        issues.push({ page, panel, reason: 'heading-without-content' });
      return { panel, x, y, w, h, blocks };
    });
    return { page, panels };
  });
  const firstBeyond =
    pages.slice(maxPages).flatMap(p => p.panels.flatMap(q => q.blocks))[0] ?? null;
  return {
    pageCount: pages.length,
    maxPages,
    withinLimit: pages.length <= maxPages,
    firstBeyond,
    pages,
    issues,
    diagnostics: laid.diagnostics.filter(d => d.level !== 'info'),
  };
}
