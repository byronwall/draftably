import {
  ensureContrast,
  groupHeaderFor as titleBandFor,
  mixColors,
  resolveAppearance,
  sizedLook,
  type ResolvedAppearance,
} from './appearance';
import { CELLS_TITLE_CHROME, GROUP_TITLE_CHROME } from '../dsl/frame';
import { measureText, truncateText, wrapLines, type TypeProfile } from './fonts';
import { rectUnion } from './geometry';
import type { Diagram, LabelMode, Point, Rect, ShapeKind } from './types';
import { findGroup, findNode, isCell, styleOf } from './graph';
import { LINK_MARK_SIZE } from './link';
import { defaultShapeSize } from './styles';
import type { Status } from './status';
import { qrLift, qrSide, type QrSpec } from './qr';

/**
 * Room for a shape's title. Every size, wrap and overflow decision goes through these functions,
 * in the compiler, the canvas and the CLI alike.
 */
export interface TitleArea {
  /** Line width available to the title. */
  width: number;
  /** Tallest text block that fits inside the shape at its current height. */
  maxHeight: number;
}

/**
 * A node's icon has one size in every theme, so colors never move a box. Before the title it is
 * `ICON_SIZE` square, `ICON_GAP` from the text; with `icon-pos=top` it is an `ICON_TILE` square,
 * `ICON_TILE_GAP` over the text.
 */
export const ICON_SIZE = 18,
  ICON_GAP = 8,
  ICON_TILE = 32,
  ICON_TILE_GAP = 6;
/** Width an icon before the title takes from the line. */
export const ICON_ROOM = ICON_SIZE + ICON_GAP;
/** Height a tile icon adds over the title. */
export const ICON_TILE_ROOM = ICON_TILE + ICON_TILE_GAP;

/**
 * `icon-style=tile`: a tinted tile at the left of a box or pill, `gap` from the text, holding an
 * icon `icon` square.
 */
export const CARD_TILE = { size: 30, icon: 20, gap: 9, radius: 6 };

/** Fill of an icon's tile: the card's own fill, a little toward its ink. */
export const tileFill = (c: { fill: string; ink: string }) => mixColors(c.fill, c.ink, 0.07);

/**
 * The dash of a boxed group's frame, with `group-line=dashed`. In a change diagram dashes mean
 * removed, so a marked group keeps its mark's own line.
 */
export const groupDash = (r: ResolvedAppearance, status?: Status) =>
  r.style.groupLine === 'dashed' && !status ? '4 3' : undefined;

/**
 * Whether a group draws as a panel with no line (`group-line=none`). A marked group, a lane, a
 * `cells` group and a group inside another keep theirs: only the line sets them apart.
 */
export const isUnlined = (doc: Diagram, r: ResolvedAppearance, id: string) => {
  const c = doc.layout.containers[id],
    up = findGroup(doc, findGroup(doc, id)?.parentId ?? '');
  return (
    r.style.groupLine === 'none' &&
    !doc.styles[id]?.status &&
    !c?.lane &&
    !c?.cellsBand &&
    (!up || up.frame === 'none')
  );
};

/** The spot whose surface a title's patch takes: just outside the frame, over the patch. */
export const tabPoint = (frame: Rect, tab: Rect) => ({
  x: frame.x + tab.x + tab.w / 2,
  y: frame.y + tab.y / 2,
});

/**
 * A group's title ink. A title on the frame's line sits on what is around the group, not on its
 * fill, so there the ink moves until it reads on that surface.
 */
export const titleInkOver = (title: GroupTitle, ink: string, around: () => string) =>
  title.tab ? ensureContrast(ink, around(), 4.5) : ink;

type Iconed = { icon?: string; iconPos?: string };

/** Whether an object's icon stands on a tile at its left. */
const onTile = (o: Iconed, shape: ShapeKind, r: ResolvedAppearance) =>
  r.style.iconStyle === 'tile' &&
  !!o.icon &&
  o.iconPos !== 'top' &&
  (shape === 'box' || shape === 'pill');

