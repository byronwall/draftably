import type { UnitChart, UnitStyle } from '../dsl/units';
import { swatchFor, type ResolvedAppearance } from './appearance';
import { measureText } from './fonts';
import { iconAt, type IconData } from './iconify';
import type { Rect } from './types';

const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

function grid(c: UnitChart, look: ResolvedAppearance) {
  const d = (c.style.size ?? (c.resource ? 24 : 16)) * look.scale;
  const gap = (c.style.gap ?? 6) * look.scale;
  const columns = c.style.columns ?? Math.min(10, Math.max(c.extent, 1));
  const rows = Math.ceil(c.extent / columns);
  const step = d + gap;
  return {
    d,
    step,
    columns,
    width: rows ? columns * step - gap : 0,
    height: rows ? rows * step - gap : 0,
  };
}
function quantity(c: UnitChart) {
  if (c.seated !== undefined) return c.seated + ' of ' + c.count;
  return c.style.caption === 'ratio' ? c.count + ' of ' + c.extent : String(c.count);
}

export function unitSize(c: UnitChart, title: string, look: ResolvedAppearance) {
  const g = grid(c, look);
  const text =
    measureText(title, look.title) +
    measureText(quantity(c), look.title) +
    (c.seated === undefined ? 6 : 48) * look.scale;
  return {
    w: Math.ceil(Math.max(text, g.width, 120 * look.scale) + 2 * look.paddingX),
    h: Math.ceil(
      look.title.lineHeight +
        22 * look.scale +
        (g.height ? g.height + 10 * look.scale : 0) +
        (c.waiting ? look.title.lineHeight : 0),
    ),
  };
}

// Both canvas and vector exports draw the exact same marks. Never insert authored markup.
export function unitMarkup(
  c: UnitChart,
  title: string,
  r: Rect,
  look: ResolvedAppearance,
  ink: string,
  icons: Record<string, IconData> | undefined,
  uid: string,
) {
  const g = grid(c, look),
    mid = r.x + r.w / 2,
    top = r.y + 10 * look.scale + look.title.lineHeight / 2;
  const out: string[] = [];
  const text = (s: string, x: number, y: number, anchor = 'middle', weight = look.title.weight) => {
    out.push(
      '<text x="' +
        x +
        '" y="' +
        y +
        '" text-anchor="' +
        anchor +
        '" dominant-baseline="central" fill="' +
        ink +
        '" font-family="' +
        escape(look.title.family) +
        '" font-size="' +
        look.title.size +
        '" font-weight="' +
        weight +
        '">' +
        escape(s) +
        '</text>',
    );
  };
  function mark(s: UnitStyle, x: number, y: number, d: number, outline = false, key = false) {
    const color = swatchFor(look, s.color ?? (outline ? 'teal' : 'blue'), s.shade ?? 600).fill;
    const paint = outline
      ? 'fill="none" stroke="' + color + '" stroke-width="' + 1.6 * look.scale + '"'
      : 'fill="' + color + '"';
    const half = d / 2;
    out.push(
      key
        ? '<g aria-hidden="true" data-unit-key="">'
        : '<g data-unit="' + (outline ? 'place' : 'item') + '">',
    );
    if (s.icon && !outline)
      out.push(
        iconAt(icons, s.icon, x - half, y - half, d, color, 'unit-' + uid + '-' + out.length),
      );
    else if (s.shape === 'diamond')
      out.push(
        '<path d="M' +
          x +
          ' ' +
          (y - half) +
          'l' +
          half +
          ' ' +
          half +
          ' -' +
          half +
          ' ' +
          half +
          ' -' +
          half +
          ' -' +
          half +
          'Z" ' +
          paint +
          '/>',
      );
    else if (s.shape === 'box' || (!s.shape && outline))
      out.push(
        '<rect x="' +
          (x - half) +
          '" y="' +
          (y - half) +
          '" width="' +
          d +
          '" height="' +
          d +
          '" rx="' +
          Math.min(4, d / 5) +
          '" ' +
          paint +
          '/>',
      );
    else out.push('<circle cx="' + x + '" cy="' + y + '" r="' + half + '" ' + paint + '/>');
    out.push('</g>');
  }
  if (c.seated !== undefined) {
    mark(c.style, r.x + look.paddingX + 9 * look.scale, top, 16 * look.scale, false, true);
    text(title, r.x + look.paddingX + 24 * look.scale, top, 'start', 400);
    text(quantity(c), r.x + r.w - look.paddingX, top, 'end');
    if (c.waiting) text(c.waiting + ' waiting', mid, top + look.title.lineHeight);
  } else text(quantity(c) + ' ' + title, mid, top);
  const n = c.waiting ?? c.count;
  for (let i = 0; i < Math.max(n, c.prior); i++) {
    const x = mid + ((i % g.columns) - (g.columns - 1) / 2) * g.step;
    const y =
      top +
      look.title.lineHeight / 2 +
      10 * look.scale +
      g.d / 2 +
      Math.floor(i / g.columns) * g.step +
      (c.waiting ? look.title.lineHeight : 0);
    if (i >= n) {
      out.push(
        '<path data-removed="" d="M' +
          (x - g.d / 4) +
          ' ' +
          y +
          'h' +
          g.d / 2 +
          '" stroke="' +
          look.muted +
          '" stroke-width="' +
          2 * look.scale +
          '"/>',
      );
      continue;
    }
    const item = c.marks?.[i];
    if (c.resource) {
      mark(c.style, x, y, g.d, true);
      if (item) {
        const square = item.shape === 'box' || item.icon;
        const inset =
          c.style.shape === 'diamond'
            ? square
              ? 0.38
              : 0.48
            : c.style.shape === 'circle' && square
              ? 0.52
              : 0.65;
        mark(item, x, y, Math.min(g.d * inset, (item.size ?? g.d) * look.scale));
      }
    } else mark(item ?? c.style, x, y, g.d);
  }
  return out.join('');
}
