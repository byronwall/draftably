export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export type Side = 'left' | 'right' | 'top' | 'bottom';
export type PortSide = Side | 'auto';
export type Direction = 'RIGHT' | 'DOWN';
export type Theme = 'light' | 'dark';
import type { DiagramAppearance, Shade } from './appearance';
import type { CodeBlock } from './code';
import type { NodeSize } from './appearance';
import type { EndMarker, MessageKind } from './markers';
import type { Spot, Status } from './status';
import type { PlacedTimeline } from './timeline';
import type { IconData } from './iconify';
import type { TableRow } from './table';
import type { UnitChart, UnitStyle } from '../dsl/units';
import type { QrSpec } from './qr';

export type ShapeKind =
  | 'box'
  | 'pill'
  | 'circle'
  | 'diamond'
  | 'text'
  /** Small dots with no box: one, or `count` of them. */
  | 'dot'
  | 'icon'
  | 'image'
  /** A seam between two cells of a `cells` group. */
  | 'marker'
  /** A code listing; the node carries its body in `code`. */
  | 'code';
/** A color family: a built-in one, one the file defines, or `auto` for the theme's surface. */
export type ColorKey = string;
export type LabelMode = 'center' | 'top' | 'bottom' | 'left' | 'right' | 'detached';

export interface DiagramNode {
  id: string;
  title: string;
  /** Title before a change, from `was=` on a `~` line. */
  was?: string;
  /** Shape before a change, from `was-shape=` on a `~` line. */
  wasShape?: ShapeKind;
  /** Count before a change, from `was-count=` on a `~` line; 1 means a single box. */
  wasCount?: number | string;
  /** A link to open from exported drawings. */
  href?: string;
  /** An icon by Iconify name (`database`, `logos:aws-lambda`) or file (`./alb.svg`); its data is in `Diagram.icons`. */
  icon?: string;
  /** `top` draws the icon large over the title; omitted means before the title. */
  iconPos?: 'left' | 'top';
  /** Larger or smaller type and icon than the theme's, from `size=`. */
  size?: NodeSize;
  /** A QR code of this text, from `qr=`, drawn as a square over the title. */
  qr?: QrSpec;
  units?: UnitStyle;
  on?: string;
  overflowOf?: string;
  freeOf?: string;
  chart?: UnitChart;
  beforeChart?: UnitChart;
  /** How many things this box stands for, or a symbol such as `N`; drawn as a stack with a badge. */
  count?: number | string;
  /** A cell's columns (or units), or `var` for a field of variable length. */
  span?: number | 'var';
  parentId?: string;
  image?: string;
  /** A sequence participant: length of the dashed lifeline below the box. */
  lifeline?: number;
  /** A code node's body and options; its title, when set, is a caption above the code. */
  code?: CodeBlock;
  /** A member a group's body lists; in a table it draws as a row with a key glyph and type. */
  row?: TableRow;
}

export interface DiagramGroup {
  id: string;
  title: string;
  /** Title before a change, from `was=` on a `~` line. */
  was?: string;
  /** A link to open from exported drawings. */
  href?: string;
  /** An icon drawn in the title band, by Iconify name; its data is in `Diagram.icons`. */
  icon?: string;
  parentId?: string;
  /** `soft` draws a tint behind the members instead of a frame; `none` draws nothing. */
  frame?: 'soft' | 'none';
  /** `never` keeps the group's chain in one column, from `fold=never`. */
  fold?: 'never';
  /** Lines the title wraps to, when more than one; the header grows by a line for each. */
  titleLines?: number;
  /** A soft group's tint: rectangles relative to the group's top left; the first holds the label. */
  hull?: Rect[];
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  /** Label before a change, from `was=` on a `~` line. */
  was?: string;
  /** An icon before the label, by Iconify name; its data is in `Diagram.icons`. */
  icon?: string;
  directed: boolean;
  /** The mark at the target end, when it isn't the plain arrow; see `headOf`. */
  head?: EndMarker;
  /** A mind-map branch line: drawn with no head, which the source does not say. */
  branch?: boolean;
  /** The head the older version draws, in a comparison, where a tree line's role changed. */
  wasHead?: EndMarker;
  /** The mark at the source end, when it has one; see `tailOf`. */
  tail?: EndMarker;
  emphasis: boolean;
  dashed: boolean;
  /**
   * A sequence message's meaning, from `message=`, or `action` for work one participant does
   * (an `action` line; `from` and `to` are that participant). Unset for a plain message.
   */
  message?: MessageKind;
  /** With `message: 'reply'`: the earlier message this one answers, from `answers=`. */
  replyTo?: string;
  /** How it differs between two versions of the diagram. */
  status?: Status;
  /** `constraint=false`: drawn and routed, but layout does not rank or order by it. */
  constraint?: false;
  /** How the drawn emphasis state treats it; see `withState`. */
  spot?: Spot;
  /**
   * The context stub a slide draws it to. The line stays faded unless a state puts that stub
   * itself in focus (#979).
   */
  stub?: string;
  /** A code node's range the line leaves from or ends at (`edge e1 a -> sql.copy2`). */
  fromRange?: string;
  toRange?: string;
  /** Drawn from a table row's `-> table.column`; the source has no `edge` line for it. */
  inferred?: true;
  unitTie?: true;
  /** `color=`: the family its line, ends and label draw in; the theme's line color when unset. */
  color?: ColorKey;
  /** `shade=` with `color=`: the shade of that family; 500 when unset. */
  shade?: Shade;
}