/** Line width an object's icon takes from its title: only an icon before the title takes any. */
export const iconRoom = (o: Iconed, shape: ShapeKind, r: ResolvedAppearance) =>
  !o.icon || o.iconPos === 'top'
    ? 0
    : (onTile(o, shape, r) ? CARD_TILE.size + CARD_TILE.gap : ICON_ROOM) * r.scale;

/**
 * A service icon, as cloud diagrams draw one: a node with no box, its icon over its name. The icon
 * sits in the middle of the node's rectangle, so lines meet the icon and boxes line up with it.
 */
export const isService = (o: Iconed, shape: ShapeKind) =>
  shape === 'text' && !!o.icon && o.iconPos === 'top';

/**
 * Space under a service icon's name with `boxes=none`, where lines run on to the words, so a line
 * below clears the letters' tails.
 */
const SERVICE_FOOT = 3;

/** Height of a service icon's rectangle: the icon, and room for the name below and above it. */
export const serviceHeight = (lines: TitleLine[], r: ResolvedAppearance) =>
  ICON_TILE * r.scale +
  2 *
    ((ICON_TILE_GAP + (r.style.boxes === 'none' ? SERVICE_FOOT : 0)) * r.scale +
      textHeight(lines, r));

/** `shape=dot`: a dot's radius, the step between two, how many fill a row, and the room around. */
const DOT = { r: 3, step: 10, row: 6, gap: 6, pad: 6 };

/** The dots a `shape=dot` node draws, from the top left of the block they fill. */
function dotGrid(count: number, r: ResolvedAppearance) {
  const k = r.scale,
    rows = Math.ceil(count / DOT.row),
    // Rows after the first step in by half, so the dots pack like bricks.
    at = Array.from({ length: count }, (_, i) => ({
      x: ((i % DOT.row) + (Math.floor(i / DOT.row) % 2) / 2) * DOT.step * k + DOT.r * k,
      y: Math.floor(i / DOT.row) * 0.9 * DOT.step * k + DOT.r * k,
    }));
  return {
    at,
    w: Math.max(...at.map(p => p.x)) + DOT.r * k,
    h: (rows - 1) * 0.9 * DOT.step * k + 2 * DOT.r * k,
  };
}

/** How many dots a node's `count=` draws. */
export const dotCount = (count?: number | string) => (typeof count === 'number' ? count : 1);

/** Size of a `shape=dot` node: its dots, then its label beside them. */
export function dotSize(label: string, count: number, r: ResolvedAppearance) {
  const dots = dotGrid(count, r),
    lines = label ? wrapTitle(label, DOT_WRAP * r.scale, r) : [],
    text = Math.max(0, ...lines.map(l => measureText(l.text, lineType(l, r)))),
    least = defaultShapeSize('dot');
  return {
    w: Math.max(
      least.w,
      Math.ceil(dots.w + (text ? DOT.gap * r.scale + text + 1 : 0)) + 2 * DOT.pad,
    ),
    h: Math.max(least.h, Math.ceil(Math.max(dots.h, textHeight(lines, r))) + 2 * DOT.pad),
  };
}
/** Text width a dot's label wraps to. */
const DOT_WRAP = 140;

/** Height of an object's title block: its lines, or its icon tile if that is taller. */
export const blockHeight = (
  o: Iconed & { shape: ShapeKind },
  lines: TitleLine[],
  r: ResolvedAppearance,
) => Math.max(textHeight(lines, r), onTile(o, o.shape, r) ? CARD_TILE.size * r.scale : 0);

/**
 * Height an object's icon or QR code adds over its title: a tile icon, or a node's `qr=` square
 * (see `qrLift`). An icon before the title adds none.
 */
export const iconLift = (
  o: { icon?: string; iconPos?: string; qr?: QrSpec; label?: string; title?: string },
  scale = 1,
) =>
  o.qr
    ? qrLift(o, o.label ?? o.title ?? '', scale)
    : o.icon && o.iconPos === 'top'
      ? ICON_TILE_ROOM * scale
      : 0;

