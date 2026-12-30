/**
 * Diagram appearance: eight preset themes, color families with numeric shades, and the overrides a
 * file can set. `resolveAppearance` turns a saved appearance into the concrete colors, spacing and
 * type that sizing, the canvas and both SVG exports read, so all of them agree.
 *
 * Diagram appearance is separate from the editor's light or dark mode.
 */
import { GROUP_INSET } from '../dsl/frame';
import type { Footnote } from './footnote';
import type { Note } from './note';
import { typeProfile, type FontRole, type TypeProfile } from './fonts';
import type { FileConfig } from './link';
import type { EndMarker, MessageKind } from './markers';

export type ThemeId =
  | 'drafting'
  | 'fieldnotes'
  | 'signal'
  | 'ink'
  | 'blueprint'
  | 'cards'
  | 'bare'
  | 'shelves'
  | 'drafting-dark'
  | 'bare-dark'
  | 'shelves-dark';
export const THEME_IDS: ThemeId[] = [
  'drafting',
  'fieldnotes',
  'signal',
  'ink',
  'blueprint',
  'cards',
  'bare',
  'shelves',
];
export const DEFAULT_THEME: ThemeId = 'drafting';
/** Themes that follow a dark page, and the preset each draws as there. No file names these presets. */
const DARK_TWIN: Partial<Record<ThemeId, ThemeId>> = {
  drafting: 'drafting-dark',
  bare: 'bare-dark',
  shelves: 'shelves-dark',
};

/** Shade stops. Lower numbers are lighter and higher numbers darker, in every theme. */
export const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export type Shade = (typeof SHADES)[number];
export const isShade = (n: unknown): n is Shade => SHADES.includes(n as Shade);
/** Shade of a node that names a color without a shade. */
export const NODE_SHADE: Shade = 500;
/**
 * Shade of a member card: a node drawn in its container's family with no shade of its own. It is
 * the palest stop on the canvas side of the frame (50 in light themes, 950 in dark ones), so the
 * card stands apart from its frame by fill and keeps the family's outline and ink.
 */
export const memberShadeFor = (dark: boolean): Shade => (dark ? 950 : 50);
/**
 * Shade of a group that names a color without a shade. Groups are quiet surfaces behind nodes, so
 * this is a pale shade in light themes and a deep one in dark themes; the scale itself never flips.
 */
export const groupShadeFor = (dark: boolean): Shade => (dark ? 900 : 100);

/** Built-in color families, available in every theme. `primary` and `secondary` follow the theme. */
export const BUILT_IN_FAMILIES = [
  'primary',
  'secondary',
  'slate',
  'stone',
  'blue',
  'sky',
  'teal',
  'mint',
  'green',
  'amber',
  'orange',
  'red',
  'rose',
  'violet',
] as const;
export const isBuiltInFamily = (name: string) =>
  (BUILT_IN_FAMILIES as readonly string[]).includes(name);

export interface Swatch {
  fill: string;
  stroke: string;
  ink: string;
}

/** A file's color declaration: one shade of a family. Built-in shades may set some fields only. */
export interface ColorDefinition {
  family: string;
  shade: Shade;
  fill?: string;
  stroke?: string;
  ink?: string;
}

/**
 * How the parts of a drawing are built, apart from colors, spacing and type. Each is one setting on
 * the `theme` line, so any theme can mix them; the first choice is the default. `iconStyle`,
 * `groupTitle`, `boxes` and `spacing` change sizes, so sizing reads them too.
 */
export const STYLE_CHOICES = {
  /** An icon beside a title: small in the line of text, or large on a tinted tile at the left. */
  iconStyle: ['inline', 'tile'],
  titleAlign: ['center', 'left'],
  edgeLabels: ['plain', 'pill'],
  /** `none` leaves a group as a pale panel. */
  groupLine: ['solid', 'dashed', 'none'],
  /** A group's title in a band inside its frame, or small on the frame's top line. */
  groupTitle: ['inside', 'border'],
  grid: ['none', 'dots'],
  /**
   * With `none`, a plain box has no fill and no outline, and boxes and pills fit their words. A
   * color still draws its box, at the same size.
   */
  boxes: ['filled', 'none'],
  /** With `none`, a plain line has no arrowhead. A colored line and a written `head=` keep theirs. */
  lineEnds: ['arrow', 'none'],
  /** `tight` puts less room round a group's members and between boxes with no written `gap=`. */
  spacing: ['normal', 'tight'],
  /** `curved` opens each corner of a line as far as what is round it allows. */
  lines: ['straight', 'curved'],
} as const;
export type StyleKey = keyof typeof STYLE_CHOICES;
export type Styles = { [K in StyleKey]: (typeof STYLE_CHOICES)[K][number] };
export const STYLE_KEYS = Object.keys(STYLE_CHOICES) as StyleKey[];
export const FONT_KEYS = ['titleFont', 'detailFont', 'annotationFont'] as const;
export const COLOR_KEYS = ['canvas', 'text', 'connection'] as const;

