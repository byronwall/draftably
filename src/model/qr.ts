import { contrast, ensureContrast, HEX_COLOR, luminance } from './appearance';
import { ICON_NAME, iconAt, type IconData } from './iconify';
import { Ecc, QrCode } from './qrcodegen';

/**
 * A node's `qr=` or a slide's `qr` block: the text a QR code encodes, and how it draws. The
 * Editor, `inspect --svg`, PNG and PDF draw the same modules from the same text (`qrMarkup`), so
 * a QR code needs no picture file and never fetches anything.
 */
export interface QrSpec {
  /** What the code encodes: the text as written, or the payload built from the fields below. */
  text: string;
  /** Error correction, from `qr-ecc=`; omitted means `M`, or `H` under a center icon. */
  ecc?: QrEcc;
  /** `qr=href`: the text is the node's own link. */
  href?: true;
  /** `qr-wifi=` and `qr-password=`: the text joins a phone to this Wi-Fi network. */
  wifi?: { ssid: string; password?: string };
  /** `qr-contact=`: the text is a contact card built from these `;`-separated parts. */
  contact?: string;
  /** `qr-size=`: the side the square aims for at scale 1, quiet zone included. */
  size?: number;
  /** `qr-style=dots`: round modules and rounded finder squares. Omitted means square modules. */
  style?: QrStyle;
  /** `qr-icon=`: an icon in the middle of the code, which the error correction reads past. */
  icon?: string;
}

export const QR_ECC = ['L', 'M', 'Q', 'H'] as const;
export type QrEcc = (typeof QR_ECC)[number];
const LEVEL: Record<QrEcc, Ecc> = { L: Ecc.LOW, M: Ecc.MEDIUM, Q: Ecc.QUARTILE, H: Ecc.HIGH };
export const QR_STYLES = ['square', 'dots'] as const;
export type QrStyle = (typeof QR_STYLES)[number];

/** Light modules round the code, inside its square: the four the QR code standard asks for. */
export const QR_QUIET = 4;
/** The side a QR code's square aims for at scale 1; a longer text gets more, smaller modules. */
export const QR_TARGET = 96;
/** The smallest module, in px at scale 1, so a long text still scans from a screen. */
export const QR_MODULE_MIN = 3;
/** Room between the square and the title under it. */
export const QR_GAP = 8;
/** The range `qr-size=` takes, in px at scale 1. */
export const QR_SIZE = { min: 48, max: 600 } as const;

/** The level a code draws at: a center icon covers modules, so it defaults to the highest. */
export const eccOf = (spec: QrSpec): QrEcc => spec.ecc ?? (spec.icon ? 'H' : 'M');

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
  const ecc = eccOf(spec),
    key = `${ecc}:${spec.text}`,
    hit = cache.get(key);
  if (hit) return hit;
  const code = QrCode.encodeText(spec.text, LEVEL[ecc]),
    dark = Array.from({ length: code.size }, (_, y) =>
      Array.from({ length: code.size }, (_, x) => code.getModule(x, y)),
    ),
    m = { size: code.size, dark };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, m);
  return m;
}

/** Why a spec cannot be a QR code, or undefined when it can. */
export function qrProblem(spec: QrSpec): string | undefined {
  if (!spec.text) return 'qr= needs the text to encode, such as qr="https://draftably.dev".';
  if (spec.icon && (eccOf(spec) === 'L' || eccOf(spec) === 'M'))
    return `A center icon covers part of the code, so it needs qr-ecc=Q or H; got qr-ecc=${eccOf(spec)}. Remove qr-ecc= to use H.`;
  try {
    qrMatrix(spec);
    return undefined;
  } catch {
    const bytes = new TextEncoder().encode(spec.text).length;
    return `qr= text is too long for a QR code at qr-ecc=${eccOf(spec)} (${bytes} bytes). Shorten it, or use qr-ecc=L.`;
  }
}

// --- Payloads -----------------------------------------------------------------------------------