/** `icon`: true for the editor's glyph inside a box, or the width an icon before the title takes. */
export function titleArea(
  shape: ShapeKind,
  w: number,
  h: number,
  r: ResolvedAppearance,
  icon: boolean | number = false,
): TitleArea {
  const room = icon === true ? 30 : icon || 0;
  // A diamond's text block sits in its middle: at 45% of its height the outline is 55% wide.
  if (shape === 'diamond') return { width: Math.max(40, w * 0.55), maxHeight: h * 0.45 };
  // An ellipse is 71% wide at 70% of its height.
  if (shape === 'circle') return { width: Math.max(40, w * 0.7 - room), maxHeight: h * 0.7 };
  if (shape === 'dot') return { width: Math.max(8, w - 2 * DOT.pad - room), maxHeight: h };
  const padY = shape === 'text' ? Math.min(r.paddingY, 11) : r.paddingY;
  return {
    width: Math.max(40, w - 2 * r.paddingX - room - (shape === 'pill' ? 8 : 0)),
    maxHeight: h - 2 * padY,
  };
}

/** Height a shape needs for a title block `text` px tall; never less than `base`. */
export function titleHeight(shape: ShapeKind, text: number, base: number, r: ResolvedAppearance) {
  if (shape === 'circle') return Math.max(base, Math.ceil(text / 0.7));
  if (shape === 'text') return text + 2 * Math.min(r.paddingY, 11);
  return text + 2 * r.paddingY;
}

/** One line of a shape's title: part of its name, or of its detail. */
export interface TitleLine {
  text: string;
  /** A detail line, from the text after the title's first `\n`, drawn in `r.detail`. */
  detail: boolean;
}

/**
 * A shape's title in balanced lines no wider than `width` (see `wrapLines`). The text before the
 * first `\n` is the name, in the title type; the rest is detail, in the smaller detail type.
 */
export function wrapTitle(text: string, width: number, r: ResolvedAppearance): TitleLine[] {
  const cut = text.indexOf('\n'),
    name = cut < 0 ? text : text.slice(0, cut);
  const lines = wrapLines(name, width, r.title, true).map(t => ({ text: t, detail: false }));
  if (cut >= 0)
    for (const t of wrapLines(text.slice(cut + 1), width, r.detail, true))
      lines.push({ text: t, detail: true });
  return lines;
}

/** The type a title line is set in. */
export const lineType = (l: TitleLine, r: ResolvedAppearance) => (l.detail ? r.detail : r.title);

/** Height of a block of title lines. */
export const textHeight = (lines: TitleLine[], r: ResolvedAppearance) =>
  lines.reduce((h, l) => h + lineType(l, r).lineHeight, 0);

/** Each line's centre, measured from the middle of the block. */
export function lineOffsets(lines: TitleLine[], r: ResolvedAppearance) {
  let y = -textHeight(lines, r) / 2;
  return lines.map(l => {
    const lh = lineType(l, r).lineHeight,
      at = y + lh / 2;
    y += lh;
    return at;
  });
}

/** Room kept between a diamond's title and its outline. */
const DIAMOND_PAD = 6;

/**
 * Line width for a diamond's title, `s` its side. A text block W wide and H tall fits inside a
 * square diamond when W + H <= s, so this takes the widest measure whose wrapped lines still fit:
 * the title reads in as few lines as the shape allows. Undefined when no measure fits.
 */
export function diamondMeasure(title: string, s: number, r: ResolvedAppearance) {
  const room = s - 2 * DIAMOND_PAD;
  for (let n = 1; n * r.title.lineHeight < room; n++) {
    const width = room - n * r.title.lineHeight;
    if (width >= 40 && textHeight(wrapTitle(title, width, r), r) <= n * r.title.lineHeight)
      return width;
  }
}

/** Most lines a group title wraps to; past that the frame widens instead. */
export const GROUP_TITLE_LINES = 3;

/** A group's header height when its title takes `lines` lines. */
export const groupHeaderFor = (r: ResolvedAppearance, lines = 1) =>
  r.groupHeader + (lines - 1) * r.groupTitle.lineHeight;

