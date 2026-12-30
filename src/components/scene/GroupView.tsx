import { createMemo, For, Show } from 'solid-js';
import { cellsBandOf, descendants, findGroup, findNode, isCollapsed } from '../../model/graph';
import { resolveAppearance, type ResolvedAppearance } from '../../model/appearance';
import { drawnSwatch } from '../../model/colors';
import { HALO_GAP, haloInk, MARKER, statusPaint } from '../../model/status';
import { truncateText } from '../../model/fonts';
import { groupDash, groupTitleAt, isUnlined, titleInkOver, tabPoint } from '../../model/labels';
import { sharedSurfaces } from './EdgeView';
import { groupLinkMark } from '../../model/link';
import type { Diagram, NodeLayout } from '../../model/types';
import { DiagramIcon, SceneGlyph } from '../Icon';
import { LinkMarkView } from './LinkMark';
import { PIN_SIZE, PositionBadge, RemovedMarker, ResizeHandles, shiftStyle } from './parts';
import { SOFT_PAD, SOFT_RADIUS, SOFT_TITLE } from '../../dsl/frame';
import { rectsOutline } from '../../model/outline';

/** The rest of a field that runs on into another row: its title after an ellipsis. */
export const pieceLabel = (title: string, w: number, look: ResolvedAppearance) =>
  truncateText(`… ${title}`, Math.max(0, w - 8), look.annotation);

/** A container's border is quieter than a connection: thinner and partly transparent. */
export const GROUP_BORDER = { width: 1, opacity: 0.65 };

export interface GroupViewProps {
  doc: Diagram;
  id: string;
  rect: NodeLayout;
  selected?: boolean;
  dropTarget?: boolean;
  /** A reorder drag slides this container aside to open the slot. */
  shift?: { dx: number; dy: number };
  /** The container is being carried by a drag. */
  lifted?: boolean;
  interactive?: boolean;
  zoom?: number;
  /** Prefix for the SVG ids this group defines, unique on the page. */
  idPrefix?: string;
  focused?: boolean;
  /** Its title is being edited in place, so the drawn title hides. */
  editing?: boolean;
}

