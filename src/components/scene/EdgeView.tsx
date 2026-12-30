import { createMemo, createRoot, For, Show, type Accessor } from 'solid-js';
import { findEdge, findObject } from '../../model/graph';
import { HALO_WIDTH, type DrawnRoute } from '../../model/routes';
import { resolveAppearance, swatchFor } from '../../model/appearance';
import { edgeLabelLines, edgeLabelType, edgeWordsAt } from '../../model/labels';
import {
  drawnHead,
  markerBox,
  caseBox,
  CASE_PAD,
  markerFill,
  MARKER_SHAPES,
  MARKER_STROKE,
  tailOf,
  type EndMarker,
} from '../../model/markers';
import { DiagramIcon } from '../Icon';
import { edgePaint, isDiff, statusPaint } from '../../model/status';
import { linePaints, routeBacking, strokeOf, type LinePaint } from '../../model/paint';
import { haloPieces, surfaces } from '../../model/surface';
import type { Diagram } from '../../model/types';

const surfaceMemos = new WeakMap<Diagram, Accessor<ReturnType<typeof surfaces>>>();
/**
 * One surface lookup per document, shared by every edge. The memo reruns when the layout it reads
 * changes, so it follows the editor store's in-place updates without a rebuild per edge.
 */
export function sharedSurfaces(doc: Diagram) {
  let memo = surfaceMemos.get(doc);
  if (!memo)
    surfaceMemos.set(
      doc,
      (memo = createRoot(() => createMemo(() => surfaces(doc, resolveAppearance(doc.appearance))))),
    );
  return memo;
}

const paintMemos = new WeakMap<Diagram, Accessor<Map<string, LinePaint>>>();
/** One `linePaints` per document, shared by every edge, kept as `sharedSurfaces` is. */
export function sharedPaints(doc: Diagram) {
  let memo = paintMemos.get(doc);
  if (!memo)
    paintMemos.set(
      doc,
      (memo = createRoot(() =>
        createMemo(() => linePaints(doc, resolveAppearance(doc.appearance))),
      )),
    );
  return memo;
}

/** The ink `linePaints` decides for edge `id`. */
const lineInkOf = (doc: Diagram, id: string) => sharedPaints(doc)().get(id)!.ink;

export interface EdgeViewProps {
  doc: Diagram;
  route: DrawnRoute;
  selected?: boolean;
  /** In a sequence: the selected message answers this one, or this one answers it. */
  paired?: boolean;
  interactive?: boolean;
  /** Its label is being edited in place, so the drawn label hides. */
  editing?: boolean;
  /** Keeps marker ids unique when several scenes share a page. */
  idPrefix?: string;
}

/** One end's mark, from the definitions the CLI draws too. */
function EndMarkerDef(props: {
  id: string;
  kind: EndMarker;
  tail?: boolean;
  ink: string;
  surface: string;
  /** The end's casing: the mark wider all round, in the line's backing (`ink`). */
  cased?: boolean;
}) {
  return (
    <Show when={props.kind !== 'none' && (props.kind as Exclude<EndMarker, 'none'>)} keyed>
      {kind => {
        const box = (props.cased ? caseBox : markerBox)(kind, !!props.tail);
        return (
          <marker
            id={props.id}
            markerWidth={box.markerWidth}
            markerHeight={box.markerHeight}
            refX={box.refX}
            refY={box.refY}
            orient={box.orient}
            markerUnits="userSpaceOnUse"
          >
            <path
              transform={box.transform}
              d={MARKER_SHAPES[kind].d}
              fill={
                props.cased
                  ? MARKER_SHAPES[kind].fill === 'none'
                    ? 'none'
                    : props.ink
                  : markerFill(kind, props.ink, props.surface)
              }
              stroke={props.ink}
              stroke-width={props.cased ? MARKER_STROKE + 2 * CASE_PAD : MARKER_STROKE}
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </marker>
        );
      }}
    </Show>
  );
}