/**
 * A group title as drawn in a frame `w` wide: wrapped to at most `lines` lines (the compiler
 * reserves that many), the last shortened with an ellipsis if the text runs on.
 */
export function groupTitleLines(title: string, w: number, r: ResolvedAppearance, lines = 1) {
  const width = Math.max(40, w - GROUP_TITLE_CHROME),
    all = wrapLines(title, width, r.groupTitle, true);
  if (all.length <= lines) return all;
  const kept = all.slice(0, lines);
  kept[lines - 1] = truncateText(all.slice(lines - 1).join(' '), width, r.groupTitle);
  return kept;
}

export interface GroupTitle {
  type: TypeProfile;
  lines: string[];
  /** Left end of the text. */
  x: number;
  /** Middle of the first line. */
  y: number;
  /** Its `icon=`, or the group glyph's place. A `cells` band, and a border title, have no glyph. */
  icon?: { x: number; y: number; size: number };
  /** The patch a title on the frame's line covers, so the line stops at the words. */
  tab?: Rect;
}

/**
 * A boxed group's title, relative to a frame `w` wide. `cells` is the height of a `cells` group's
 * band. A collapsed group keeps its title inside, over its shape count. Both renderers, the router,
 * the overlap checks and the inline editor place the title from here.
 */
export function groupTitleAt(
  g: { title: string; icon?: string; titleLines?: number; href?: string },
  w: number,
  r: ResolvedAppearance,
  { cells, collapsed }: { cells?: number; collapsed?: boolean } = {},
): GroupTitle {
  if (cells) {
    // A cells band is a header over its cells, so it keeps the title type in every style.
    const type = r.title,
      lines = groupTitleLines(
        g.title,
        w + GROUP_TITLE_CHROME - CELLS_TITLE_CHROME,
        { ...r, groupTitle: type },
        g.titleLines,
      );
    return { type, lines, x: 12, y: (cells - (lines.length - 1) * type.lineHeight) / 2 };
  }
  const type = r.groupTitle,
    lines = groupTitleLines(g.title, w, r, g.titleLines);
  if (r.style.groupTitle === 'border' && !collapsed) {
    const icon = g.icon ? type.size + 2 : 0,
      x = 16 + (icon && icon + 5),
      h = type.lineHeight + 2;
    return {
      type,
      lines,
      x,
      y: 0,
      ...(icon ? { icon: { x: 16, y: -icon / 2, size: icon } } : {}),
      tab: {
        x: 10,
        y: -h / 2,
        w: x - 10 + measureText(lines[0], type) + (g.href ? 8 + LINK_MARK_SIZE : 6),
        h,
      },
    };
  }
  const y =
    titleBandFor(type.lineHeight, r.style.spacing) / 2 - (r.style.spacing === 'tight' ? 1 : 7);
  return {
    type,
    lines,
    x: 33,
    y,
    icon: g.icon ? { x: 11, y: y - 8, size: 16 } : { x: 12, y: y - 6.5, size: 13 },
  };
}

export interface NodeLabel {
  /** Center of the label, relative to the shape's top-left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
  lines: TitleLine[];
  /** Each line's centre, relative to `y`. */
  offsets: number[];
  mode: LabelMode;
  leader: boolean;
  /** A `shape=dot` node's dots: their centres and radius, relative to the shape's corner. */
  dots?: { at: Point[]; r: number };
  /** The node's `icon=` square, relative to the shape's top-left corner. */
  icon?: { x: number; y: number; size: number };
  /** The tile under the icon, with `icon-style=tile`. */
  tile?: { x: number; y: number; size: number; radius: number };
  /** Left end of every line, when the title is not centered on `x`. */
  left?: number;
  /** The node's `qr=` square, quiet zone included, relative to the shape's top-left corner. */
  qr?: { x: number; y: number; size: number };
}

/** The look a node is measured and drawn with: the theme's, at the node's own `size=`. */
export const nodeLook = (doc: Diagram, id: string, r = resolveAppearance(doc.appearance)) =>
  sizedLook(r, findNode(doc, id)?.size);

