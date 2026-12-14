import { contrast, HEX_COLOR, luminance } from './appearance';
import { Ecc, QrCode } from './qrcodegen';

/**
 * A node's `qr=`: the text a QR code encodes, drawn as a square over the node's title. The
 * Editor, `inspect --svg`, PNG and PDF draw the same modules from the same text, so a QR code
 * needs no picture file and never fetches anything.
 */
export interface QrSpec {
  text: string;
  /** Error correction, from `qr-ecc=`; omitted means `M`. */
  ecc?: QrEcc;
}

export const QR_ECC = ['L', 'M', 'Q', 'H'] as const;
export type QrEcc = (typeof QR_ECC)[number];
const LEVEL: Record<QrEcc, Ecc> = { L: Ecc.LOW, M: Ecc.MEDIUM, Q: Ecc.QUARTILE, H: Ecc.HIGH };

/** Light modules round the code, inside its square: the four the QR code standard asks for. */
export const QR_QUIET = 4;
/** The side a QR code's square aims for at scale 1; a longer text gets more, smaller modules. */
export const QR_TARGET = 96;
/** The smallest module, in px at scale 1, so a long text still scans from a screen. */
export const QR_MODULE_MIN = 3;
/** Room between the square and the title under it. */
export const QR_GAP = 8;

export interface QrMatrix {
  /** Modules on a side, without the quiet zone. */
  size: number;
  /** `dark[y][x]` is true for a dark module. */
  dark: boolean[][];
}

const cache = new Map<string, QrMatrix>();
const CACHE_MAX = 64;

/** The modules of a QR code. Throws a `RangeError` when the text is too long to encode. */
export function qrMatrix(spec: QrSpec): QrMatrix {
  const key = `${spec.ecc ?? 'M'}:${spec.text}`,
    hit = cache.get(key);
  if (hit) return hit;
  const code = QrCode.encodeText(spec.text, LEVEL[spec.ecc ?? 'M']),
    dark = Array.from({ length: code.size }, (_, y) =>
      Array.from({ length: code.size }, (_, x) => code.getModule(x, y)),
    ),
    m = { size: code.size, dark };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, m);
  return m;
}

/** Why a text cannot be a QR code, or undefined when it can. */
export function qrProblem(spec: QrSpec): string | undefined {
  if (!spec.text) return 'qr= needs the text to encode, such as qr="https://draftably.dev".';
  try {
    qrMatrix(spec);
    return undefined;
  } catch {
    const bytes = new TextEncoder().encode(spec.text).length;
    return `qr= text is too long for a QR code at qr-ecc=${spec.ecc ?? 'M'} (${bytes} bytes). Shorten it, or use qr-ecc=L.`;
  }
}

/** Side of a QR code's square, quiet zone included, at a type scale. */
export function qrSide(spec: QrSpec, scale = 1) {
  const modules = qrMatrix(spec).size + 2 * QR_QUIET,
    module = Math.max(QR_MODULE_MIN, Math.ceil(QR_TARGET / modules));
  return modules * module * scale;
}

/** Height a QR code adds over an object's title: the square, and a gap when there is a title. */
export const qrLift = (o: { qr?: QrSpec }, title: string, scale = 1) =>
  o.qr ? qrSide(o.qr, scale) + (title.trim() ? QR_GAP * scale : 0) : 0;

/**
 * The dark modules of a QR code in a square at (x, y) of `side`, quiet zone included, as path
 * data: one rectangle for each run of dark modules along a row, so the path stays short.
 */
export function qrPath(spec: QrSpec, x: number, y: number, side: number) {
  const { size, dark } = qrMatrix(spec),
    unit = side / (size + 2 * QR_QUIET),
    at = (n: number) => Math.round(n * 1000) / 1000,
    out: string[] = [];
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      if (!dark[row][col]) continue;
      let end = col;
      while (end + 1 < size && dark[row][end + 1]) end++;
      const w = at((end - col + 1) * unit);
      out.push(
        `M${at(x + (col + QR_QUIET) * unit)},${at(y + (row + QR_QUIET) * unit)}h${w}v${at(unit)}h${-w}z`,
      );
      col = end;
    }
  return out.join('');
}

/** Contrast a QR code's modules keep with the ground under them. */
export const QR_CONTRAST = 7;

/**
 * Colors for a QR code: the theme's text ink and its canvas, whichever is darker as the modules
 * and the other as a plate under them. A scanner reads dark modules on a light ground best, so a
 * box's own colors, which may be a mid-tone with white text, never draw the modules. On a pale
 * box the plate takes the box's own fill, so it doesn't show, as long as the modules keep
 * `QR_CONTRAST` against it.
 */
export function qrInks(
  text: string,
  canvas: string,
  ground?: string,
): { dark: string; light: string } {
  if (!HEX_COLOR.test(text) || !HEX_COLOR.test(canvas))
    return { dark: '#000000', light: '#FFFFFF' };
  const [dark, light] = luminance(text) <= luminance(canvas) ? [text, canvas] : [canvas, text];
  return ground &&
    HEX_COLOR.test(ground) &&
    luminance(ground) > luminance(dark) &&
    contrast(dark, ground) >= QR_CONTRAST
    ? { dark, light: ground }
    : { dark, light };
}
