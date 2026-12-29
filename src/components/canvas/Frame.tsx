import { createUniqueId, For, onCleanup, Show } from 'solid-js';
import { resolveAppearance } from '../../model/appearance';
import type { DiagramFrame } from '../../model/frame';
import { headingLines, headingTypes } from '../../model/heading';
import { footnoteMarkup } from '../../model/footnote';
import { gridMarkup } from '../../model/grid';
import { legendMarkup } from '../../model/legend';
import type { Diagram } from '../../model/types';
import { exportHref } from '../../state/links';
import { HEADING_EDIT } from '../../state/session/actions';
import { useDiagramSession } from '../session-context';

type Key = 'title' | 'subtitle';

/**
 * Where the title or subtitle line sits, or would sit once added: a missing title goes in the
 * frame's top margin, or above the subtitle; a missing subtitle goes under the title. A subtitle
 * is offered only once there is a title.
 */
export function headingSlot(doc: Diagram, frame: DiagramFrame, key: Key) {
  const look = resolveAppearance(doc.appearance),
    types = headingTypes(look),
    lines = headingLines(
      look,
      doc.appearance.heading,
      frame.heading.x,
      frame.heading.y,
      frame.heading.wrap,
    ),
    line = lines.find(l => l.key === key),
    title = lines.findLast(l => l.key === 'title'),
    w = Math.max(240, frame.x + frame.w - frame.heading.x - 40),
    // A wrapped subtitle edits over all its lines.
    h = types[key].lineHeight * Math.max(1, lines.filter(l => l.key === key).length);
  const y = line
    ? line.y
    : key === 'title'
      ? lines.length
        ? lines[0].y - h
        : frame.y + 2
      : title && title.y + title.type.lineHeight;
  return y === undefined ? undefined : { x: frame.heading.x, y, w, h, type: types[key] };
}

/**
 * The frame an export draws round the diagram, drawn on the canvas: the heading above the drawing
 * and the key under it, from the same geometry as `inspect --svg` and the editor's exports.
 * Double-click the title or subtitle to edit it; drag the right edge to widen the frame.
 */
export function Frame() {
  const s = useDiagramSession();
  const look = () => resolveAppearance(s.drawnAppearance());
  const frame = s.viewerFrame;
  onCleanup(() => s.cancelFrameResize());
  const lines = () =>
    headingLines(
      look(),
      s.doc.appearance.heading,
      frame().heading.x,
      frame().heading.y,
      frame().heading.wrap,
    );
  // Footnotes, then the key; link clicks land on the click targets `TextHits` draws over them.
  const legend = () =>
    footnoteMarkup(look(), frame().foot, frame().foot.x, frame().foot.y, href =>
      exportHref(s, href),
    ) + legendMarkup(look(), frame().key, frame().legend.x, frame().legend.y, s.doc.icons);
  const ghost = (key: Key) => {
    if (s.doc.appearance.heading?.[key] || s.inlineEditId() === HEADING_EDIT[key]) return;
    // Frame notes sit where a missing subtitle would go, as exports draw them.
    if (key === 'subtitle' && frame().notes.some(n => n.inFrame)) return;
    return headingSlot(s.doc, frame(), key);
  };
  const onEdgeDown = (e: PointerEvent) => {
    if (e.button) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    s.beginFrameResize(e.clientX);
  };
  const onEdgeMove = (e: PointerEvent) => {
    if (s.dragWidth() === undefined) return;
    e.stopPropagation();
    s.moveFrameResize(e.clientX);
  };
  const onEdgeUp = (e: PointerEvent) => {
    if (s.dragWidth() === undefined) return;
    e.stopPropagation();
    s.endFrameResize();
  };

  const dots = `${createUniqueId()}-page-dots`;
  // On a deck page the slide is the frame: no page of its own, no heading and no width to drag.
  const deck = () => !!s.deckPage();
  return (
    <g class="diagram-frame" classList={{ resizing: s.dragWidth() !== undefined }}>
      <rect
        display={deck() ? 'none' : undefined}
        class="diagram-frame-page"
        x={frame().x}
        y={frame().y}
        width={frame().w}
        height={frame().h}
        fill={look().canvas}
        // The UI's line color glares on a dark drawing; there the border is the drawing's own.
        style={look().dark ? { stroke: look().group.stroke } : undefined}
      />
      <Show when={!deck() && look().grid}>
        <g
          pointer-events="none"
          // The dots are built from the look's own color, never from file text.
          // eslint-disable-next-line solid/no-innerhtml
          innerHTML={gridMarkup(look(), frame(), dots)}
        />
      </Show>
      <For each={lines()}>
        {line => (
          <text
            class="diagram-frame-heading"
            classList={{ editing: s.inlineEditId() === HEADING_EDIT[line.key] }}
            x={line.x}
            y={line.y + line.type.lineHeight / 2}
            dominant-baseline="central"
            font-family={line.type.family}
            font-size={String(line.type.size)}
            font-weight={String(line.type.weight)}
            fill={line.fill}
            data-text={HEADING_EDIT[line.key]}
          >
            {line.text}
          </text>
        )}
      </For>
      <For each={deck() ? [] : (['title', 'subtitle'] as const)}>
        {key => (
          <Show when={ghost(key)}>
            {slot => (
              <text
                class="diagram-frame-ghost"
                x={slot().x}
                y={slot().y + slot().h / 2}
                dominant-baseline="central"
                font-family={look().annotation.family}
                font-size={String(look().annotation.size)}
                fill={look().muted}
                data-text={HEADING_EDIT[key]}
              >
                {key === 'title' ? 'Double-click to add a title' : 'Double-click to add a subtitle'}
              </text>
            )}
          </Show>
        )}
      </For>
      {/* The key markup escapes its labels, as in exports. */}
      {/* eslint-disable-next-line solid/no-innerhtml */}
      <g class="diagram-frame-legend" pointer-events="none" innerHTML={legend()} />
      <rect
        display={deck() ? 'none' : undefined}
        class="diagram-frame-edge"
        data-frame-edge
        role="separator"
        aria-orientation="vertical"
        aria-label="Frame width. Drag to widen the frame."
        x={frame().x + frame().w - 6 / s.doc.camera.k}
        y={frame().y}
        width={12 / s.doc.camera.k}
        height={frame().h}
        onPointerDown={onEdgeDown}
        onPointerMove={onEdgeMove}
        onPointerUp={onEdgeUp}
        onPointerCancel={() => s.cancelGesture()}
      />
    </g>
  );
}