/** Where a shape's title is drawn, relative to the shape. */
export function nodeLabel(doc: Diagram, id: string, title: string, r: Rect): NodeLabel {
  const style = styleOf(doc, id),
    cfg = doc.layout.labels[id] || {};
  const mode: LabelMode =
    cfg.mode ||
    (style.shape === 'icon' || style.shape === 'image' || (style.shape === 'circle' && style.icon)
      ? 'bottom'
      : 'center');
  const look = nodeLook(doc, id);
  const iconInside = mode === 'center' && !!style.icon && ['box', 'pill'].includes(style.shape);
  // A file's `icon=` sits before the title, or as a tile over it (`icon-pos=top`).
  const node = findNode(doc, id),
    named = mode === 'center' && (node?.icon || node?.qr) ? node : undefined,
    // A cell is too small for a tile, so it keeps the inline icon and its centered title.
    cell = isCell(doc, id),
    tiled = !!named && !cell && onTile(named, style.shape, look),
    dots = style.shape === 'dot' ? dotGrid(dotCount(node?.count), look) : undefined,
    room = dots
      ? title
        ? dots.w + DOT.gap * look.scale
        : 0
      : named
        ? iconRoom(named, cell ? 'text' : style.shape, look)
        : 0,
    lift = named ? iconLift(named, look.scale) : 0,
    // A slide's diagram (`look.scale`) grows its icons with its type.
    over = ICON_TILE * look.scale,
    small = ICON_SIZE * look.scale;
  // A tile's title starts beside it. A left title keeps clear of what reads best centered: a
  // sequence's lifeline, a picture over the title, and shapes with slanted or round sides.
  const aligned =
    mode === 'center' &&
    (tiled ||
      (look.style.titleAlign === 'left' &&
        style.shape === 'box' &&
        !cell &&
        !iconInside &&
        !lift &&
        node?.lifeline === undefined));
  let x = r.w / 2 + (iconInside ? 15 : room / 2),
    y = r.h / 2 + lift / 2,
    width =
      cfg.width ||
      (style.shape === 'diamond' && diamondMeasure(title, Math.min(r.w, r.h), look)) ||
      titleArea(style.shape, r.w, r.h, look, iconInside || room).width;
  if (mode !== 'center') width = cfg.width || Math.max(142, r.w);
  // A code node draws its caption itself, in its own band.
  if (aligned) x = look.paddingX + room + width / 2;
  const lines = style.shape === 'code' || (dots && !title) ? [] : wrapTitle(title, width, look),
    height = textHeight(lines, look);
  if (named && !cell && isService(named, style.shape)) y = (r.h - over + height) / 2 + lift;
  if (mode === 'top') y = -16 - height / 2;
  if (mode === 'bottom') y = r.h + 15 + height / 2;
  if (mode === 'left') x = -20 - width / 2;
  if (mode === 'right') x = r.w + 20 + width / 2;
  if (mode === 'detached') {
    x = r.w / 2 + (cfg.dx ?? 130);
    y = r.h / 2 + (cfg.dy ?? -65);
  } else {
    x += cfg.dx || 0;
    y += cfg.dy || 0;
  }
  const offsets = lineOffsets(lines, look);
  let icon: NodeLabel['icon'], tile: NodeLabel['tile'], qr: NodeLabel['qr'];
  if (node?.qr) {
    const side = qrSide(node.qr, look.scale);
    // Over the title; a label outside the shape leaves the shape to the code.
    qr = named
      ? { x: x - side / 2, y: y - height / 2 - lift, size: side }
      : { x: r.w / 2 - side / 2, y: r.h / 2 - side / 2, size: side };
  } else if (node?.icon && !named)
    // A label outside the shape leaves the shape to the icon.
    icon = { x: r.w / 2 - over / 2, y: r.h / 2 - over / 2, size: over };
  else if (lift) icon = { x: x - over / 2, y: y - height / 2 - lift, size: over };
  else if (tiled) {
    const size = CARD_TILE.size * look.scale,
      inner = CARD_TILE.icon * look.scale,
      left = x - width / 2 - room;
    tile = { x: left, y: y - size / 2, size, radius: CARD_TILE.radius * look.scale };
    icon = { x: left + (size - inner) / 2, y: y - inner / 2, size: inner };
  } else if (room && !dots) {
    const text = Math.max(0, ...lines.map(l => measureText(l.text, lineType(l, look))));
    icon = {
      x: (aligned ? x - width / 2 : x - text / 2) - room,
      y: y + (offsets[0] ?? 0) - small / 2,
      size: small,
    };
  }
  let drawn: NodeLabel['dots'];
  if (dots) {
    const text = Math.max(0, ...lines.map(l => measureText(l.text, lineType(l, look)))),
      left = mode === 'center' && title ? x - text / 2 - room : r.w / 2 - dots.w / 2,
      top = r.h / 2 - dots.h / 2;
    drawn = {
      at: dots.at.map(p => ({ x: left + p.x, y: top + p.y })),
      r: DOT.r * look.scale,
    };
  }
  return {
    x,
    y,
    width,
    height,
    lines,
    offsets,
    mode,
    leader: cfg.leader ?? mode === 'detached',
    ...(aligned ? { left: x - width / 2 } : {}),
    ...(icon ? { icon } : {}),
    ...(tile ? { tile } : {}),
    ...(qr ? { qr } : {}),
    ...(drawn ? { dots: drawn } : {}),
  };
}