/** A Wi-Fi join code, as phone cameras read it: WPA with a password, an open network without. */
export function wifiText(ssid: string, password?: string) {
  const esc = (s: string) => s.replace(/[\\;,:"]/g, '\\$&');
  return password
    ? `WIFI:T:WPA;S:${esc(ssid)};P:${esc(password)};;`
    : `WIFI:T:nopass;S:${esc(ssid)};;`;
}

const EMAIL = /^(?:mailto:)?[^\s@]+@[^\s@]+\.[^\s@]+$/i,
  WEB = /^(?:https?:\/\/|www\.)\S+$/i,
  PHONE = /^(?:tel:)?\+?[\d\s().-]+$/i;

/**
 * A contact card (vCard 3.0) from `;`-separated parts, each read by its form: an email address, a
 * web address, a phone number, then the name and an organization in that order. Returns the
 * card, or why the parts do not make one.
 */
export function contactText(parts: string): { text: string } | { error: string } {
  const usage = 'Write: qr-contact="Ada Lovelace; ada@example.com; +1 555 0100; https://ada.dev".',
    words = parts
      .split(';')
      .map(p => p.trim())
      .filter(Boolean),
    esc = (s: string) => s.replace(/[\\,;]/g, '\\$&'),
    names: string[] = [],
    lines: string[] = [];
  for (const w of words) {
    if (EMAIL.test(w)) lines.push(`EMAIL:${esc(w.replace(/^mailto:/i, ''))}`);
    else if (WEB.test(w)) lines.push(`URL:${esc(w)}`);
    else if (PHONE.test(w) && (w.match(/\d/g)?.length ?? 0) >= 5)
      lines.push(`TEL:${esc(w.replace(/^tel:/i, ''))}`);
    else names.push(w);
  }
  if (!names.length) return { error: `A contact card needs a name first. ${usage}` };
  if (names.length > 2)
    return {
      error: `A contact card takes a name and an organization; "${names[2]}" is neither an email, a web address nor a phone number. ${usage}`,
    };
  const [name, org] = names,
    split = name.split(/\s+/),
    last = split.length > 1 ? split.pop()! : '';
  return {
    text: [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N:${esc(last)};${esc(split.join(' '))};;;`,
      `FN:${esc(name)}`,
      ...(org ? [`ORG:${esc(org)}`] : []),
      ...lines,
      'END:VCARD',
    ].join('\r\n'),
  };
}

/** The fields `readQr` reads; `''` is the text. */
export const QR_FIELDS = [
  '',
  'wifi',
  'password',
  'contact',
  'ecc',
  'size',
  'style',
  'icon',
] as const;
/** A node's QR code attributes: `qr=` and `qr-<field>=`. */
export const QR_ATTRS = QR_FIELDS.map(f => (f ? `qr-${f}` : 'qr'));

/** What a file can write for a QR code, read by `readQr`: a node prefixes each name with `qr-`. */
export interface QrWord {
  value: string;
  quoted?: boolean;
}

/**
 * The QR code of a node's or a block's attributes, or undefined when it has none. `name` turns a
 * field (`''` is the text, then `wifi`, `password`, `contact`, `ecc`, `size`, `style`, `icon`)
 * into the attribute a file writes; `href` is the node's link for `qr=href`. Calls `fail` with a
 * message that says what to change.
 */
export function readQr(
  get: (key: string) => QrWord | undefined,
  name: (field: string) => string,
  fail: (message: string) => never,
  opts: { href?: string; sized?: boolean } = {},
): QrSpec | undefined {
  const at = (f: string) => get(name(f)),
    text = at(''),
    wifi = at('wifi'),
    contact = at('contact'),
    sources = [text, wifi, contact].filter(Boolean).length;
  const extras = ['password', 'ecc', 'size', 'style', 'icon'].filter(f => at(f));
  if (!sources) {
    if (extras.length)
      fail(
        `${name(extras[0])}= sets how a QR code draws. Add ${name('')}="text", or remove ${name(extras[0])}=.`,
      );
    return undefined;
  }
  if (sources > 1)
    fail(
      `A QR code takes one of ${name('')}=, ${name('wifi')}= and ${name('contact')}=. Keep one.`,
    );
  if (at('password') && !wifi)
    fail(`${name('password')}= is a Wi-Fi password. Add ${name('wifi')}="network", or remove it.`);
  const quotedOf = (w: QrWord, f: string) => {
    if (!w.quoted) fail(`Expected ${name(f)}="…" in double quotes; got ${w.value || 'nothing'}.`);
    return w.value;
  };
  let spec: QrSpec;
  if (text && !text.quoted && text.value === 'href') {
    if (!opts.href) fail(`${name('')}=href draws the node's link. Add href="https://…".`);
    spec = { text: opts.href!, href: true };
  } else if (text) {
    if (!text.quoted)
      fail(
        `Expected ${name('')}="text" in double quotes${opts.href !== undefined ? ', or qr=href for the node’s link' : ''}; got ${text.value || 'nothing'}.`,
      );
    spec = { text: text.value };
  } else if (wifi) {
    const ssid = quotedOf(wifi, 'wifi'),
      pw = at('password'),
      password = pw ? quotedOf(pw, 'password') : undefined;
    if (!ssid) fail(`${name('wifi')}= needs the network name, such as ${name('wifi')}="Guest".`);
    spec = { text: wifiText(ssid, password), wifi: { ssid, ...(password ? { password } : {}) } };
  } else {
    const parts = quotedOf(contact!, 'contact'),
      card = contactText(parts);
    if ('error' in card) fail(card.error);
    spec = { text: (card as { text: string }).text, contact: parts };
  }
  const ecc = at('ecc');
  if (ecc) {
    if (!(QR_ECC as readonly string[]).includes(ecc.value))
      fail(`Expected ${name('ecc')}=${QR_ECC.join('|')}; got ${ecc.value}.`);
    spec.ecc = ecc.value as QrEcc;
  }
  const size = at('size');
  if (size) {
    if (!opts.sized) fail(`Unknown attribute: ${name('size')}. The page decides a block's size.`);
    const n = Number(size.value);
    if (size.quoted || !Number.isFinite(n) || n < QR_SIZE.min || n > QR_SIZE.max)
      fail(`Expected ${name('size')} from ${QR_SIZE.min} to ${QR_SIZE.max} px; got ${size.value}.`);
    spec.size = Math.round(n);
  }
  const style = at('style');
  if (style) {
    if (!(QR_STYLES as readonly string[]).includes(style.value))
      fail(`Expected ${name('style')}=${QR_STYLES.join('|')}; got ${style.value}.`);
    if (style.value !== 'square') spec.style = style.value as QrStyle;
  }
  const icon = at('icon');
  if (icon) {
    if (!ICON_NAME.test(icon.value))
      fail(
        `Expected ${name('icon')}=<name> such as ${name('icon')}=wifi or ${name('icon')}=simple-icons:github; got ${icon.value}.`,
      );
    spec.icon = icon.value;
  }
  const problem = qrProblem(spec);
  if (problem) fail(problem);
  return spec;
}

/** The QR code of a stored diagram, or undefined when it is not one this version draws. */
export function normalizeQr(raw: unknown): QrSpec | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const q = raw as Record<string, unknown>;
  if (typeof q.text !== 'string') return undefined;
  const wifi = q.wifi as QrSpec['wifi'] | undefined,
    spec: QrSpec = {
      text: q.text,
      ...(QR_ECC.includes(q.ecc as QrEcc) ? { ecc: q.ecc as QrEcc } : {}),
      ...(q.href === true ? { href: true as const } : {}),
      ...(wifi && typeof wifi.ssid === 'string'
        ? {
            wifi: {
              ssid: wifi.ssid,
              ...(typeof wifi.password === 'string' ? { password: wifi.password } : {}),
            },
          }
        : {}),
      ...(typeof q.contact === 'string' ? { contact: q.contact } : {}),
      ...(typeof q.size === 'number' && q.size >= QR_SIZE.min && q.size <= QR_SIZE.max
        ? { size: q.size }
        : {}),
      ...(q.style === 'dots' ? { style: 'dots' as const } : {}),
      ...(typeof q.icon === 'string' && ICON_NAME.test(q.icon) ? { icon: q.icon } : {}),
    };
  return qrProblem(spec) ? undefined : spec;
}

// --- Geometry -----------------------------------------------------------------------------------

/** Side of a QR code's square, quiet zone included, at a type scale. */
export function qrSide(spec: QrSpec, scale = 1) {
  const modules = qrMatrix(spec).size + 2 * QR_QUIET,
    module = Math.max(QR_MODULE_MIN, Math.ceil((spec.size ?? QR_TARGET) / modules));
  return modules * module * scale;
}

/** Height a QR code adds over an object's title: the square, and a gap when there is a title. */
export const qrLift = (o: { qr?: QrSpec }, title: string, scale = 1) =>
  o.qr ? qrSide(o.qr, scale) + (title.trim() ? QR_GAP * scale : 0) : 0;

/**
 * The modules a center icon clears, as the first module and the count on a side: an odd square
 * about a fifth of the code across, so at most about 5% of its modules are lost.
 */
function qrHole(spec: QrSpec, size: number) {
  if (!spec.icon) return undefined;
  const k = Math.max(5, 2 * Math.round((size * 0.22 - 1) / 2) + 1);
  return { start: (size - k) / 2, k };
}

/** The three finder squares' top-left modules. */
const finders = (size: number) => [
  [0, 0],
  [0, size - 7],
  [size - 7, 0],
];

/**
 * The centers of a code's alignment squares (from the version, as `qrcodegen` places them), less
 * the three that would land on the finder squares.
 */
function aligns(size: number) {
  const version = (size - 17) / 4;
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2,
    step = Math.floor((version * 8 + n * 3 + 5) / (n * 4 - 4)) * 2,
    pos = [6];
  for (let p = size - 7; pos.length < n; p -= step) pos.splice(1, 0, p);
  return pos.flatMap((r, i) =>
    pos
      .filter(
        (_, j) => !((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)),
      )
      .map(c => [r, c]),
  );
}

/**
 * The dark modules of a QR code in a square at (x, y) of `side`, quiet zone included, as path
 * data. Square modules join into one rectangle for each run along a row, so the path stays short;
 * `dots` draws each data module round. A center icon's modules are left light.
 */
export function qrPath(spec: QrSpec, x: number, y: number, side: number) {
  const { size, dark } = qrMatrix(spec),
    unit = side / (size + 2 * QR_QUIET),
    at = (n: number) => Math.round(n * 1000) / 1000,
    hole = qrHole(spec, size),
    dots = spec.style === 'dots',
    inHole = (row: number, col: number) =>
      !!hole &&
      row >= hole.start &&
      row < hole.start + hole.k &&
      col >= hole.start &&
      col < hole.start + hole.k,
    // `dots` keeps the finder and alignment squares square: a scanner finds a code by their
    // corners, and OpenCV misses one whose finder squares are rounded even by half a module.
    marks = dots
      ? [
          ...finders(size).map(([r, c]) => ({ r, c, k: 7 })),
          ...aligns(size)
            .map(([r, c]) => ({ r: r - 2, c: c - 2, k: 5 }))
            .filter(m => !inHole(m.r + 2, m.c + 2)),
        ]
      : [],
    inMark = (row: number, col: number) =>
      marks.some(m => row >= m.r && row < m.r + m.k && col >= m.c && col < m.c + m.k),
    px = (col: number) => x + (col + QR_QUIET) * unit,
    py = (row: number) => y + (row + QR_QUIET) * unit,
    out: string[] = [];
  const rad = unit * 0.44;
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      if (!dark[row][col] || inHole(row, col)) continue;
      if (dots && !inMark(row, col)) {
        const cx = px(col) + unit / 2,
          cy = py(row) + unit / 2;
        out.push(
          `M${at(cx - rad)},${at(cy)}a${at(rad)},${at(rad)} 0 1,0 ${at(2 * rad)},0a${at(rad)},${at(rad)} 0 1,0 ${at(-2 * rad)},0z`,
        );
        continue;
      }
      let end = col;
      while (
        end + 1 < size &&
        dark[row][end + 1] &&
        !inHole(row, end + 1) &&
        (!dots || inMark(row, end + 1))
      )
        end++;
      const w = at((end - col + 1) * unit);
      out.push(`M${at(px(col))},${at(py(row))}h${w}v${at(unit)}h${-w}z`);
      col = end;
    }
  return out.join('');
}

// --- Color --------------------------------------------------------------------------------------

/** Contrast a QR code's modules keep with the ground under them. */
export const QR_CONTRAST = 7;

/**
 * Colors for a QR code: the theme's text ink and its canvas, whichever is darker as the modules
 * and the other as a plate under them. A scanner reads dark modules on a light ground best, so a
 * box's own colors, which may be a mid-tone with white text, never draw the modules as they are.
 * On a pale box the plate takes the box's own fill, so it doesn't show, as long as the modules
 * keep `QR_CONTRAST` against it. A box's `accent` (its `color=` family) tints the modules: the
 * accent darkened until it keeps `QR_CONTRAST` on the plate, so a green box draws a deep green
 * code that still scans.
 */
export function qrInks(
  text: string,
  canvas: string,
  ground?: string,
  accent?: string,
): { dark: string; light: string } {
  if (!HEX_COLOR.test(text) || !HEX_COLOR.test(canvas))
    return { dark: '#000000', light: '#FFFFFF' };
  const [ink, page] = luminance(text) <= luminance(canvas) ? [text, canvas] : [canvas, text],
    light =
      ground &&
      HEX_COLOR.test(ground) &&
      luminance(ground) > luminance(ink) &&
      contrast(ink, ground) >= QR_CONTRAST
        ? ground
        : page;
  if (!accent || !HEX_COLOR.test(accent)) return { dark: ink, light };
  const tint = ensureContrast(accent, light, QR_CONTRAST);
  return {
    dark: contrast(tint, light) >= QR_CONTRAST && luminance(tint) < luminance(light) ? tint : ink,
    light,
  };
}

/** The accent that tints a node's code: its stroke, when the file gave it a `color=` family. */
export const qrAccent = (style: { color?: string }, swatch: { stroke: string }) =>
  style.color && style.color !== 'auto' ? swatch.stroke : undefined;

/**
 * A QR code's SVG: the light plate, with rounded corners inside the quiet zone, the dark modules
 * and any center icon. The canvas (`NodeView`), exports (`svg-renderer`) and slides draw this one
 * markup, so they match.
 */
export function qrMarkup(
  spec: QrSpec,
  x: number,
  y: number,
  side: number,
  inks: { dark: string; light: string },
  icons: Record<string, IconData> | undefined,
  uid: string,
) {
  const { size } = qrMatrix(spec),
    unit = side / (size + 2 * QR_QUIET),
    a = (n: number) => Math.round(n * 1000) / 1000,
    hole = qrHole(spec, size);
  let icon = '';
  if (hole && spec.icon) {
    // The icon sits a module inside its cleared square, so it never touches a module.
    const s = (hole.k - 2) * unit,
      at = (QR_QUIET + hole.start + 1) * unit;
    icon = iconAt(icons, spec.icon, a(x + at), a(y + at), a(s), inks.dark, uid);
  }
  return (
    '<g class="qr">' +
    `<rect x="${a(x)}" y="${a(y)}" width="${a(side)}" height="${a(side)}" rx="${a(1.5 * unit)}" fill="${inks.light}"/>` +
    `<path d="${qrPath(spec, x, y, side)}" fill="${inks.dark}"${spec.style === 'dots' ? '' : ' shape-rendering="crispEdges"'}/>` +
    icon +
    '</g>'
  );
}