export interface AppearanceOverrides extends Partial<Styles> {
  paddingX?: number;
  paddingY?: number;
  radius?: number;
  titleFont?: FontRole;
  /** A node title's detail lines; the title's font when unset. */
  detailFont?: FontRole;
  annotationFont?: FontRole;
  canvas?: string;
  text?: string;
  connection?: string;
  /**
   * Type, padding and corners times this. Only a slide's diagram sets it (`src/dsl/slides.ts`),
   * so the diagram is laid out at slide type; the language has no word for it.
   */
  scale?: number;
}

export interface DiagramAppearance {
  theme: ThemeId;
  overrides: AppearanceOverrides;
  colors: ColorDefinition[];
  /** What the colors mean, from `legend` statements, drawn as a key beside the diagram. */
  legend?: LegendEntry[];
  /** Title and subtitle drawn above exported images, from `diagram` and `subtitle` statements. */
  heading?: Heading;
  /** Sentences drawn on the diagram without moving it, from `note` statements. */
  notes?: Note[];
  /** Entries of the block between the drawing and the key, from `footnote` statements. */
  footnotes?: Footnote[];
  /** Panel labels from a `compare` statement: draw the old and new versions side by side. */
  compare?: {
    /** Set by `draftably compare`: the changes the older panel draws in their new version. */
    undrawn?: string;
    before: string;
    after: string;
    /** `right` sets the panels side by side, `down` stacks them; chosen by `aspect` when unset. */
    direction?: 'right' | 'down';
    /** Width over height the whole image should come closest to; 1.6 when unset. */
    aspect?: number;
  };
  /** File settings from `config` statements. */
  config?: FileConfig;
  /** Named emphasis states from `state` statements, in file order. */
  states?: EmphasisState[];
}

/** One way to draw the diagram: these objects and connections in focus, the rest faded or plain. */
export interface EmphasisState {
  id: string;
  label: string;
  /** Objects (a group brings its members) and connections in focus. */
  ids: string[];
  /** How everything else draws: faded like a context line, or as usual. */
  rest: 'dim' | 'plain';
}

export interface Heading {
  title?: string;
  subtitle?: string;
  /** Width of the frame round the drawing, from `diagram width=`; never narrower than its content. */
  width?: number;
}

/** The connection styles a `legend line` row can explain. */
export const LEGEND_LINES = ['dashed', 'solid'] as const;
export type LegendLine = (typeof LEGEND_LINES)[number];

export const isRasterData = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(value);

// Keep legend pictures portable across the browser, CLI PNG and PDF renderers.
export const isLegendImage = (value: unknown): value is string =>
  isRasterData(value) && /^data:image\/(png|jpeg);/i.test(value);

export const ICON_KEY_SHADE = 600;

/**
 * One row of the key: a color swatch (`family`), a short connection (`line`), or the mark of a
 * kind of sequence message (`message`), which the drawing adds for each kind it uses.
 */
export interface LegendEntry {
  family?: string;
  image?: string;
  /** An icon drawn alone or after the swatch, by Iconify name. */
  icon?: string;
  line?: LegendLine;
  /** With `line`: the marks at its ends, as `head=` and `tail=` draw them on an edge. */
  head?: EndMarker;
  tail?: EndMarker;
  /** With `line`: the family it draws in, as `color=` draws an edge; `shade` is its shade. */
  color?: string;
  message?: MessageKind;
  /** An activation bar, which a sequence with `activations=on` adds a row for. */
  activation?: true;
  /** Words with no swatch: a sequence's line that its rows show order, not time. */
  caption?: true;
  /** Shade of the swatch; nodes' default when omitted. */
  shade?: Shade;
  label: string;
}

export const legendFamily = (e: LegendEntry) => e.family ?? (e.line ? e.color : undefined);

export const defaultAppearance = (): DiagramAppearance => ({
  theme: DEFAULT_THEME,
  overrides: {},
  colors: [],
});

/** Limits for numeric overrides, shared by the file parser and JSON validation. */
export const OVERRIDE_LIMITS = {
  paddingX: { min: 4, max: 48 },
  paddingY: { min: 4, max: 48 },
  radius: { min: 0, max: 24 },
} as const;

export const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

// --- Presets -----------------------------------------------------------------------------------

interface Preset {
  label: string;
  description: string;
  dark: boolean;
  canvas: string;
  text: string;
  muted: string;
  connection: string;
  /** A plain line's stroke, where it is quieter than its label (`connection`). */
  line?: string;
  node: Swatch;
  group: Swatch;
  paddingX: number;
  paddingY: number;
  radius: number;
  shadow: boolean;
  titleFont: FontRole;
  /** Detail lines' font, when it is not the title's. */
  detailFont?: FontRole;
  annotationFont: FontRole;
  /** Where this theme leaves the default style. */
  style?: Partial<Styles>;
  titleSize: number;
  titleLine: number;
  annotationSize: number;
  /** Chroma multiplier for the built-in families: how saturated this theme's colors are. */
  chroma: number;
  /** Anchor colors for `primary` and `secondary`, at the shade they appear as. */
  primary: [string, Shade];
  secondary: [string, Shade];
  /** Hue and chroma for built-in families this theme draws in its own way. */
  hues?: Partial<Record<string, [number, number]>>;
}

