/**
 * A slide `image`'s file: its format and size read from the header, never by decoding pixels, and
 * the limits a file must keep. The host reads the bytes (the CLI and the viewer's file server, by
 * the same rules as code `src=`); the static app has none, so there an image draws a placeholder.
 *
 * An SVG is read by a small XML scanner and refused, never cleaned, when it holds a script, an
 * event attribute, a reference to another file or anything else that reaches outside the file.
 */

/** Formats an `image` draws. */
export type ImageType = 'png' | 'jpeg' | 'webp' | 'gif' | 'svg';

/** One file an `image src=` names: its bytes, or why the host could not read it. */
export type ImageFile = { bytes: Uint8Array } | { error: string };
/** Files by the path the `src=` gives, relative to the `.draft` file. */
export type ImageFiles = Record<string, ImageFile>;
/** Image files as JSON carries them from the file server: base64 bytes, or why it was not read. */
export type WireImages = Record<string, string | { error: string }>;

/** Bytes as base64, in pieces: one call per byte, or one call with them all, fails when large. */
export function base64(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Image files for JSON: each file's bytes as base64. */
export const toWire = (files: ImageFiles): WireImages =>
  Object.fromEntries(
    Object.entries(files).map(([src, f]) => [src, 'bytes' in f ? base64(f.bytes) : f]),
  );

/** Image files read back from JSON. */
export const fromWire = (files: WireImages): ImageFiles =>
  Object.fromEntries(
    Object.entries(files).map(([src, f]) => [
      src,
      typeof f === 'string' ? { bytes: Uint8Array.from(atob(f), c => c.charCodeAt(0)) } : f,
    ]),
  );

/** A file read for drawing: what it is, its size in pixels and its bytes. */
export interface ImageInfo {
  type: ImageType;
  mime: string;
  /** Pixels; an SVG's own width and height, or its viewBox. */
  w: number;
  h: number;
  bytes: Uint8Array;
}

/** Limits, so a large or hostile file ends in a diagnostic. */
export const IMAGE_LIMITS = {
  /** One file: 10 MB, fifty times the 200 KB a code `src=` may read, as pictures run large. */
  bytes: 10 * 1024 * 1024,
  /** Every image a deck reads, together: what one export may embed. */
  deckBytes: 50 * 1024 * 1024,
  /** Images in a deck. */
  count: 100,
  /** Pixels on a side, and in all. */
  side: 16_384,
  pixels: 50_000_000,
} as const;

const MIME: Record<ImageType, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;
export const IMAGE_MB = mb(IMAGE_LIMITS.bytes);
export const DECK_IMAGE_MB = mb(IMAGE_LIMITS.deckBytes);

/**
 * Why a `src=` is refused before any file is read: a URL, or an absolute path. A path is written
 * relative to the `.draft`; the host then keeps it inside its folder.
 */
export function imageSrcProblem(src: string): string | undefined {
  if (!src.trim()) return 'image src= is empty. Write the path of a file next to the .draft.';
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src) && !/^[A-Za-z]:[\\/]/.test(src))
    return `image src="${src}" is a URL. draftably draws files next to the .draft only: download it into the folder and name its path.`;
  if (/^([\\/]|[A-Za-z]:[\\/]|~)/.test(src))
    return `image src="${src}" is an absolute path. Write the path relative to the .draft file, inside its folder.`;
  return undefined;
}

const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32 = (b: Uint8Array, at: number) =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));

/** A raster file's type and size from its header, or undefined when it is not one of the four. */
function rasterSize(b: Uint8Array): { type: ImageType; w: number; h: number } | undefined {
  if (b.length >= 24 && u32(b, 0) === 0x89504e47 && ascii(b, 12, 4) === 'IHDR')
    return { type: 'png', w: u32(b, 16), h: u32(b, 20) };
  if (b.length >= 10 && /^GIF8[79]a$/.test(ascii(b, 0, 6)))
    return { type: 'gif', w: u16le(b, 6), h: u16le(b, 8) };
  if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8X') return { type: 'webp', w: u24le(b, 24) + 1, h: u24le(b, 27) + 1 };
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { type: 'webp', w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a)
      return { type: 'webp', w: u16le(b, 26) & 0x3fff, h: u16le(b, 28) & 0x3fff };
    return undefined;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // Walk the markers to the first frame header (SOF0 to SOF15, less DHT, JPG and DAC).
    for (let at = 2; at + 9 < b.length;) {
      if (b[at] !== 0xff) return undefined;
      const m = b[at + 1];
      if (m === 0xff) {
        at++;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        at += 2;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
        return { type: 'jpeg', h: u16(b, at + 5), w: u16(b, at + 7) };
      if (m === 0xd9 || m === 0xda) return undefined;
      at += 2 + u16(b, at + 2);
    }
  }
  return undefined;
}