export interface NodeLayout extends Rect {
  manual?: boolean;
  pinned?: boolean;
}

export interface EdgeLayout {
  fromSide?: PortSide;
  toSide?: PortSide;
  /** The sides are a host's ports (`route()`): a line with no clear path is blocked, never moved. */
  fixed?: boolean;
  labelDx?: number;
  labelDy?: number;
  waypoints?: Point[];
  /** The reading direction of the layout that places both ends; the edge runs along it. */
  flow?: 'right' | 'down';
  /** Set by the compiler for a fold's wrap edge: the line it returns along, between two bands. */
  lane?: Lane;
  /** From a lane, at route time: where along its target's side the edge arrives, off centre. */
  toOffset?: number;
  /**
   * At route time, for an end on a code node's range: the end sits on the left or right side,
   * this far below the side's middle, at the range's middle line.
   */
  fromAt?: number;
  toAt?: number;
  /** A sequence message: drawn straight between the two lifelines at this height, not routed. */
  row?: number;
  /** A message between distant lanes: the middle of the gap between lifelines its label sits in. */
  labelX?: number;
  /**
   * Set by the compiler for a forward line in a `flow` scope: its route planned from the ranks.
   * The quick router takes it as it is when it clears every box.
   */
  plan?: { points: Point[]; fromOffset: number; toOffset: number; bus?: true };
}

/**
 * A channel between two bands of a fold: a level line at `y`, or an upright one at `x`. With
 * `leave`, the edge leaves its source's side and turns onto the lane at that coordinate; with
 * `enter`, it runs on along the lane to that coordinate and turns into its target's side.
 * With `out`, it is a return or skip lane beyond both ends.
 */
export type Lane = ({ y: number } | { x: number }) & {
  leave?: number;
  enter?: number;
  /**
   * A lane beyond both ends, outside their band: the edge leaves by the side facing it, runs
   * along it, and at `enter` turns into the target's side that faces back toward the source.
   */
  out?: boolean;
  /**
   * With `out`: the gap beside the target holds another edge's label, so the edge arrives square
   * on the target's face toward the lane, at `enter` (its middle), instead of turning into that gap.
   */
  face?: boolean;
};

export interface LabelLayout {
  mode?: LabelMode;
  dx?: number;
  dy?: number;
  width?: number;
  leader?: boolean;
}

export interface ContainerLayout {
  direction: 'inherit' | Direction;
  padding: number;
  manualSize: boolean;
  /** Set for a `cells` group: its members touch, under a title band this tall. */
  cellsBand?: number;
  /** Set for a `layout g table` group: its cells are database rows. */
  table?: true;
  /** Set for a lane of a root `lanes` layout: lines between lanes stay inside the lane frames. */
  lane?: true;
  /** A byte or bit layout's extra marks, relative to the group's top-left corner. */
  cellsChrome?: CellsChrome;
}

/** What a byte or bit layout draws besides its cells. */
export interface CellsChrome {
  /** Unit numbers in a strip under the title band. */
  ruler?: { y: number; h: number; ticks: Array<{ x: number; label: string }> };
  /** Further pieces of fields that run on past a row's end, by field. */
  pieces?: Record<string, Rect[]>;
  /** Fields of variable length, drawn with broken ends. */
  open?: string[];
}

export type IntentRole = 'start' | 'end';
export type IntentPlacement =
  | 'top-left'
  | 'left-center'
  | 'center'
  | 'top-center'
  | 'top-right'
  | 'right-center'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';
export type LayoutIntent = Partial<Record<IntentRole, { id: string; placement: IntentPlacement }>>;