/** What `bare` and its dark preset share: every size, so a page's scheme never moves a box. */
const BARE = {
  paddingX: 5,
  paddingY: 5,
  radius: 6,
  shadow: false,
  titleFont: 'sans',
  annotationFont: 'sans',
  style: {
    iconStyle: 'tile',
    titleAlign: 'left',
    boxes: 'none',
    lineEnds: 'none',
    spacing: 'tight',
  },
  titleSize: 13,
  titleLine: 16,
  annotationSize: 11,
  chroma: 0.95,
} satisfies Partial<Preset>;
const SHELVES = { ...BARE, style: { ...BARE.style, groupLine: 'none' } } satisfies Partial<Preset>;

export const PRESETS: Record<ThemeId, Preset> = {
  drafting: {
    label: 'Drafting',
    description: 'Navy ink on cool paper, with drafting blue and marker gold',
    dark: false,
    canvas: '#F7F7F4',
    text: '#1B2433',
    muted: '#586172',
    connection: '#39414F',
    node: { fill: '#FFFFFF', stroke: '#C3C8CF', ink: '#1B2433' },
    group: { fill: '#EEEFEB', stroke: '#D5D8DC', ink: '#363F4D' },
    paddingX: 12,
    paddingY: 20,
    radius: 4,
    shadow: false,
    titleFont: 'sans',
    annotationFont: 'sans',
    titleSize: 13,
    titleLine: 16,
    annotationSize: 11,
    chroma: 0.9,
    primary: ['#2754A6', 700],
    secondary: ['#F0B43C', 400],
  },
  fieldnotes: {
    label: 'Fieldnotes',
    description: 'Editorial serif titles on warm paper, indigo and terracotta',
    dark: false,
    canvas: '#F6F1E6',
    text: '#2F2B24',
    muted: '#6B6559',
    connection: '#57503F',
    node: { fill: '#FFFCF5', stroke: '#CFC4AF', ink: '#2F2B24' },
    group: { fill: '#EEE7D8', stroke: '#D8CDB8', ink: '#4A4539' },
    paddingX: 18,
    paddingY: 22,
    radius: 3,
    shadow: false,
    titleFont: 'serif',
    annotationFont: 'sans',
    titleSize: 15,
    titleLine: 19,
    annotationSize: 11,
    chroma: 0.72,
    primary: ['#34507F', 700],
    secondary: ['#B5532F', 600],
    hues: { green: [150, 0.1], amber: [80, 0.12], violet: [320, 0.1] },
  },
  signal: {
    label: 'Signal',
    description: 'Color-blind-safe Okabe–Ito hues on white, with monospace annotations',
    dark: false,
    canvas: '#FFFFFF',
    text: '#16202B',
    muted: '#4F5B68',
    connection: '#3B4652',
    node: { fill: '#F5F7F9', stroke: '#C3CAD3', ink: '#16202B' },
    group: { fill: '#F6F8FA', stroke: '#D9DEE4', ink: '#2A3644' },
    paddingX: 16,
    paddingY: 20,
    radius: 6,
    shadow: false,
    titleFont: 'sans',
    annotationFont: 'mono',
    titleSize: 13,
    titleLine: 16,
    annotationSize: 10.5,
    chroma: 1,
    primary: ['#0067A5', 600],
    secondary: ['#E69F00', 500],
    // After Okabe & Ito's set: blue, sky blue, bluish green, orange, vermilion, reddish purple.
    hues: {
      blue: [248, 0.15],
      sky: [237, 0.11],
      green: [163, 0.13],
      mint: [172, 0.1],
      amber: [82, 0.15],
      orange: [55, 0.16],
      red: [36, 0.18],
      rose: [350, 0.13],
    },
  },
  ink: {
    label: 'Ink',
    description: 'Sumi ink tones with indigo and a vermilion seal, generous spacing',
    dark: false,
    canvas: '#F8F6F1',
    text: '#1A1A1A',
    muted: '#625F5A',
    connection: '#3B3A38',
    node: { fill: '#FFFFFF', stroke: '#C8C5BF', ink: '#1A1A1A' },
    group: { fill: '#EFECE5', stroke: '#D9D5CC', ink: '#3F3D39' },
    paddingX: 22,
    paddingY: 26,
    radius: 3,
    shadow: false,
    titleFont: 'sans',
    annotationFont: 'sans',
    titleSize: 14,
    titleLine: 19,
    annotationSize: 11.5,
    chroma: 0.6,
    primary: ['#2B3A55', 900],
    secondary: ['#C23B22', 600],
  },
  // The default theme on a dark page: the same type, spacing and families as drafting, so it
  // draws every box in the same place. Graphite surfaces, lighter than the canvas the higher
  // they sit, with drafting blue and marker gold lifted to read on them. Not a file's theme.
  'drafting-dark': {
    label: 'Drafting dark',
    description: 'Drafting on a graphite page, for a dark host',
    dark: true,
    canvas: '#16191E',
    text: '#E7EAEF',
    muted: '#9BA3B0',
    connection: '#AEB6C2',
    node: { fill: '#21252C', stroke: '#3D4450', ink: '#E7EAEF' },
    group: { fill: '#1B1F25', stroke: '#30363F', ink: '#C8CED8' },
    paddingX: 12,
    paddingY: 20,
    radius: 4,
    shadow: false,
    titleFont: 'sans',
    annotationFont: 'sans',
    titleSize: 13,
    titleLine: 16,
    annotationSize: 11,
    chroma: 0.9,
    primary: ['#7FA4E6', 300],
    secondary: ['#F0B43C', 400],
  },
  blueprint: {
    label: 'Blueprint',
    description: 'White lines on blueprint blue, cyan and yellow, monospace titles',
    dark: true,
    canvas: '#13233D',
    text: '#EAF1FB',
    muted: '#A6B8D2',
    connection: '#A9C2E6',
    node: { fill: '#1B3154', stroke: '#45679B', ink: '#EAF1FB' },
    group: { fill: '#172A48', stroke: '#2F4C78', ink: '#CFDCEF' },
    paddingX: 16,
    paddingY: 20,
    radius: 3,
    shadow: false,
    titleFont: 'mono',
    annotationFont: 'sans',
    titleSize: 12.5,
    titleLine: 17,
    annotationSize: 11,
    chroma: 0.85,
    primary: ['#7FC4F2', 300],
    secondary: ['#F2C14E', 300],
  },
  cards: {
    label: 'Cards',
    description: 'White cards with icon tiles, dashed frames and boxed labels on a dotted page',
    dark: false,
    canvas: '#FCFCFD',
    text: '#18181B',
    muted: '#5B6472',
    connection: '#475569',
    node: { fill: '#FFFFFF', stroke: '#CBD2DC', ink: '#18181B' },
    group: { fill: '#F6F7F9', stroke: '#C6CDD8', ink: '#3F4A5A' },
    paddingX: 10,
    paddingY: 11,
    radius: 10,
    shadow: false,
    titleFont: 'sans',
    detailFont: 'mono',
    annotationFont: 'mono',
    style: {
      iconStyle: 'tile',
      titleAlign: 'left',
      edgeLabels: 'pill',
      groupLine: 'dashed',
      groupTitle: 'border',
      grid: 'dots',
    },
    titleSize: 12.5,
    titleLine: 16,
    annotationSize: 10,
    chroma: 1,
    primary: ['#2563EB', 600],
    secondary: ['#EA580C', 500],
  },
  bare: {
    label: 'Bare',
    description: 'Icons and words with no boxes, on quiet lines',
    dark: false,
    canvas: '#FFFFFF',
    text: '#14161A',
    muted: '#5F6570',
    connection: '#5B626E',
    line: '#9AA1AC',
    node: { fill: '#F3F4F6', stroke: '#D5D8DE', ink: '#14161A' },
    group: { fill: '#F6F7F9', stroke: '#D9DCE2', ink: '#3F4652' },
    ...BARE,
    primary: ['#2B62D9', 600],
    secondary: ['#E8A317', 400],
  },
  // `bare` on a dark page: the same type and spacing, so nothing moves.
  'bare-dark': {
    label: 'Bare dark',
    description: 'Bare on a near-black page, for a dark host',
    dark: true,
    canvas: '#0B0C0F',
    text: '#F2F3F5',
    muted: '#9AA0AA',
    connection: '#9AA0AA',
    line: '#565B66',
    node: { fill: '#191B20', stroke: '#3A3E47', ink: '#F2F3F5' },
    group: { fill: '#121419', stroke: '#30343C', ink: '#C6CAD2' },
    ...BARE,
    primary: ['#8FB4F5', 300],
    secondary: ['#F0B43C', 400],
  },
  shelves: {
    label: 'Shelves',
    description: 'Icons and words on pale panels, one panel per group',
    dark: false,
    canvas: '#FFFFFF',
    text: '#14161A',
    muted: '#5A606B',
    connection: '#565D69',
    line: '#8A919D',
    node: { fill: '#FFFFFF', stroke: '#D5D8DE', ink: '#14161A' },
    group: { fill: '#F1F3F5', stroke: '#D9DCE2', ink: '#565D69' },
    ...SHELVES,
    primary: ['#1F7A6B', 600],
    secondary: ['#E8A317', 400],
  },
  // `shelves` on a dark page: the same type and spacing, so nothing moves.
  'shelves-dark': {
    label: 'Shelves dark',
    description: 'Shelves on a near-black page, for a dark host',
    dark: true,
    canvas: '#0B0C0F',
    text: '#F2F3F5',
    muted: '#9AA0AA',
    connection: '#9AA0AA',
    line: '#666C78',
    node: { fill: '#24272E', stroke: '#454A55', ink: '#F2F3F5' },
    group: { fill: '#16181D', stroke: '#30343C', ink: '#A9AEB8' },
    ...SHELVES,
    primary: ['#6FD0BC', 300],
    secondary: ['#F0B43C', 400],
  },
};

