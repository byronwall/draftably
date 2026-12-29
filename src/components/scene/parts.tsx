import { createMemo, For, Show } from 'solid-js';
import type { ResolvedAppearance, Swatch } from '../../model/appearance';
import {
  CODE_ADVANCE,
  CODE_TYPE,
  captionBandPath,
  CAPTION_TINT,
  codeLayout,
  codeRuns,
  columnX,
  lineBand,
  moreText,
  rowNumber,
  wrapMarkPath,
  type CodeBlock,
} from '../../model/code';
import { detailInk } from '../../model/colors';
import { codeColors, codeTokens, coloredRuns } from '../../model/highlight';
import { BAND_OPACITY, LEADER_DOT_R, rangeMarks } from '../../model/ranges';
import { truncateText } from '../../model/fonts';
import type { NodeLabel } from '../../model/labels';
import { rowParts, type TableRow } from '../../model/table';
import { markerMarkup } from '../../model/legend';
import { portPoint } from '../../model/routes';
import type { Rect, ShapeKind, Side } from '../../model/types';
import { SceneGlyph } from '../Icon';
import { useSessionIfAny } from '../session-context';
import type { DiagramSession } from '../../state/session';

/** A shape's title: its name lines, then its detail lines a step smaller in `detailFill`. */
/**
 * The style that slides a box aside during a reorder drag. The CSS `translate` property adds to the
 * box's own `transform` position, and the stylesheet gives it a short transition.
 */
export const shiftStyle = (shift?: { dx: number; dy: number }) =>
  shift ? { translate: `${shift.dx}px ${shift.dy}px` } : undefined;

export function NodeTitle(props: {
  label: NodeLabel;
  look: ResolvedAppearance;
  fill: string;
  detailFill: string;
  strike?: boolean;
  fade?: number;
}) {
  const t = () => props.look.title,
    d = () => props.look.detail,
    x = () => props.label.left ?? props.label.x;
  return (
    <text
      class="node-title"
      x={x()}
      y={props.label.y}
      font-size={String(t().size)}
      font-weight={String(t().weight)}
      font-family={t().family}
      fill={props.fill}
      fill-opacity={props.fade}
      text-decoration={props.strike ? 'line-through' : undefined}
      text-anchor={props.label.left === undefined ? 'middle' : 'start'}
      dominant-baseline="central"
    >
      <For each={props.label.lines}>
        {(line, i) => (
          <tspan
            x={x()}
            y={props.label.y + props.label.offsets[i()]}
            font-family={line.detail ? d().family : undefined}
            font-size={line.detail ? String(d().size) : undefined}
            font-weight={line.detail ? String(d().weight) : undefined}
            fill={line.detail ? props.detailFill : undefined}
          >
            {line.text}
          </tspan>
        )}
      </For>
    </text>
  );
}

/**
 * A table row: a key glyph, the column name at the left and its type at the right in `muted`.
 * The SVG renderer's `rowMarkup` draws the same parts.
 */
export function TableRowText(props: {
  name: string;
  row: TableRow;
  w: number;
  h: number;
  look: ResolvedAppearance;
  fill: string;
  muted: string;
  strike?: boolean;
  fade?: number;
}) {
  const parts = () => rowParts(props.row, props.w, props.h, props.look),
    t = () => props.look.title,
    d = () => props.look.detail;
  return (
    <g class="table-row" pointer-events="none" fill-opacity={props.fade}>
      <Show when={parts().glyph}>
        {g => (
          <path
            d={g().d}
            transform={`translate(${g().x},${g().y}) scale(${g().scale})`}
            fill="none"
            stroke={props.row.keys.includes('pk') ? props.fill : props.muted}
            stroke-opacity={props.fade}
            stroke-width={2.2}
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        )}
      </Show>
      <text
        class="node-title"
        x={parts().name.x}
        y={parts().name.y}
        font-size={String(t().size)}
        font-weight={String(t().weight)}
        font-family={t().family}
        fill={props.fill}
        text-decoration={props.strike ? 'line-through' : undefined}
        dominant-baseline="central"
      >
        {props.name}
      </text>
      <Show when={parts().type}>
        {type => (
          <text
            x={type().x}
            y={type().y}
            font-size={String(d().size)}
            font-weight={String(d().weight)}
            font-family={d().family}
            fill={props.muted}
            text-anchor="end"
            dominant-baseline="central"
          >
            {type().text}
          </text>
        )}
      </Show>
    </g>
  );
}

/** The removed marker, a minus in a disc, centred at (x, y). */
export const RemovedMarker = (props: { x: number; y: number; ink: string; canvas: string }) => (
  <g
    class="removed-marker"
    pointer-events="none"
    // eslint-disable-next-line solid/no-innerhtml -- numbers and theme colors only
    innerHTML={markerMarkup(props.x, props.y, props.ink, props.canvas)}
  />
);