/**
 * Whether a PNG's chunks run whole from its signature to `IEND`, with image data on the way. One
 * pass over the chunk headers, nothing decoded: a file cut short, as by a broken download, fails
 * here rather than drawing nothing in one export and a placeholder in another (#1029).
 */
function pngWhole(b: Uint8Array) {
  let data = false;
  for (let at = 8; at + 12 <= b.length;) {
    const type = ascii(b, at + 4, 4),
      next = at + 12 + u32(b, at);
    if (next > b.length) return false;
    if (type === 'IEND') return data;
    if (type === 'IDAT') data = true;
    at = next;
  }
  return false;
}

/**
 * Read a file for an `image`: its format and pixel size from the header. An error names the path
 * and the fix; nothing is decoded, so a hostile file costs at most one pass over its bytes.
 */
export function readImage(bytes: Uint8Array, src: string): ImageInfo | { error: string } {
  if (bytes.length > IMAGE_LIMITS.bytes)
    return { error: `image src="${src}" is over ${IMAGE_MB}. Use a smaller file.` };
  const raster = rasterSize(bytes);
  let size = raster;
  if (!size) {
    const svg = readSvg(bytes);
    if ('error' in svg) return { error: `image src="${src}" ${svg.error}` };
    size = { type: 'svg', ...svg };
  }
  const { type, w, h } = size;
  if (type === 'png' && !pngWhole(bytes))
    return {
      error: `image src="${src}" is cut short: its PNG data stops before the end of the file. Save or download it again.`,
    };
  if (!(w >= 1 && h >= 1))
    return { error: `image src="${src}" has no size in its header (${w}×${h}).` };
  if (
    w > IMAGE_LIMITS.side ||
    h > IMAGE_LIMITS.side ||
    (type !== 'svg' && w * h > IMAGE_LIMITS.pixels)
  )
    return {
      error: `image src="${src}" is ${Math.round(w)}×${Math.round(h)} pixels, past the ${IMAGE_LIMITS.side.toLocaleString('en-US')} on a side or ${IMAGE_LIMITS.pixels / 1e6} million in all an image may have. Scale it down.`,
    };
  return { type, mime: MIME[type], w, h, bytes };
}

// --- SVG ---------------------------------------------------------------------------------------

/** Elements that run code, load other documents or change the drawing over time. */
const BANNED = new Set([
  'script',
  'foreignobject',
  'iframe',
  'embed',
  'object',
  'handler',
  'listener',
  'audio',
  'video',
  'set',
  'animate',
  'animatemotion',
  'animatetransform',
  'animatecolor',
  'discard',
]);

/** A raster picture embedded in an SVG as data; any other `href` must point inside the file. */
const DATA_RASTER = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/;

/** CSS that reaches outside the file: an import, a url() that is not `#id`, script and bindings. */
function cssProblem(css: string): string | undefined {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/@import/i.test(text)) return 'a CSS @import';
  if (/javascript:|expression\s*\(|-moz-binding|behavior\s*:/i.test(text))
    return 'script in its CSS';
  for (const m of text.matchAll(/url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/gi))
    if (!m[2].trim().startsWith('#')) return `a reference to another file (url(${m[2].trim()}))`;
  return undefined;
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (v: string) =>
  v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(
          Math.min(
            0x10ffff,
            parseInt(
              e.slice(e[1] === 'x' || e[1] === 'X' ? 2 : 1),
              e[1] === 'x' || e[1] === 'X' ? 16 : 10,
            ) || 0,
          ),
        )
      : (ENTITY[e] ?? all),
  );

/** A length on the root element in pixels; undefined for a percentage, an em or no value. */
function length(v: string | undefined) {
  const m = v && /^\s*([\d.]+(?:e[-+]?\d+)?)\s*(px|pt|pc|in|cm|mm)?\s*$/i.exec(v);
  if (!m) return undefined;
  const unit = (m[2] ?? 'px').toLowerCase(),
    per: Record<string, number> = {
      px: 1,
      pt: 4 / 3,
      pc: 16,
      in: 96,
      cm: 96 / 2.54,
      mm: 9.6 / 2.54,
    };
  return Number(m[1]) * per[unit];
}

/**
 * Scan an SVG and return its size, or the first thing in it that draftably refuses to inline: a
 * script, an event attribute, a link or `url()` to another file, a DOCTYPE (whose entities can
 * pull in files), a stylesheet instruction or markup that does not close.
 */