/**
 * The appearance to draw on a page of this scheme. The default theme follows the page, with or
 * without a `theme drafting` line and its size and font overrides: dark draws it as
 * `drafting-dark`. `theme bare` follows it too. Another named theme, a `theme-color` line or a color override on the `theme`
 * line keeps the file's colors on every page.
 */
export function forScheme(appearance: DiagramAppearance, dark: boolean): DiagramAppearance {
  const o = appearance.overrides,
    twin = DARK_TWIN[appearance.theme];
  if (!dark || !twin || appearance.colors.length) return appearance;
  if (o.canvas !== undefined || o.text !== undefined || o.connection !== undefined)
    return appearance;
  // A legend swatch for member cards shows the card shade, which is the other end of the ramp.
  const light = memberShadeFor(false),
    legend = appearance.legend?.map(e =>
      e.shade === light ? { ...e, shade: memberShadeFor(true) } : e,
    );
  return { ...appearance, theme: twin, ...(legend ? { legend } : {}) };
}

/** Whether a file draws on a dark page: its theme is dark, or its `canvas=` is. */
export const isDark = (a: DiagramAppearance): boolean => presetOn(a.theme, a.overrides.canvas).dark;

/**
 * A theme's preset on a canvas color. A light theme on a dark canvas takes dark surfaces made from
 * that canvas, and the inks of its own dark preset or the default theme's: its own white boxes would glare there, and pale
 * text on them could not be read.
 */
