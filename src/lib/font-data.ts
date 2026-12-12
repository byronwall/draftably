/**
 * The bundled diagram fonts as data URLs, for SVG exports that must render without the app.
 * The browser loads this module only when exporting; the CLI bundles it.
 */
import type { ResolvedAppearance } from '../model/appearance';
import { drawnFaces, FACES, faceRule, type FaceId } from '../model/fonts';
import sans500 from '../assets/fonts/inter-latin-500-normal.woff2?inline';
import sans600 from '../assets/fonts/inter-latin-600-normal.woff2?inline';
import serif600 from '../assets/fonts/source-serif-4-latin-600-normal.woff2?inline';
import mono500 from '../assets/fonts/jetbrains-mono-latin-500-normal.woff2?inline';
import sans400 from '../assets/fonts/inter-latin-400-normal.woff2?inline';
import sans700 from '../assets/fonts/inter-latin-700-normal.woff2?inline';
import sans400i from '../assets/fonts/inter-latin-400-italic.woff2?inline';

const DATA: Record<FaceId, string> = {
  'sans-500': sans500,
  'sans-600': sans600,
  'serif-600': serif600,
  'mono-500': mono500,
  'sans-400': sans400,
  'sans-700': sans700,
  'sans-400-italic': sans400i,
};

/**
 * `@font-face` rules for the faces an appearance draws with, and JetBrains Mono when the drawing
 * has a code node.
 */
export function fontFaceCss(
  look: ResolvedAppearance,
  code = false,
  timeline = false,
  extra: FaceId[] = [],
): string {
  return facesCss(drawnFaces(look, code, timeline, extra));
}

/** `@font-face` rules for these faces, each file as a data URL. */
export function facesCss(ids: FaceId[]): string {
  return (
    ids
      // Vite may label the data URL with a generic type; browsers only need the bytes.
      .map(id => faceRule(id, DATA[id].replace(/^data:[^;]*;/, 'data:font/woff2;'), 'woff2'))
      .join('')
  );
}

let registered = false;

/** Make the bundled faces available to the page, so the canvas draws with measured fonts. */
export function registerFonts() {
  if (registered || typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  registered = true;
  for (const [id, url] of Object.entries(DATA) as Array<[FaceId, string]>) {
    const face = FACES[id],
      font = new FontFace(face.family, `url(${url.replace(/^data:[^;]*;/, 'data:font/woff2;')})`, {
        weight: String(face.weight),
        style: face.style ?? 'normal',
      });
    document.fonts.add(font);
    void font.load().catch(() => {});
  }
}
