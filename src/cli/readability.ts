import { slideSvg, type SlideLayout } from '../dsl/slides';

/** Inspect the same text and nested viewports as the SVG export, without font data or image bytes. */
export async function readability(
  layout: SlideLayout,
  step: number | undefined,
  width: number,
  minText?: number,
) {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(
    slideSvg(layout, '', step, () => 'image'),
    { contentType: 'image/svg+xml' },
  );
  try {
    const doc = dom.window.document;
    const text = new Map<string, { panel?: string; block: string; role: string; px: number }>();
    const clipped: { panel?: string; block: string; axis: string }[] = [];
    const panels = layout.panels?.map(p => p.layout) ?? [layout];
    for (const l of panels)
      for (const b of l.blocks) {
        if (step !== undefined && layout.steps[step]?.hiddenBlocks.has(b.id)) continue;
        const panel = layout.panels ? l.name : undefined;
        if (b.x < -0.5 || b.x + b.w > layout.page.w + 0.5)
          clipped.push({ panel, block: b.id, axis: 'x' });
        if (b.y < -0.5 || b.y + b.h > layout.page.h + 0.5)
          clipped.push({ panel, block: b.id, axis: 'y' });
      }
    for (const el of doc.querySelectorAll('text,tspan')) {
      if (!Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent?.trim())) continue;
      const size = Number(el.closest('[font-size]')?.getAttribute('font-size'));
      if (!size) continue;
      const panel = el.closest('[data-panel]')?.getAttribute('data-panel') ?? undefined;
      const owner = panel ? panels.find(p => p.name === panel)! : layout;
      const id = el.closest('[data-block]')?.getAttribute('data-block');
      const b = owner.blocks.find(b => b.id === id);
      const link = el.closest('[data-link]')?.getAttribute('data-link');
      const badge = el.closest('[data-badge]');
      const bleed =
        !id && el.getAttribute('text-anchor') === 'end'
          ? owner.blocks.find(x => x.kind === 'image' && x.fit === 'bleed')
          : undefined;
      let block = id;
      const y = Number(el.closest('[y]')?.getAttribute('y'));
      const object = el.closest('[data-id]')?.getAttribute('data-id');
      let role: string = b?.kind ?? 'title';
      if (el.hasAttribute('data-footer')) role = 'footer';
      else if (badge) {
        role = 'badge';
        block ??= owner.blocks.find(x => x.kind === 'diagram')?.id;
      } else if (link) {
        role = 'edge';
        block = link;
      } else if (bleed) {
        role = 'caption';
        block = bleed.id;
      } else if (b?.kind === 'stat') {
        role =
          y >= b.y + b.labelY
            ? 'stat-label'
            : el.hasAttribute('dominant-baseline')
              ? 'stat-value'
              : 'stat-delta';
      } else if (!b && owner.subtitle && y >= owner.subtitle.y) role = 'subtitle';
      else if (b?.kind === 'text') role = y < b.y + b.bodyY ? 'heading' : 'body';
      else if (b?.kind === 'table') role = y < b.y + b.top ? 'caption' : 'cell';
      else if (b?.kind === 'image') role = 'caption';
      else if (b?.kind === 'diagram' && object)
        role = b.scene.edges.some(e => e.id === object) ? 'edge' : 'node';
      let px = (size * width) / layout.page.w;
      for (
        let svg = el.closest('svg');
        svg?.parentElement;
        svg = svg.parentElement?.closest('svg') ?? null
      ) {
        const box = svg.getAttribute('viewBox')?.split(/[ ,]+/).map(Number);
        if (box && box[2] && box[3])
          px *= Math.min(
            Number(svg.getAttribute('width')) / box[2],
            Number(svg.getAttribute('height')) / box[3],
          );
      }
      px = Number(px.toPrecision(8));
      block ??= role;
      const key = JSON.stringify([panel, block, role]);
      if (px < (text.get(key)?.px ?? Infinity)) text.set(key, { panel, block, role, px });
    }
    const sizes = [...text.values()];
    const smallest = sizes.length ? Math.min(...sizes.map(t => t.px)) : null;
    return {
      page: layout.name,
      step: step === undefined ? undefined : step + 1,
      width,
      smallest,
      minText,
      text: sizes,
      clipped,
      belowMinimum: minText === undefined ? undefined : sizes.filter(t => t.px < minText),
    };
  } finally {
    dom.window.close();
  }
}