/** Space between a dot and the line that meets it. */
const DOT_REACH = 3;

/**
 * What a node draws with no box round it (`isBare`, or a dot): its words and its icon or dots, with
 * the padding a line keeps from them. Smaller than the node's rectangle where that grew for lines or a column.
 */
export function wordsRect(doc: Diagram, id: string, title: string, r: Rect): Rect {
  const look = nodeLook(doc, id),
    l = nodeLabel(doc, id, title, r),
    w = Math.max(0, ...l.lines.map(t => measureText(t.text, lineType(t, look)))),
    pic = l.tile ?? l.icon ?? l.qr,
    d = l.dots,
    words = rectUnion([
      ...(l.lines.length
        ? [{ x: l.left ?? l.x - w / 2, y: l.y - l.height / 2, w, h: l.height }]
        : []),
      ...(pic ? [{ x: pic.x, y: pic.y, w: pic.size, h: pic.size }] : []),
      ...(d ? d.at.map(p => ({ x: p.x - d.r, y: p.y - d.r, w: 2 * d.r, h: 2 * d.r })) : []),
    ]),
    [padX, padY] = d ? [DOT_REACH, DOT_REACH] : [look.paddingX, look.paddingY];
  return {
    x: r.x + words.x - padX,
    y: r.y + words.y - padY,
    w: words.w + 2 * padX,
    h: words.h + 2 * padY,
  };
}

/** Bounds of a shape together with its label. */
export function visualBounds(doc: Diagram, id: string, title: string, r: Rect): Rect {
  const l = nodeLabel(doc, id, title, r);
  return rectUnion([
    r,
    { x: r.x + l.x - l.width / 2, y: r.y + l.y - l.height / 2, w: l.width, h: l.height },
  ]);
}

/** Text width a sequence phase's label wraps to, so a long one does not push the lanes right. */
export const PHASE_WRAP = 96;
/** Inset of a phase label from its band's top left corner. */
export const PHASE_TAB = 8;

/** A phase label's lines, in the annotation type. */
export const phaseLabelLines = (label: string, r: ResolvedAppearance) =>
  wrapLines(label, PHASE_WRAP, r.annotation);

/** Text width a sequence message's label wraps to; the gap between participants follows it. */
export const MESSAGE_WRAP = 168;

/**
 * The type a connection label is set in: the annotation type, or a step larger for a sequence
 * message (`message`), whose label is the main thing to read.
 */
export const edgeLabelType = (r: ResolvedAppearance, message = false): TypeProfile =>
  message
    ? { ...r.annotation, size: r.annotation.size + 1.5, lineHeight: r.annotation.lineHeight + 2 }
    : r.annotation;

/**
 * Text width a flow line's label wraps to: about 24 characters of the annotation type, so a short
 * phrase stays on one line and a sentence stacks instead of widening its gap.
 */