/** Size of the pin glyph on a placed object, in diagram px. */
export const PIN_SIZE = 12;

/** Top left of the pin inside a `w`×`h` shape: its top-left corner, inset to clear a curve or point. */
export function pinSpot(shape: string, w: number, h: number) {
  const half = PIN_SIZE / 2;
  if (shape === 'pill') return { x: h / 2 - half, y: 5 };
  // On the upper-left side, 30% (ellipse) or 18% (diamond) of the way from centre to corner.
  const k = shape === 'circle' ? 0.62 : shape === 'diamond' ? 0.36 : 0;
  if (k) return { x: w / 2 - (w / 2) * k - half, y: h / 2 - (h / 2) * k - half };
  return { x: 5, y: 5 };
}

/** The line that places `id` in the open file (`pin`, `near`, `stay` or `nudge`), if any. */
function placingLine(s: DiagramSession, id: string) {
  const h = s
    .fileScene()
    ?.model.hints.find(
      h => 'id' in h && h.id === id && ['pin', 'near', 'stay', 'nudge'].includes(h.type),
    );
  return h && { type: h.type, line: h.line };
}

/**
 * A small pin with its top left at `x`, `y`, inside the object: filled when pinned, outlined when
 * a softer line placed it. Hovering names the line. Editor chrome, not diagram content, so it
 * never reads as a label the way a text tag did.
 */
export function PositionBadge(props: {
  id: string;
  pinned: boolean;
  manual: boolean;
  x: number;
  y: number;
  /** The object's ink, so the pin reads on its fill. */
  color: string;
}) {
  const s = useSessionIfAny();
  const tip = () => {
    const placed = s && placingLine(s, props.id);
    if (placed) return `Placed by line ${placed.line} (${placed.type})`;
    return props.pinned ? 'Pinned' : 'Moved by hand';
  };
  return (
    <Show when={props.pinned || props.manual}>
      <g
        class="position-badge"
        classList={{ pinned: props.pinned }}
        color={props.color}
        aria-label={tip()}
      >
        <SceneGlyph name="pin" x={props.x} y={props.y} size={PIN_SIZE} color="currentColor" />
      </g>
    </Show>
  );
}

const HANDLES = [
  ['nw', 0, 0],
  ['n', 0.5, 0],
  ['ne', 1, 0],
  ['e', 1, 0.5],
  ['se', 1, 1],
  ['s', 0.5, 1],
  ['sw', 0, 1],
  ['w', 0, 0.5],
] as const;

const CURSORS: Record<string, string> = {
  nw: 'nwse',
  se: 'nwse',
  ne: 'nesw',
  sw: 'nesw',
  n: 'ns',
  s: 'ns',
  e: 'ew',
  w: 'ew',
};

/**
 * Resize handles in screen pixels, the same size at every zoom: 8px squares with an invisible
 * 14px target around each. Shapes (`corners`) show the four corner squares and resize from their
 * edges through invisible strips; containers show all eight squares.
 */
export function ResizeHandles(props: { rect: Rect; zoom: number; corners?: boolean }) {
  const px = (n: number) => n / props.zoom;
  const edges = HANDLES.filter(([side]) => side.length === 1);
  const squares = () => HANDLES.filter(([side]) => !props.corners || side.length === 2);
  return (
    <>
      <Show when={props.corners}>
        <For each={edges}>
          {([side, fx, fy]) => {
            const across = side === 'n' || side === 's';
            // A strip hugs its edge, mostly outside it, and stops short of the corner targets.
            const len = () => (across ? props.rect.w : props.rect.h) - px(14);
            return (
              <rect
                class="handle-hit handle-strip"
                data-resize={side}
                x={across ? px(7) : props.rect.w * fx - px(4) + (fx - 0.5) * 2 * px(2)}
                y={across ? props.rect.h * fy - px(4) + (fy - 0.5) * 2 * px(2) : px(7)}
                width={across ? len() : px(8)}
                height={across ? px(8) : len()}
                style={{ cursor: `${CURSORS[side]}-resize` }}
              />
            );
          }}
        </For>
      </Show>
      <For each={squares()}>
        {([side, fx, fy]) => (
          <>
            <rect
              class="handle-hit"
              data-resize={side}
              x={props.rect.w * fx - px(7) + (fx - 0.5) * 2 * px(3)}
              y={props.rect.h * fy - px(7) + (fy - 0.5) * 2 * px(3)}
              width={px(14)}
              height={px(14)}
              style={{ cursor: `${CURSORS[side]}-resize` }}
            />
            <rect
              class="handle-mark"
              data-resize={side}
              x={props.rect.w * fx - px(4)}
              y={props.rect.h * fy - px(4)}
              width={px(8)}
              height={px(8)}
              rx={px(1)}
              style={{ cursor: `${CURSORS[side]}-resize` }}
              aria-label={props.corners ? 'Resize shape' : 'Resize container only'}
            />
          </>
        )}
      </For>
    </>
  );
}