export function EdgeView(props: EdgeViewProps) {
  const edge = () => findEdge(props.doc, props.route.id)!;
  const look = () => resolveAppearance(props.doc.appearance);
  const paint = () => edgePaint(look(), edge());
  const stroke = () =>
    props.route.blocked
      ? swatchFor(look(), 'red', 600).fill
      : edge().emphasis && !edge().dashed && !isDiff(props.doc)
        ? swatchFor(look(), 'primary', 700).fill
        : lineInkOf(props.doc, props.route.id);
  /** The line itself, which a quiet theme draws under its label's ink. */
  const wire = () => {
    const paint = sharedPaints(props.doc)().get(props.route.id)!;
    return stroke() === paint.ink ? strokeOf(paint) : stroke();
  };
  /** A sequence message's label wraps and is set a step larger. */
  const message = () => props.doc.layout.edges[props.route.id]?.row !== undefined;
  const labelType = () => edgeLabelType(look(), message());
  const at = () => edgeWordsAt(edge(), props.route.label!, labelLines(), look(), labelType());
  const labelLines = () => edgeLabelLines(edge().label, look(), message(), props.route.label?.wrap);
  const under = () => sharedSurfaces(props.doc)();
  /** A casing where the fill under the line would hide its ink (`linePaints`). */
  const backing = () =>
    props.route.blocked
      ? undefined
      : routeBacking(
          sharedPaints(props.doc)().get(props.route.id)!,
          props.route.points,
          under(),
          look().canvas,
        );
  const width = () => (paint().width ? paint().width! - 0.5 : edge().emphasis ? 2 : 1.4);
  const labelBg = () =>
    backing()
      ? { fill: backing()!, tint: undefined }
      : props.route.label
        ? under()(props.route.label)
        : { fill: look().canvas };
  const halos = () => (props.route.halo ? haloPieces(under(), props.route.halo) : []);
  const markerId = () => `${props.idPrefix ?? ''}arrow-${props.route.id}`;
  const tailId = () => `${props.idPrefix ?? ''}tail-${props.route.id}`;
  // A casing's ends: `case-` keeps them apart from any edge's own (`arrow-retry-case`).
  const caseId = () => `${props.idPrefix ?? ''}case-arrow-${props.route.id}`;
  const caseTailId = () => `${props.idPrefix ?? ''}case-tail-${props.route.id}`;
  const markerInk = () => (props.selected || props.paired ? 'var(--accent)' : wire());
  const head = () => drawnHead(look(), edge(), message());
  const waypoints = () =>
    props.interactive && props.selected
      ? (props.doc.layout.edges[props.route.id]?.waypoints ?? [])
      : [];
  const description = () => {
    const e = edge();
    return `${findObject(props.doc, e.from)?.title} to ${findObject(props.doc, e.to)?.title}${e.label ? ', ' + e.label : ''}`;
  };

  return (
    <g
      class="edge"
      classList={{ selected: props.selected, paired: props.paired, editing: props.editing }}
      data-kind="edge"
      data-id={props.route.id}
      opacity={paint().opacity < 1 ? paint().opacity : undefined}
      tabindex={props.interactive ? 0 : undefined}
      role={props.interactive ? 'button' : undefined}
      aria-label={props.interactive ? description() : undefined}
    >
      <defs>
        <EndMarkerDef id={markerId()} kind={head()} ink={markerInk()} surface={look().canvas} />
        <EndMarkerDef
          id={tailId()}
          kind={tailOf(edge())}
          tail
          ink={markerInk()}
          surface={look().canvas}
        />
        <Show when={backing()}>
          {b => (
            <>
              <EndMarkerDef id={caseId()} kind={head()} ink={b()} surface={b()} cased />
              <EndMarkerDef
                id={caseTailId()}
                kind={tailOf(edge())}
                tail
                ink={b()}
                surface={b()}
                cased
              />
            </>
          )}
        </Show>
      </defs>
      <Show when={props.interactive}>
        <path class="edge-hit" d={props.route.path} />
      </Show>
      {/* A halo in the color under it breaks container borders and other lines where this line
          crosses them, so the connection reads as the stronger mark. Only there: along its whole
          length it reads as a doubled line, inside a tinted group most of all. */}
      <For each={halos()}>
        {piece => (
          <>
            <path
              class="edge-halo"
              d={piece.d}
              stroke={piece.surface.fill}
              stroke-width={HALO_WIDTH}
              fill="none"
            />
            <Show when={piece.surface.tint}>
              {t => (
                <path
                  class="edge-halo"
                  d={piece.d}
                  stroke={t().fill}
                  stroke-opacity={t().opacity}
                  stroke-width={HALO_WIDTH}
                  fill="none"
                />
              )}
            </Show>
          </>
        )}
      </For>
      <Show when={backing()}>
        {b => (
          <path
            class="edge-casing"
            d={props.route.path}
            fill="none"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke={b()}
            stroke-width={width() + 3}
            marker-end={head() === 'none' ? undefined : `url(#${caseId()})`}
            marker-start={tailOf(edge()) === 'none' ? undefined : `url(#${caseTailId()})`}
          />
        )}
      </Show>
      <path
        class="edge-line"
        d={props.route.path}
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke={wire()}
        stroke-width={width()}
        stroke-dasharray={
          paint().dash ?? (edge().dashed || props.route.blocked ? '5 5' : undefined)
        }
        marker-end={head() === 'none' ? undefined : `url(#${markerId()})`}
        marker-start={tailOf(edge()) === 'none' ? undefined : `url(#${tailId()})`}
      />
      <Show when={props.route.label}>
        {label => (
          <g data-edge-label>
            <Show when={label().leader}>
              {line => (
                <path
                  data-edge-label-leader
                  d={line().path}
                  fill="none"
                  stroke={wire()}
                  stroke-width="1"
                />
              )}
            </Show>
            <rect
              class="edge-label-bg"
              x={label().x - label().w / 2}
              y={label().y - label().h / 2}
              width={label().w}
              height={label().h}
              rx={4}
              fill={labelBg().fill}
            />
            <Show when={labelBg().tint}>
              {t => (
                <rect
                  class="edge-label-bg"
                  x={label().x - label().w / 2}
                  y={label().y - label().h / 2}
                  width={label().w}
                  height={label().h}
                  rx={4}
                  fill={t().fill}
                  fill-opacity={t().opacity}
                />
              )}
            </Show>
            <Show when={look().style.edgeLabels === 'pill' && !message()}>
              <rect
                class="edge-label-pill"
                x={label().x - label().w / 2}
                y={label().y - label().h / 2}
                width={label().w}
                height={label().h}
                rx={4}
                fill="none"
                stroke={wire()}
                stroke-width={1}
                pointer-events="none"
              />
            </Show>
            <Show when={at().icon}>
              {box => (
                <DiagramIcon
                  icons={props.doc.icons}
                  name={edge().icon!}
                  x={box().x}
                  y={box().y}
                  size={box().size}
                  ink={stroke()}
                  uid={`${props.idPrefix ?? ''}icon-${props.route.id}`}
                />
              )}
            </Show>
            <text
              class="edge-label"
              text-anchor="middle"
              dominant-baseline="central"
              x={at().x}
              y={at().y}
              fill={stroke()}
              font-family={labelType().family}
              font-size={String(labelType().size)}
              font-weight={String(labelType().weight)}
              fill-opacity={paint().inkFade}
              text-decoration={paint().strike ? 'line-through' : undefined}
            >
              <For each={labelLines()}>
                {(line, i) => (
                  <tspan x={at().x} dy={i() ? labelType().lineHeight : 0}>
                    {line}
                  </tspan>
                )}
              </For>
            </text>
          </g>
        )}
      </Show>
      <For each={waypoints()}>
        {(p, i) => (
          <rect
            class="waypoint"
            data-waypoint={i()}
            x={p.x - 5}
            y={p.y - 5}
            width={10}
            height={10}
            rx={2}
            aria-label="Bend point"
          />
        )}
      </For>
    </g>
  );
}

