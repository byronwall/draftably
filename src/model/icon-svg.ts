/**
 * An icon read from SVG text that draftably did not write: an Iconify set from the web, or a
 * person's own file. Its body goes into the page as markup, so it is written again from a short
 * list of drawing elements, and refused when it holds a script, an event attribute or a link out.
 */
import type { IconSet } from './iconify';
import { readSvg } from './image-file';

/** Elements an icon draws with, as SVG spells them. */
const SHAPES = new Set(
  (
    'g path circle ellipse line polyline polygon rect defs use symbol linearGradient ' +
    'radialGradient stop clipPath mask pattern filter feBlend feColorMatrix feComponentTransfer ' +
    'feComposite feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge ' +
    'feMergeNode feMorphology feOffset'
  ).split(' '),
);
/** Elements that draw nothing: left out with all they hold. Editors write the prefixed ones. */
const SILENT = /^(title|desc|metadata|style)$|:/;
/** Attributes with no effect on the drawing. */
const IDLE = /^(xmlns|class|role|version|baseprofile|enable-background|data-.*|aria-.*)$|:/i;

const TAG = /<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export type OwnIcon = Required<Exclude<IconSet['icons'][string], string>>;

/** The style each class gives, when the sheet holds class rules only; else undefined. */
function classStyles(css: string) {
  const out = new Map<string, string>(),
    rest = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/([^{}]+)\{([^{}]*)\}/g, (all, sel, body) => {
        const names = String(sel)
          .split(',')
          .map(s => /^\s*\.([\w-]+)\s*$/.exec(s)?.[1]);
        if (names.some(n => !n)) return all;
        for (const n of names) out.set(n!, `${out.get(n!) ?? ''}${String(body).trim()};`);
        return '';
      });
  return rest.trim() ? undefined : out;
}

/** The icon in SVG `text`, or why draftably does not draw it, to follow the file's name. */
export function iconFromSvg(text: string): OwnIcon | { error: string } {
  const size = readSvg(new TextEncoder().encode(text));
  if ('error' in size) return size;
  const bare = text.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, ''),
    css = [...bare.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)]
      .map(m => m[1].replace(/<!\[CDATA\[|\]\]>/g, ''))
      .join('\n'),
    styles = classStyles(css);
  if (!styles)
    return {
      error: 'is an SVG whose <style> has more than class rules. Export it with inline styles.',
    };
  let body = '',
    box: number[] | undefined,
    seen = false,
    // The depth inside an element that draws nothing.
    silent = 0;
  for (const [, close, name, attrs, single] of bare.matchAll(TAG)) {
    if (silent) {
      if (close) silent--;
      else if (!single) silent++;
      continue;
    }
    if (name === 'svg') {
      if (close) continue;
      if (seen)
        return { error: 'is an SVG with another <svg> inside it. Export it as one drawing.' };
      seen = true;
      const at = /\sviewBox\s*=\s*["']([^"']*)["']/i
        .exec(attrs)?.[1]
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (at?.length === 4 && at.every(Number.isFinite) && at[2] > 0 && at[3] > 0) box = at;
      // Presentation set on the root applies to every shape in it.
      body += `<g${attributes(attrs, styles, /^(x|y|width|height|viewBox|preserveAspectRatio|id)$/)}>`;
      continue;
    }
    if (SILENT.test(name)) {
      if (!close && !single) silent = 1;
      continue;
    }
    if (!SHAPES.has(name))
      return {
        error: `is an SVG with a <${name}> element, which an icon does not draw. ${name === 'text' ? 'Convert its text to outlines.' : 'Export it as plain shapes.'}`,
      };
    body += close ? `</${name}>` : `<${name}${attributes(attrs, styles)}${single}>`;
  }
  body += '</g>';
  const [left, top, width, height] = box ?? [0, 0, size.w, size.h];
  return { body: body.replace(/^<g>([\s\S]*)<\/g>$/, '$1'), left, top, width, height };
}

function attributes(text: string, styles: Map<string, string>, skip?: RegExp) {
  let out = '',
    style = '';
  for (const [, key, a, b] of text.matchAll(ATTR)) {
    const value = (a ?? b)
        .replace(/\s+/g, ' ')
        // `url('#a')` is `url(#a)`: one form, so `iconMarkup` finds every id it renames.
        .replace(
          /url\(\s*(?:["']|&quot;|&apos;|&#39;|&#34;)?#(.*?)(?:["']|&quot;|&apos;|&#39;|&#34;)?\s*\)/g,
          'url(#$1)',
        )
        .trim(),
      name = key === 'xlink:href' ? 'href' : key;
    if (name === 'class')
      style =
        value
          .split(' ')
          .map(c => styles.get(c) ?? '')
          .join('') + style;
    else if (name === 'style') style += value;
    else if (!IDLE.test(name) && !skip?.test(name)) out += ` ${name}="${safe(value)}"`;
  }
  return style ? `${out} style="${safe(style)}"` : out;
}

/** The icon as an SVG file of one line, for an export's `icon` statement. */
export const iconToSvg = (i: OwnIcon) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${i.left} ${i.top} ${i.width} ${i.height}">${i.body}</svg>`;

/** A value as read keeps its entities; only what could end the attribute or the tag is escaped. */
const safe = (v: string) => v.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