export const LABEL_WRAP = 140;

/**
 * Narrower widths a flow label may wrap to when no spot at `LABEL_WRAP` clears the lines around
 * it: a stacked label fits a gap in a bundle of parallel lines that a long one would cross.
 */
export const LABEL_NARROW_WRAPS = [96, 64];

/**
 * A connection label's lines: split at each `\n` and wrapped to `wrap`, by default `LABEL_WRAP`,
 * or a sequence message's to `MESSAGE_WRAP`.
 */
export const edgeLabelLines = (
  label: string,
  r: ResolvedAppearance,
  message = false,
  wrap = message ? MESSAGE_WRAP : LABEL_WRAP,
) => wrapLines(label, wrap, edgeLabelType(r, message));

/**
 * A self-message's loop: its run out to the right of the lifeline and its drop. Its label sits
 * `label` past the loop, centred on the drop.
 */
export const SELF_LOOP = { out: 36, down: 22, label: 4 };

/** A line's label: its words, and the icon drawn before them. */
export type LineLabel = string | { label: string; icon?: string };
/** The words of a line's label. */
export const wordsOf = (l: LineLabel) => (typeof l === 'string' ? l : l.label);
/** An icon in a line's label, and its space from the words. */
const EDGE_ICON = 14,
  EDGE_ICON_GAP = 5;
/** Width an icon takes from a line's label. */
export const edgeIconRoom = (l: LineLabel, r: ResolvedAppearance) =>
  typeof l !== 'string' && l.icon ? (EDGE_ICON + EDGE_ICON_GAP) * r.scale : 0;

/** Where a line's label draws its words and its icon, centred in its box. */
export function edgeWordsAt(
  l: LineLabel,
  box: Point,
  lines: string[],
  r: ResolvedAppearance,
  type: TypeProfile = r.annotation,
) {
  const room = edgeIconRoom(l, r),
    x = box.x + room / 2,
    y = box.y - ((lines.length - 1) * type.lineHeight) / 2,
    size = EDGE_ICON * r.scale,
    text = Math.max(...lines.map(t => measureText(t, type)));
  return { x, y, icon: room ? { x: x - text / 2 - room, y: y - size / 2, size } : undefined };
}

/** Box for a connection label in the diagram's annotation type. */
export function edgeLabelSize(
  label: LineLabel,
  r: ResolvedAppearance = resolveAppearance(),
  message = false,
  wrap?: number,
) {
  const type = edgeLabelType(r, message),
    lines = edgeLabelLines(wordsOf(label), r, message, wrap);
  const w = Math.max(...lines.map(l => measureText(l, type))) + 16 + edgeIconRoom(label, r);
  return {
    w: Math.round(Math.max(36, w)),
    h: Math.round(lines.length * type.lineHeight + 6),
  };
}

/**
 * An activation bar: its width, how far a nested bar steps to the right, how far it runs past
 * its first and last rows, and the length of a bar whose call gets no reply.
 */
export const ACTIVATION = { w: 8, step: 4, over: 4, stub: 16 };

/** Room between a local action's label and its box, on each side. */
export const ACTION_PAD = 5;

/** The box of a local action: its label and `ACTION_PAD` round it, centred on the lifeline. */
export function actionSize(label: string, r: ResolvedAppearance) {
  const { w, h } = edgeLabelSize(label, r, true);
  return { w: w + 2 * ACTION_PAD, h: h + 2 * ACTION_PAD };
}

/**
 * What a self-message draws, measured from where its row meets the lifeline: how far right, how
 * far above the row and how far below it.
 */
export function selfMessageInk(label: string | undefined, r: ResolvedAppearance) {
  if (!label) return { right: SELF_LOOP.out, above: 0, below: SELF_LOOP.down };
  const { w, h } = edgeLabelSize(label, r, true);
  return {
    right: SELF_LOOP.out + SELF_LOOP.label + w,
    above: Math.max(0, h / 2 - SELF_LOOP.down / 2),
    below: Math.max(SELF_LOOP.down, SELF_LOOP.down / 2 + h / 2),
  };
}