export interface NodeStyle {
  shape: ShapeKind;
  color: ColorKey;
  /** Numeric shade; omitted means the default for the object (500 for nodes, 100 for groups). */
  shade?: Shade;
  /** A mind-map topic below the first level, or a vacant role: with no shade, a pale card. */
  card?: boolean;
  /** `role=`: an org chart's assistant, or an open role drawn dashed with faded text. */
  role?: 'assistant' | 'vacant';
  icon: string;
  /** How it differs between two versions of the diagram. */
  status?: Status;
  /** How the drawn emphasis state treats it; see `withState`. */
  spot?: Spot;
}

export type LayoutAlgorithmId =
  | 'compound-flow'
  | 'boundary-align'
  | 'compound-spring'
  | 'tidy'
  | 'stress'
  | 'force'
  | 'flow'
  | 'layered'
  | 'tree'
  | 'grid'
  | 'separate';

export type AspectSetting = 'canvas' | '1' | '1.333' | '1.6' | '2' | '0.75';

export interface LayoutSettings {
  algorithm: LayoutAlgorithmId;
  direction: Direction;
  mode: 'pass' | 'rebuild';
  maxMove: number;
  stability: number;
  iterations: number;
  nodeGap: number;
  rankGap: number;
  edgeLength: number;
  repulsion: number;
  flowStrength: number;
  alignment: number;
  compactness: number;
  gridStrength: number;
  aspect: AspectSetting;
  fold: 'auto' | 'never';
  /** Trees only: `on` sets every other child of a wide family one row lower. */
  stagger?: 'off' | 'on';
  respectDirection: boolean;
  ordering: 'stable' | 'crossings';
  rootId: string;
  respectManual: boolean;
  growContainers: boolean;
  boundaryPull: number;
  hierarchySweeps: number;
  groupGap: number;
}

export interface RoutingSettings {
  clearance: number;
  portGap: number;
  edgeGap: number;
  bendPenalty: number;
  crossingPenalty: number;
  sharedPenalty: number;
  parallelPenalty: number;
  portStability: number;
  fanoutPenalty: number;
  passes: number;
  cornerRadius: number;
  standoff: number;
}

export interface DiagramSettings extends LayoutSettings {
  snap: boolean;
  showManual: boolean;
  routing: RoutingSettings;
}

export interface Camera {
  x: number;
  y: number;
  k: number;
}

export interface Diagram {
  schemaVersion: 2;
  id: string;
  title: string;
  graph: { nodes: DiagramNode[]; edges: DiagramEdge[]; groups: DiagramGroup[] };
  layout: {
    nodes: Record<string, NodeLayout>;
    edges: Record<string, EdgeLayout>;
    labels: Record<string, LabelLayout>;
    containers: Record<string, ContainerLayout>;
    intent: LayoutIntent;
    /** A sequence diagram's frame and the row bands of its `phase` statements. */
    sequence?: SequenceLayout;
    /** Each timeline's drawing: rows, bands, axis and rules as one display list. */
    timelines?: PlacedTimeline[];
  };
  styles: Record<string, NodeStyle>;
  collapsed: string[];
  settings: DiagramSettings;
  camera: Camera;
  /** Editor light or dark mode; independent of the diagram's appearance. */
  theme: Theme;
  /** Diagram theme, overrides and color definitions. Saved with the diagram. */
  appearance: DiagramAppearance;
  /** Data of the icons the diagram uses, by name, as the compiler found them. */
  icons?: Record<string, IconData>;
}

export type NodeGeometry = Record<string, NodeLayout>;

/** The panel a sequence diagram is drawn on, and a row band for each `phase`. */
export interface SequenceLayout {
  panel: Rect;
  phases: SequencePhase[];
  /** Left edge for phase labels, when a note in the left margin widens the panel past them. */
  phaseX?: number;
  /** Spots of the notes that sit in a side margin, by index in `appearance.notes`. */
  notes?: Array<Rect | null>;
  /** With `notes`: the panel without those margins, for drawings with their notes in the frame. */
  inner?: Rect;
  /**
   * From `was-order`: each message's row and the phase bands in the older message order, and how
   * much further that order runs down the panel.
   */
  before?: {
    rows: Record<string, number>;
    phases: SequencePhase[];
    grow: number;
    activations?: Activation[];
  };
  /** With `activations=on`: the bars on the lifelines of participants at work on a call. */
  activations?: Activation[];
  /** The `activations=on` switch itself, which the Inspector turns on and off. */
  bars?: true;
}

/** One activation bar: its participant, the call that opened it, and its box. */
export type Activation = Rect & { node: string; call: string };

/** A `phase` row band: its label, the messages it runs over (`ids`) and where it is drawn. */
export type SequencePhase = { id: string; label: string; ids: string[]; y: number; h: number };

/** Any object that can be selected: a shape, a container, or a connection. */
export type Entity = DiagramNode | DiagramGroup | DiagramEdge;