const PORT_TURN: Record<Side, number> = { right: 0, bottom: 90, left: 180, top: -90 };

/**
 * A node's connection ports, drawn in screen pixels inside the box: a hollow ring on a short tick
 * out to the edge. Hovering grows the ring into an accent "+". A press drags to connect; a click
 * adds a connected shape on that side. Only a selected node (or a connection in progress) shows
 * them, and only a selected node takes focus on them.
 */
export function PortMarks(props: {
  shape: ShapeKind;
  w: number;
  h: number;
  zoom: number;
  sides: Side[];
  selected?: boolean;
}) {
  return (
    <For each={props.sides}>
      {side => {
        const p = () => portPoint(props.shape, { x: 0, y: 0, w: props.w, h: props.h }, side);
        // Ring distance inside the edge, in screen px: 12, less on a box too small to hold it.
        const inset = () =>
          Math.min(
            12,
            (side === 'top' || side === 'bottom' ? props.h : props.w) * props.zoom * 0.25,
          );
        return (
          <g
            class="port-mark"
            data-port={side}
            transform={`translate(${p().x},${p().y}) scale(${1 / props.zoom}) rotate(${PORT_TURN[side]})`}
            role={props.selected ? 'button' : undefined}
            tabindex={props.selected ? 0 : undefined}
            aria-label={`Add connected shape ${side}`}
          >
            <circle class="port-hit" cx={-inset()} r={Math.min(7, inset() * 0.7)} />
            <path class="port-tick" d={`M${4 - inset()} 0H0`} />
            <circle class="port-ring" cx={-inset()} r={4} />
            <circle class="port-grown" cx={-inset()} r={7} />
            <path class="port-plus" transform={`translate(${-inset()},0)`} d="M-4 0h8M0 -4v8" />
          </g>
        );
      }}
    </For>
  );
}

/**
 * A code node's caption band, line numbers and listing, placed by column arithmetic exactly as
 * `renderSvg` places them (`model/code.ts`).
 */