/**
 * The stretch of a line that crosses cells to reach a cell with no free side, drawn over the
 * cells, with a dot where it meets that cell.
 */
export function CrossingView(props: { doc: Diagram; route: DrawnRoute; selected?: boolean }) {
  const edge = () => findEdge(props.doc, props.route.id)!;
  const look = () => resolveAppearance(props.doc.appearance);
  const paint = () => statusPaint(look(), edge().status);
  const ink = () =>
    props.selected ? 'var(--accent)' : strokeOf(sharedPaints(props.doc)().get(props.route.id)!);
  return (
    <Show when={props.route.cross}>
      {cross => (
        <g
          class="edge-crossing"
          pointer-events="none"
          opacity={paint().opacity < 1 ? paint().opacity : undefined}
        >
          <line
            x1={cross()[0].x}
            y1={cross()[0].y}
            x2={cross()[1].x}
            y2={cross()[1].y}
            stroke={ink()}
            stroke-width={paint().width ? paint().width! - 0.5 : 1.4}
            stroke-dasharray={paint().dash ?? (edge().dashed ? '5 5' : undefined)}
          />
          <circle cx={cross()[1].x} cy={cross()[1].y} r={3.5} fill={ink()} />
        </g>
      )}
    </Show>
  );
}

/** The end handles of a selected connection. Drawn above the shapes, whose ports sit at the same points. */
export function ReconnectHandles(props: { route: DrawnRoute; zoom: number }) {
  return (
    <g data-kind="edge" data-id={props.route.id}>
      <Show when={props.zoom}>
        {k => (
          <For each={[0, props.route.points.length - 1]}>
            {(at, i) => (
              <>
                <circle
                  class="reconnect-hit"
                  data-reconnect={i() ? 'to' : 'from'}
                  cx={props.route.points[at].x}
                  cy={props.route.points[at].y}
                  r={7 / k()}
                />
                <circle
                  class="reconnect-handle"
                  data-reconnect={i() ? 'to' : 'from'}
                  cx={props.route.points[at].x}
                  cy={props.route.points[at].y}
                  r={4 / k()}
                  aria-label={
                    i() ? 'Move the end of this connection' : 'Move the start of this connection'
                  }
                />
              </>
            )}
          </For>
        )}
      </Show>
    </g>
  );
}