function presetOn(theme: ThemeId, canvas?: string): Preset {
  const p = PRESETS[theme] ?? PRESETS[DEFAULT_THEME];
  if (p.dark || !canvas || luminance(canvas) > 0.18) return p;
  const { text, muted, connection, line } = PRESETS[DARK_TWIN[theme] ?? 'drafting-dark'],
    at = (t: number) => mixColors(canvas, text, t);
  return {
    ...p,
    dark: true,
    canvas,
    text,
    muted,
    connection,
    line,
    node: { fill: at(0.08), stroke: at(0.25), ink: text },
    group: { fill: at(0.035), stroke: at(0.2), ink: at(0.8) },
  };
}

// --- Color math (OKLCH) ------------------------------------------------------------------------

type Lch = [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, c => c + c) : hex;
  return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

function hexToLch(hex: string): Lch {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

function lchToLinear([L, C, H]: Lch): [number, number, number] {
  const a = C * Math.cos((H * Math.PI) / 180),
    b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH to hex, lowering chroma until the color is inside sRGB. */
function lchToHex([L, C, H]: Lch): string {
  let c = C,
    rgb = lchToLinear([L, c, H]);
  while (c > 0 && rgb.some(v => v < -0.0005 || v > 1.0005)) {
    c = Math.max(0, c - 0.004);
    rgb = lchToLinear([L, c, H]);
  }
  return (
    '#' +
    rgb
      .map(v =>
        Math.round(Math.min(1, Math.max(0, fromLinear(Math.min(1, Math.max(0, v))))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
      .toUpperCase()
  );
}

/** WCAG relative luminance and contrast ratio. */
export function luminance(hex: string) {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** `a` moved toward `b` by `t` (0–1), in sRGB. */
export function mixColors(a: string, b: string, t: number) {
  const x = hexToRgb(a),
    y = hexToRgb(b);
  return (
    '#' +
    x
      .map((v, i) =>
        Math.round((v + (y[i] - v) * t) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
      .toUpperCase()
  );
}

export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Lightness of each shade, light to dark. Shades fall in two bands with no mid-tones between
 * them: 50–300 are pale fills with dark text, 400–950 are fills dark enough for white text.
 * Mid-tone fills read poorly with either ink, so the scale steps over them.
 */
const LIGHTNESS: Record<Shade, number> = {
  50: 0.975,
  100: 0.945,
  200: 0.9,
  300: 0.84,
  400: 0.62,
  500: 0.56,
  600: 0.5,
  700: 0.44,
  800: 0.38,
  900: 0.32,
  950: 0.26,
};
const isPale = (s: Shade) => s <= 300;

/**
 * Warm hues (orange, amber, gold) turn rust and brown when darkened for white text, so their 400
 * and 500 stay bright and carry dark text instead. 600 and darker carry white text as usual. This
 * also sets orange apart from red by lightness, which red-green color blindness keeps. Bright
 * amber keeps its full chroma, so it reads as a clear yellow and not as ochre.
 */
const isWarm = (H: number) => H >= 45 && H <= 110;
const BRIGHT: Partial<Record<Shade, number>> = { 400: 0.8, 500: 0.74 };
/**
 * Orange sits a step darker and amber a step lighter, so the two stay apart without hue. Amber's
 * pale shades rise with it (`paleLift` at 300, less toward 50), which leaves room for a clear
 * yellow at 400 and 500 below them.
 */
const isAmber = (H: number, C: number) => isWarm(H) && H >= 65 && C >= 0.08;
const brightAt = (shade: Shade, H: number, C: number) =>
  BRIGHT[shade] === undefined
    ? undefined
    : BRIGHT[shade] + (H < 65 ? -0.07 : isAmber(H, C) ? 0.06 : 0);
const paleLift = (shade: Shade, H: number, C: number) => (isAmber(H, C) ? (0.07 * shade) / 300 : 0);
const isBright = (shade: Shade, H: number) => isWarm(H) && shade in BRIGHT;
const darkInked = (s: Shade, H: number) => isPale(s) || isBright(s, H);

/** Contrast targets (WCAG ratios) every generated color meets. */
export const CONTRAST = {
  /** Dark title text on a pale fill. */
  paleInk: 7,
  /** White title text on a dark fill. */
  darkInk: 4.5,
  /** A shape's outline against the canvas when its fill alone does not separate it. */
  outline: 3,
  /** Connection lines and connection label text against the canvas. */
  connection: 4.5,
  /** A group's frame against the canvas. */
  frame: 2,
} as const;

/** How much of a family's chroma a shade carries: pale and very dark shades are quieter. */
const chromaAt = (L: number) => Math.max(0.18, 1 - ((L - 0.6) / 0.42) ** 2);

/**
 * Hue and chroma of the built-in families. Green leans blue and red leans orange, so the pair
 * stays apart for red-green color blindness; violet sits away from blue for the same reason.
 */
const FAMILY_HUES: Record<string, [number, number]> = {
  slate: [255, 0.03],
  stone: [70, 0.02],
  blue: [258, 0.14],
  sky: [232, 0.1],
  teal: [195, 0.085],
  mint: [168, 0.09],
  green: [155, 0.12],
  amber: [84, 0.14],
  orange: [50, 0.15],
  red: [32, 0.17],
  rose: [358, 0.12],
  violet: [305, 0.13],
};

const DARK_INK = (h: number): string => lchToHex([0.24, 0.035, h]);
const LIGHT_INK = '#FFFFFF';

/**
 * Move a color's lightness away from `against` until it reaches `min` contrast with it. Colors
 * that already meet the target are returned unchanged.
 */
export function ensureContrast(color: string, against: string, min: number): string {
  if (contrast(color, against) >= min) return color;
  const [L, C, H] = hexToLch(color),
    step = luminance(against) > 0.18 ? -0.01 : 0.01;
  let out = color;
  for (let l = L; l > 0 && l < 1 && contrast(out, against) < min; l += step)
    out = lchToHex([l, C, H]);
  return out;
}

/**
 * One shade starting at lightness `L`: a fill that meets its ink target, and an outline visible on
 * the canvas. Returns the lightness the fill ended at.
 */
function swatchAt(
  shade: Shade,
  start: number,
  C: number,
  H: number,
  canvas: string,
  dark: boolean,
  fixed?: string,
): { swatch: Swatch; L: number } {
  const pale = darkInked(shade, H),
    ink = pale ? DARK_INK(H) : LIGHT_INK,
    target = isPale(shade) ? CONTRAST.paleInk : CONTRAST.darkInk,
    chroma = (l: number) => C * (isAmber(H, C) && isBright(shade, H) ? 1 : chromaAt(l));
  let L = fixed ? hexToLch(fixed)[0] : start,
    fill = fixed ?? lchToHex([L, chroma(L), H]);
  while (contrast(fill, ink) < target && L > 0.05 && L < 0.995) {
    L += pale ? 0.005 : -0.01;
    fill = lchToHex([L, chroma(L), H]);
  }
  const edge = pale ? L - 0.2 : dark ? L + 0.14 : L - 0.08;
  let stroke = lchToHex([edge, C * chromaAt(edge) * 1.1, H]);
  if (contrast(fill, canvas) < CONTRAST.outline)
    stroke = ensureContrast(stroke, canvas, CONTRAST.outline);
  return { swatch: { fill, stroke, ink }, L };
}

/** Lightness step between neighboring dark shades, so every stop stays distinct. */
const DARK_STEP = 0.055;

/** A family's shades in order; each fill is darker than the one before. */
function ramp(H: number, C: number, canvas: string, dark: boolean, anchor?: [string, Shade]) {
  const out = new Map<Shade, Swatch>();
  let previous = 1;
  for (const shade of SHADES) {
    const bright = isWarm(H) ? brightAt(shade, H, C) : undefined;
    const start = isPale(shade)
      ? LIGHTNESS[shade] + paleLift(shade, H, C)
      : Math.min(bright ?? LIGHTNESS[shade], previous - DARK_STEP);
    let next = swatchAt(
      shade,
      start,
      C,
      H,
      canvas,
      dark,
      anchor?.[1] === shade ? anchor[0] : undefined,
    );
    // An anchor that would break the order gives way to the generated shade.
    if (next.L >= previous - 0.01) next = swatchAt(shade, start, C, H, canvas, dark);
    previous = next.L;
    out.set(shade, next.swatch);
  }
  return out;
}

/** A ramp through a theme's anchor color, which sits at its shade when it meets the targets. */
function anchoredRamp([color, at]: [string, Shade], canvas: string, dark: boolean) {
  const [L, C, H] = hexToLch(color);
  return ramp(H, C / chromaAt(L), canvas, dark, [color.toUpperCase(), at]);
}

const presetFamilies = new Map<string, Map<string, Map<Shade, Swatch>>>();

/** The built-in families of a preset on a canvas color, generated once. */
export function builtInFamilies(
  theme: ThemeId,
  canvas = PRESETS[theme].canvas,
): Map<string, Map<Shade, Swatch>> {
  const key = theme + canvas;
  let families = presetFamilies.get(key);
  if (!families) {
    const p = presetOn(theme, canvas);
    families = new Map([
      ['primary', anchoredRamp(p.primary, canvas, p.dark)],
      ['secondary', anchoredRamp(p.secondary, canvas, p.dark)],
    ]);
    for (const [name, hue] of Object.entries(FAMILY_HUES)) {
      const [h, c] = p.hues?.[name] ?? hue;
      families.set(name, ramp(h, c * p.chroma, canvas, p.dark));
    }
    // A long-lived host (the render service) sees many canvas colors; keep the newest 64.
    if (presetFamilies.size >= 64) presetFamilies.delete(presetFamilies.keys().next().value!);
    presetFamilies.set(key, families);
  }
  return families;
}

// --- Resolution --------------------------------------------------------------------------------

export interface ResolvedAppearance {
  theme: ThemeId;
  dark: boolean;
  canvas: string;
  text: string;
  muted: string;
  connection: string;
  /** A plain line's stroke: `connection`, or quieter in a theme that says so. Its label keeps `connection`. */
  line: string;
  /** Default node and group colors when nothing names a family. */
  node: Swatch;
  group: Swatch;
  paddingX: number;
  paddingY: number;
  radius: number;
  shadow: boolean;
  title: TypeProfile;
  /** A node title's detail lines (after its first `\n`): a step smaller and lighter. */
  detail: TypeProfile;
  groupTitle: TypeProfile;
  annotation: TypeProfile;
  style: Styles;
  /** Color of the page's dots, with `grid=dots`. */
  grid?: string;
  /** Space above a group's content; a title inside the frame sits in it. */
  groupHeader: number;
  /** Space between a group's frame and its content, on the sides and bottom. */
  groupInset: number;
  /** Every family and the shades it defines: built-in ones plus the file's own. */
  families: Map<string, Map<Shade, Swatch>>;
  custom: Set<string>;
  /** Strike a removed object's title through (`config strike-removed=on`). */
  strikeRemoved: boolean;
  /** The `scale` override: 1 except in a slide's diagram. Code type reads it (`codeType`). */
  scale: number;
}

/** What `size=` does to a node: how much larger its type and its icon draw than the theme's. */
const NODE_SIZES = {
  large: { type: 1.25, icon: 1.7 },
  small: { type: 0.88, icon: 0.88 },
} as const;
export type NodeSize = keyof typeof NODE_SIZES;
export const isNodeSize = (v: unknown): v is NodeSize => v === 'large' || v === 'small';

const sized = new WeakMap<ResolvedAppearance, Partial<Record<NodeSize, ResolvedAppearance>>>();

/** The look a node of this `size=` is measured and drawn with; the theme's own without one. */
export function sizedLook(look: ResolvedAppearance, size?: NodeSize): ResolvedAppearance {
  if (!size) return look;
  const known = sized.get(look) ?? {};
  sized.set(look, known);
  const { type, icon } = NODE_SIZES[size],
    scale = (t: TypeProfile): TypeProfile => ({
      ...t,
      size: Math.round(t.size * type * 10) / 10,
      lineHeight: Math.round(t.lineHeight * type),
    });
  return (known[size] ??= {
    ...look,
    title: scale(look.title),
    detail: scale(look.detail),
    scale: look.scale * icon,
  });
}

/** Least space above a group's content when its title is on the frame's line. */
const BORDER_HEADER = 28;
/** Space between a group's frame and its content, by `spacing=`. */
const GROUP_INSETS = { normal: GROUP_INSET, tight: 14 } as const;
/** Height of a group's title band, derived from the title's line height. */
export const groupHeaderFor = (lineHeight: number, spacing: Styles['spacing'] = 'normal') =>
  Math.round(lineHeight + (spacing === 'tight' ? 18 : 32));

const cache = new Map<string, ResolvedAppearance>();

/** Preset values, then file overrides. Omitted fields inherit from the preset. */
export function resolveAppearance(appearance?: DiagramAppearance): ResolvedAppearance {
  const a = appearance ?? defaultAppearance();
  const key = JSON.stringify(a);
  const known = cache.get(key);
  if (known) return known;
  const o = a.overrides,
    p = presetOn(a.theme, o.canvas),
    k = o.scale ?? 1;
  const titleFont = o.titleFont ?? p.titleFont,
    annotationFont = o.annotationFont ?? p.annotationFont;
  const detailFont = o.detailFont ?? p.detailFont ?? titleFont,
    style = Object.fromEntries(
      STYLE_KEYS.map(key => [key, o[key] ?? p.style?.[key] ?? STYLE_CHOICES[key][0]]),
    ) as Styles;
  const canvas = o.canvas ?? p.canvas,
    text = o.text ?? ensureContrast(p.text, canvas, 7),
    connection = o.connection ?? ensureContrast(p.connection, canvas, CONTRAST.connection);
  const families = new Map(
    [...builtInFamilies(a.theme, canvas)].map(([name, shades]) => [name, new Map(shades)]),
  );
  const custom = new Set<string>();
  for (const c of a.colors) {
    if (!families.has(c.family)) {
      families.set(c.family, new Map());
      custom.add(c.family);
    }
    const shades = families.get(c.family)!,
      base = shades.get(c.shade);
    if (base || (c.fill && c.stroke && c.ink))
      shades.set(c.shade, {
        fill: c.fill ?? base!.fill,
        stroke: c.stroke ?? base!.stroke,
        ink: c.ink ?? base!.ink,
      });
  }
  const title = typeProfile(titleFont, true, p.titleSize * k, Math.round(p.titleLine * k)),
    border = style.groupTitle === 'border',
    noteLine = Math.round(p.annotationSize * 1.4 * k),
    // Mono letters are wide, so a mono detail under another title face steps down further.
    step = detailFont === 'mono' && titleFont !== 'mono' ? 2.5 : 1;
  const resolved: ResolvedAppearance = {
    theme: a.theme,
    dark: p.dark,
    // Preset colors are held to the contrast targets against the actual canvas; colors the file
    // sets explicitly are used exactly as written.
    canvas,
    text,
    muted: ensureContrast(p.muted, canvas, CONTRAST.connection),
    connection,
    line: o.connection ?? (p.line ? ensureContrast(p.line, canvas, CONTRAST.outline) : connection),
    node: {
      fill: p.node.fill,
      stroke: ensureContrast(p.node.stroke, canvas, CONTRAST.outline),
      ink: o.text ?? ensureContrast(p.node.ink, p.node.fill, CONTRAST.paleInk),
    },
    group: {
      fill: p.group.fill,
      stroke: ensureContrast(p.group.stroke, canvas, CONTRAST.frame),
      ink: ensureContrast(p.group.ink, p.group.fill, CONTRAST.paleInk),
    },
    paddingX: o.paddingX ?? Math.round(p.paddingX * k),
    paddingY: o.paddingY ?? Math.round(p.paddingY * k),
    radius: o.radius ?? Math.round(p.radius * k),
    shadow: p.shadow,
    title,
    detail: typeProfile(
      detailFont,
      false,
      (p.titleSize - step) * k,
      Math.round((p.titleLine - 1) * k),
    ),
    // A title on the frame's line is a caption, so it takes the annotation's face and size.
    groupTitle: border ? typeProfile(annotationFont, true, p.annotationSize * k, noteLine) : title,
    annotation: typeProfile(annotationFont, false, p.annotationSize * k, noteLine),
    style,
    ...(style.grid === 'dots' ? { grid: mixColors(canvas, text, 0.15) } : {}),
    // Two nested titles, each centred on its own line, stay clear of each other in a slide's large type.
    groupHeader: border
      ? Math.max(BORDER_HEADER, noteLine + 8)
      : groupHeaderFor(title.lineHeight, style.spacing),
    groupInset: GROUP_INSETS[style.spacing],
    families,
    custom,
    strikeRemoved: !!a.config?.strikeRemoved,
    scale: k,
  };
  if (cache.size > 50) cache.clear();
  cache.set(key, resolved);
  return resolved;
}

/**
 * Colors for an object. `family` is a family name, or `auto` for the theme's default surface; an
 * omitted shade is 500 for nodes and 100 for groups. Unknown families or shades fall back to the
 * default surface; the file parser reports them before they get here.
 */
export function swatchFor(
  r: ResolvedAppearance,
  family: string | undefined,
  shade: Shade | undefined,
  kind: 'node' | 'group' = 'node',
): Swatch {
  const surface = kind === 'group' ? r.group : r.node;
  if (!family || family === 'auto') {
    if (shade === undefined) return surface;
    family = 'slate';
  }
  return (
    r.families.get(family)?.get(shade ?? (kind === 'group' ? groupShadeFor(r.dark) : NODE_SHADE)) ??
    surface
  );
}

/**
 * The ink of a line drawn in a color family (`edge color=`, a colored `legend line`, a timeline
 * link): the family's node shade, or `shade`, held to 4.5:1 on `backdrop` so its label reads as
 * text. Every renderer takes a colored line's ink from here, so they all agree.
 */
export const lineInk = (
  look: ResolvedAppearance,
  family: string,
  shade?: Shade,
  backdrop: string = look.canvas,
) => ensureContrast(swatchFor(look, family, shade ?? NODE_SHADE).fill, backdrop, 4.5);

/**
 * The quiet panel behind notes and a sequence diagram: slate 50 in light themes, and the theme's
 * own group surface in dark ones, so the theme's text ink reads on it.
 */
export const panelSwatch = (r: ResolvedAppearance) =>
  r.dark ? r.group : swatchFor(r, 'slate', 50, 'group');

/** Bands and dividers drawn over that panel. */
export const bandSwatch = (r: ResolvedAppearance) =>
  r.dark ? r.group : swatchFor(r, 'slate', 100, 'group');

/** Ink for a link in a note or footnote, held to 4.5:1 on `against`. */
export const linkInk = (r: ResolvedAppearance, against: string) =>
  ensureContrast(swatchFor(r, 'primary', r.dark ? 300 : 700).fill, against, CONTRAST.connection);

/** Shades a family defines, in numeric order. */
export const shadesOf = (r: ResolvedAppearance, family: string): Shade[] =>
  SHADES.filter(s => r.families.get(family)?.has(s));