export function CodeBody(props: {
  code: CodeBlock;
  caption: string;
  w: number;
  h: number;
  look: ResolvedAppearance;
  swatch: Swatch;
  /** The box's corner radius, so the caption tint follows its top corners. */
  radius: number;
  strike?: boolean;
  fade?: number;
}) {
  const laid = createMemo(() =>
    codeLayout(props.code, props.caption, props.look, { width: props.w, height: props.h }),
  );
  const numbers = createMemo(() =>
    laid().rows.flatMap((row, i) => {
      const text = rowNumber(props.code, laid(), row, i);
      return text ? [{ text, y: row.y + CODE_TYPE.lineHeight / 2 }] : [];
    }),
  );
  const tokens = createMemo(() => codeTokens(props.code));
  const colors = createMemo(() => codeColors(props.look, props.swatch.fill, props.swatch.ink));
  const bands = createMemo(() =>
    (tokens() ?? []).flatMap((t, line) => {
      const band = (t.line === 'added' || t.line === 'removed') && lineBand(laid(), line);
      return band ? [{ ...band, fill: colors()[t.line as 'added'].fill }] : [];
    }),
  );
  const ranges = createMemo(() => rangeMarks(props.code, laid(), props.look, props.swatch.fill));
  const bandInk = (line: number) => {
    const t = tokens()?.[line]?.line;
    return t === 'added' || t === 'removed' ? colors()[t].ink : undefined;
  };
  // A table's header line is muted, over any token colors; the rule under it separates it.
  const runInk = (line: number, cls?: string) =>
    laid().rule !== undefined && line === 0
      ? muted()
      : cls
        ? colors().tokens[cls as keyof ReturnType<typeof colors>['tokens']]
        : bandInk(line);
  const muted = () => detailInk(props.look, props.swatch),
    mid = CODE_TYPE.lineHeight / 2,
    font = {
      'font-family': CODE_TYPE.family,
      'font-size': String(CODE_TYPE.size),
      'font-weight': String(CODE_TYPE.weight),
    };
  return (
    <g class="code-body" pointer-events="none">
      <Show when={laid().caption}>
        <path
          d={captionBandPath(0, 0, laid().frame, laid().caption, props.radius)}
          fill={props.swatch.stroke}
          fill-opacity={CAPTION_TINT}
        />
      </Show>
      <For each={bands()}>
        {b => <rect x={1} y={b.y} width={laid().frame - 2} height={b.h} fill={b.fill} />}
      </For>
      <For each={ranges()}>
        {m => (
          <g class="code-range" opacity={m.opacity < 1 ? m.opacity : undefined}>
            <rect
              x={1}
              y={m.y}
              width={laid().frame - 2}
              height={m.h}
              fill={m.band}
              fill-opacity={BAND_OPACITY}
            />
            <line
              x1={m.barX}
              y1={m.y}
              x2={m.barX}
              y2={m.y + m.h}
              stroke={m.bar}
              stroke-width={m.barW}
              stroke-dasharray={m.dash}
            />
          </g>
        )}
      </For>
      <Show when={laid().caption}>
        <line
          x1={0}
          y1={laid().caption}
          x2={laid().frame}
          y2={laid().caption}
          stroke={props.swatch.stroke}
          stroke-width={1}
          stroke-opacity={0.5}
        />
        <text
          x={laid().gutter}
          y={laid().caption / 2}
          dominant-baseline="central"
          font-family={props.look.annotation.family}
          font-size={String(props.look.annotation.size)}
          font-weight={String(props.look.annotation.weight)}
          fill={props.swatch.ink}
          fill-opacity={props.fade}
          text-decoration={props.strike ? 'line-through' : undefined}
        >
          {truncateText(props.caption, laid().frame - 2 * laid().gutter, props.look.annotation)}
        </text>
      </Show>
      <Show when={laid().rule !== undefined}>
        <line
          class="code-rule"
          x1={laid().left}
          y1={laid().rule}
          x2={laid().ruleEnd}
          y2={laid().rule}
          stroke={props.swatch.stroke}
          stroke-width={1}
          stroke-opacity={0.5}
        />
      </Show>
      <Show when={props.code.numbers}>
        <text dominant-baseline="central" {...font} fill={muted()}>
          <For each={numbers()}>
            {n => (
              <tspan x={laid().gutter + (laid().numberCols - n.text.length) * CODE_ADVANCE} y={n.y}>
                {n.text}
              </tspan>
            )}
          </For>
        </text>
      </Show>
      <text
        dominant-baseline="central"
        {...font}
        fill={props.swatch.ink}
        fill-opacity={props.fade}
        text-decoration={props.strike ? 'line-through' : undefined}
      >
        <For each={laid().rows}>
          {row => (
            <For
              each={coloredRuns(
                row,
                codeRuns(row, props.code.lines[row.line]),
                tokens()?.[row.line],
              )}
            >
              {run => (
                <tspan
                  x={columnX(laid(), run.col)}
                  y={row.y + mid}
                  fill={runInk(row.line, run.cls)}
                >
                  {run.text}
                </tspan>
              )}
            </For>
          )}
        </For>
        <Show when={laid().moreShown}>
          <tspan x={columnX(laid(), 0)} y={laid().moreY + mid} fill={muted()}>
            {moreText(laid().more)}
          </tspan>
        </Show>
      </text>
      <For each={ranges().filter(m => m.tag)}>
        {m => (
          <g class="code-range-tag" opacity={m.opacity < 1 ? m.opacity : undefined}>
            <Show
              when={m.leader}
              fallback={
                <rect
                  x={m.tag!.x}
                  y={m.tag!.y}
                  width={m.tag!.w}
                  height={m.tag!.h}
                  rx={3}
                  fill={m.band}
                />
              }
            >
              {l => (
                <>
                  <path
                    d={`M${l().x1},${l().y1}H${l().bend}V${l().y}H${l().x2}`}
                    fill="none"
                    stroke={m.bar}
                    stroke-width={1.25}
                  />
                  <circle cx={l().x1} cy={l().y1} r={LEADER_DOT_R} fill={m.bar} />
                </>
              )}
            </Show>
            <text
              x={m.tag!.x + m.tag!.w / 2}
              y={m.tag!.y + m.tag!.h / 2}
              text-anchor="middle"
              dominant-baseline="central"
              font-family={props.look.annotation.family}
              font-size={String(props.look.annotation.size)}
              font-weight={String(props.look.annotation.weight)}
              fill={m.tag!.ink}
            >
              {m.tag!.text}
            </text>
          </g>
        )}
      </For>
      <For each={laid().rows.filter(r => r.wraps)}>
        {row => (
          <path
            d={wrapMarkPath(laid().right + laid().gutter / 2, row.y)}
            fill="none"
            stroke={muted()}
            stroke-width={1.1}
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        )}
      </For>
    </g>
  );
}