export function readSvg(bytes: Uint8Array): { w: number; h: number } | { error: string } {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { error: 'is not a PNG, JPEG, WebP, GIF or SVG file.' };
  }
  const refuse = (why: string) => ({
    error: `is an SVG with ${why}. draftably inlines an SVG only when it holds no script, no event attributes and no reference to another file; remove it, or export the picture as PNG.`,
  });
  const stack: string[] = [];
  let root: Record<string, string> | undefined,
    style = '';
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length;) {
    const lt = text.indexOf('<', i);
    // Text after the last tag: any element still open is refused below.
    if (lt < 0) break;
    if (stack.at(-1) === 'style') style += text.slice(i, lt);
    i = lt;
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) return refuse('a comment that does not close');
      i = end + 3;
    } else if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i);
      if (end < 0) return refuse('a CDATA section that does not close');
      if (stack.at(-1) === 'style') style += text.slice(i + 9, end);
      i = end + 3;
    } else if (text.startsWith('<!', i)) {
      return refuse('a DOCTYPE or entity declaration');
    } else if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i);
      if (end < 0) return refuse('a processing instruction that does not close');
      if (!/^<\?xml\s/.test(text.slice(i, end + 2))) return refuse('a stylesheet instruction');
      i = end + 2;
    } else if (text.startsWith('</', i)) {
      const end = text.indexOf('>', i);
      const name = text
        .slice(i + 2, end)
        .trim()
        .toLowerCase();
      if (end < 0 || stack.pop() !== name) return refuse('markup that does not close in order');
      if (name === 'style') {
        const bad = cssProblem(style);
        if (bad) return refuse(bad);
        style = '';
      }
      i = end + 1;
    } else {
      const name = /^<([^\s/>]+)/.exec(text.slice(i, i + 200))?.[1];
      if (!name) return refuse('a stray <');
      const local = name.toLowerCase().replace(/^.*:/, '');
      if (BANNED.has(local)) return refuse(`a <${name}> element`);
      i += 1 + name.length;
      const attrs: Record<string, string> = {};
      for (;;) {
        while (/\s/.test(text[i] ?? '')) i++;
        if (i >= text.length) return refuse('a tag that does not close');
        if (text.startsWith('/>', i) || text[i] === '>') break;
        const key = /^[^\s=/>]+/.exec(text.slice(i, i + 200))?.[0];
        if (!key) return refuse('an attribute it cannot read');
        i += key.length;
        while (/\s/.test(text[i] ?? '')) i++;
        if (text[i] !== '=') return refuse(`an attribute with no value (${key})`);
        i++;
        while (/\s/.test(text[i] ?? '')) i++;
        const q = text[i];
        if (q !== '"' && q !== "'") return refuse(`an unquoted attribute (${key})`);
        const end = text.indexOf(q, i + 1);
        if (end < 0) return refuse('an attribute that does not close');
        const value = decode(text.slice(i + 1, end)),
          k = key.toLowerCase();
        i = end + 1;
        attrs[k] = value;
        if (k.replace(/^.*:/, '').startsWith('on')) return refuse(`an event attribute (${key})`);
        if (k === 'href' || k.endsWith(':href')) {
          const v = value.trim();
          if (!v.startsWith('#') && !(local === 'image' && DATA_RASTER.test(v)))
            return refuse(`a link to another file or page (${key}="${v.slice(0, 60)}")`);
        }
        if (/javascript:/i.test(value)) return refuse(`script in an attribute (${key})`);
        if (k === 'style' || /url\s*\(/i.test(value)) {
          const bad = cssProblem(value);
          if (bad) return refuse(bad);
        }
      }
      const closed = text.startsWith('/>', i);
      i += closed ? 2 : 1;
      if (!root) {
        if (local !== 'svg') return { error: 'is not a PNG, JPEG, WebP, GIF or SVG file.' };
        root = attrs;
      }
      if (!closed) stack.push(name.toLowerCase());
    }
  }
  if (!root) return { error: 'is not a PNG, JPEG, WebP, GIF or SVG file.' };
  if (stack.length) return refuse('markup that does not close');
  const box = root.viewbox
      ?.trim()
      .split(/[\s,]+/)
      .map(Number),
    vw = box?.length === 4 && box[2] > 0 ? box[2] : undefined,
    vh = box?.length === 4 && box[3] > 0 ? box[3] : undefined;
  let w = length(root.width),
    h = length(root.height);
  if (w === undefined && h === undefined) [w, h] = [vw, vh];
  else if (w === undefined && h !== undefined && vw && vh) w = (h * vw) / vh;
  else if (h === undefined && w !== undefined && vw && vh) h = (w * vh) / vw;
  if (!w || !h)
    return {
      error: 'is an SVG with no size. Give its <svg> element a viewBox, or a width and height.',
    };
  return { w, h };
}

// --- Drawing -----------------------------------------------------------------------------------

/** The file as a `data:` URI, for an `<image>` an export carries inside it. */
export function dataUri(img: Pick<ImageInfo, 'mime' | 'bytes'>) {
  const g = globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } };
  if (g.Buffer) return `data:${img.mime};base64,${g.Buffer.from(img.bytes).toString('base64')}`;
  let bin = '';
  for (let i = 0; i < img.bytes.length; i += 0x8000)
    bin += String.fromCharCode(...img.bytes.subarray(i, i + 0x8000));
  return `data:${img.mime};base64,${btoa(bin)}`;
}