export function GroupView(props: GroupViewProps) {
  const group = () => findGroup(props.doc, props.id)!;
  const look = () => resolveAppearance(props.doc.appearance);
  const color = () => drawnSwatch(props.doc, look(), props.id, 'group');
  const paint = () =>
    statusPaint(look(), props.doc.styles[props.id]?.status, props.doc.styles[props.id]?.spot);
  const collapsed = () => isCollapsed(props.doc, props.id);
  const shapeCount = createMemo(
    () => descendants(props.doc, props.id).filter(id => findNode(props.doc, id)).length,
  );
  /** A `cells` group's title band; its cells fill the rest of the frame edge to edge. */
  const cells = () => (collapsed() ? undefined : cellsBandOf(props.doc, props.id));
  // Titles wrap to the lines the compiler reserved, leaving room for the controls; a cells band
  // and the last line are shortened to fit.
  const at = createMemo(() =>
    groupTitleAt(group(), props.rect.w, look(), { cells: cells(), collapsed: collapsed() }),
  );
  const lines = () => at().lines;
  const title = () => lines()[lines().length - 1];
  const lineHeight = () => at().type.lineHeight;
  const dash = () =>
    paint().dash ?? (cells() ? undefined : groupDash(look(), props.doc.styles[props.id]?.status));
  const around = () => sharedSurfaces(props.doc)()(tabPoint(props.rect, at().tab!));
  const titleInk = () => titleInkOver(at(), color().ink, () => around().fill);
  /** Middle of the title's last line. */
  const lastBand = () => band() + (lines().length - 1) * lineHeight();
  const chrome = () => (cells() ? props.doc.layout.containers[props.id]?.cellsChrome : undefined);
  const w = () => props.rect.w;
  /** Middle of the title's first line, from the top of the frame. */
  const band = () => at().y;

  // A frameless group draws nothing; a soft group is a tint with a small label and no controls.
  const hull = () =>
    group().hull?.length ? group().hull! : [{ x: 0, y: 0, w: w(), h: props.rect.h }];
  const soft = () => (
    <g
      class="group soft"
      classList={{ selected: props.selected, focused: props.focused }}
      data-kind="group"
      data-id={props.id}
      transform={`translate(${props.rect.x},${props.rect.y})`}
      style={shiftStyle(props.shift)}
      opacity={paint().opacity < 1 ? paint().opacity : undefined}
      tabindex={props.interactive ? 0 : undefined}
      role={props.interactive ? 'button' : undefined}
      aria-label={props.interactive ? `${group().title}, soft group` : undefined}
      aria-pressed={props.interactive ? !!props.selected : undefined}
    >
      {/* One outline for the whole tint, so touching pieces join without seams or bites. */}
      <path class="group-bg" d={rectsOutline(hull(), SOFT_RADIUS)} fill={color().fill} />
      <text
        class="group-title"
        x={hull()[0].x + SOFT_TITLE.x}
        y={hull()[0].y + SOFT_TITLE.y}
        dominant-baseline="central"
        font-family={look().annotation.family}
        font-size={String(look().annotation.size)}
        font-weight={String(look().annotation.weight)}
        fill={color().ink}
        fill-opacity={paint().inkFade}
        text-decoration={paint().strike ? 'line-through' : undefined}
      >
        {truncateText(group().title, Math.max(40, hull()[0].w - 2 * SOFT_PAD), look().annotation)}
      </text>
    </g>
  );

  const boxed = () => (
    <g
      class="group"
      classList={{
        selected: props.selected,
        'drop-target': props.dropTarget,
        focused: props.focused,
        editing: props.editing,
        lifted: props.lifted,
      }}
      data-kind="group"
      data-id={props.id}
      data-href={group().href}
      transform={`translate(${props.rect.x},${props.rect.y})`}
      style={shiftStyle(props.shift)}
      opacity={paint().opacity < 1 ? paint().opacity : undefined}
      tabindex={props.interactive ? 0 : undefined}
      role={props.interactive ? 'button' : undefined}
      aria-label={
        props.interactive ? `${group().title}, container, ${shapeCount()} shapes` : undefined
      }
      aria-pressed={props.interactive ? !!props.selected : undefined}
    >
      <Show when={paint().halo}>
        <rect
          x={-HALO_GAP}
          y={-HALO_GAP}
          width={w() + 2 * HALO_GAP}
          height={props.rect.h + 2 * HALO_GAP}
          rx={Math.min(10, look().radius + 4) + HALO_GAP}
          fill="none"
          stroke={haloInk(look())}
          stroke-width={2}
        />
      </Show>
      <rect
        class="group-bg"
        width={w()}
        height={props.rect.h}
        rx={cells() ? Math.min(4, look().radius) : Math.min(10, look().radius + 4)}
        fill={color().fill}
        stroke={isUnlined(props.doc, look(), props.id) ? 'none' : color().stroke}
        stroke-width={paint().width ?? GROUP_BORDER.width}
        stroke-opacity={paint().stroke || dash() ? 1 : GROUP_BORDER.opacity}
        stroke-dasharray={dash()}
      />
      <Show when={at().tab}>
        {tab => {
          const patch = (fill: () => string, opacity?: () => number) => (
            <rect
              x={tab().x}
              y={tab().y}
              width={tab().w}
              height={tab().h}
              fill={fill()}
              fill-opacity={opacity?.()}
              pointer-events="none"
            />
          );
          return (
            <>
              {patch(() => around().fill)}
              <Show when={around().tint}>
                {t =>
                  patch(
                    () => t().fill,
                    () => t().opacity,
                  )
                }
              </Show>
            </>
          );
        }}
      </Show>
      <rect
        class="group-header"
        data-group-header
        x={at().tab?.x}
        y={at().tab?.y}
        width={at().tab?.w ?? Math.max(0, w() - 30)}
        height={at().tab?.h ?? lastBand() + band()}
        fill="transparent"
      />
      <Show when={at().icon}>
        {icon => (
          <Show
            when={group().icon}
            fallback={
              <SceneGlyph
                name="group"
                x={icon().x}
                y={icon().y}
                size={icon().size}
                color={titleInk()}
              />
            }
          >
            {name => (
              <DiagramIcon
                icons={props.doc.icons}
                name={name()}
                x={icon().x}
                y={icon().y}
                size={icon().size}
                ink={titleInk()}
                uid={`${props.idPrefix ?? ''}icon-${props.id}`}
              />
            )}
          </Show>
        )}
      </Show>
      <text
        class="group-title"
        x={at().x}
        y={band()}
        dominant-baseline="central"
        font-family={at().type.family}
        font-size={String(at().type.size)}
        font-weight={String(at().type.weight)}
        fill={titleInk()}
        fill-opacity={paint().inkFade}
        text-decoration={paint().strike ? 'line-through' : undefined}
        pointer-events="none"
      >
        <For each={lines()}>
          {(line, i) => (
            <tspan x={at().x} y={band() + i() * lineHeight()}>
              {line}
            </tspan>
          )}
        </For>
      </text>
      <Show when={paint().marker}>
        <RemovedMarker
          x={w() - MARKER.inset}
          y={MARKER.inset}
          ink={color().stroke}
          canvas={look().canvas}
        />
      </Show>
      <Show when={group().href}>
        {href => (
          <LinkMarkView
            mark={groupLinkMark(title(), at().type, lastBand(), at().x)}
            href={href()}
            color={titleInk()}
            interactive={props.interactive}
          />
        )}
      </Show>
      <Show when={chrome()?.ruler}>
        {ruler => (
          <g
            class="cells-ruler"
            data-text-hint="Bit numbers come from the cells' sizes. Edit a cell's size to change them."
          >
            <For each={ruler().ticks}>
              {t => (
                <text
                  x={t.x}
                  y={ruler().y + ruler().h / 2}
                  text-anchor="middle"
                  dominant-baseline="central"
                  font-family={look().annotation.family}
                  font-size={String(look().annotation.size)}
                  fill={color().ink}
                >
                  {t.label}
                </text>
              )}
            </For>
          </g>
        )}
      </Show>
      <For each={Object.entries(chrome()?.pieces ?? {})}>
        {([id, pieces]) => {
          const c = () => drawnSwatch(props.doc, look(), id, 'node');
          return (
            <For each={pieces}>
              {r => (
                <g class="cell-piece" pointer-events="none">
                  <rect
                    x={r.x}
                    y={r.y}
                    width={r.w}
                    height={r.h}
                    fill={c().fill}
                    stroke={c().stroke}
                    stroke-width={1.2}
                  />
                  <text
                    x={r.x + r.w / 2}
                    y={r.y + r.h / 2}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-family={look().annotation.family}
                    font-size={String(look().annotation.size)}
                    fill={c().ink}
                    opacity={0.75}
                  >
                    {pieceLabel(findNode(props.doc, id)?.title ?? '', r.w, look())}
                  </text>
                </g>
              )}
            </For>
          );
        }}
      </For>
      <Show when={props.interactive}>
        <g
          class="group-collapse"
          data-collapse
          aria-label={`${collapsed() ? 'Expand' : 'Collapse'} container`}
        >
          <rect
            x={w() - 29}
            y={cells() ? band() - 12 : 5}
            width={24}
            height={24}
            rx={5}
            fill="transparent"
          />
          <path
            d={`M${w() - 22} ${cells() ? band() : 17}h10${collapsed() ? 'm-5-5v10' : ''}`}
            fill="none"
            stroke={color().ink}
            stroke-width={1.4}
          />
        </g>
        <PositionBadge
          id={props.id}
          pinned={!!props.rect.pinned}
          manual={!!props.rect.manual && props.doc.settings.showManual}
          x={w() - 26 - 9 - PIN_SIZE}
          y={(at().tab ? 17 : band()) - PIN_SIZE / 2}
          color={color().ink}
        />
      </Show>
      <Show when={collapsed()}>
        <text
          x={33}
          y={band() * 2 + 9}
          font-family={look().annotation.family}
          font-size="10"
          fill={color().ink}
          data-text-hint="Expand the container to see and edit its shapes."
        >
          {shapeCount()} shapes
        </text>
      </Show>
      <Show when={props.interactive && props.selected && !collapsed()}>
        <ResizeHandles rect={props.rect} zoom={props.zoom ?? 1} />
      </Show>
    </g>
  );

  return (
    <Show when={group().frame !== 'none'}>
      <Show when={group().frame === 'soft'} fallback={boxed()}>
        {soft()}
      </Show>
    </Show>
  );
}
