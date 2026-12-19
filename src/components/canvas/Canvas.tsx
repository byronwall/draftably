import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from 'solid-js';
import { setActiveSession } from '../../state/active-session';
import { BrushDock } from '../sculpt/BrushDock';
import { TimelineDeck } from '../sculpt/TimelineDeck';
import { CrossingView, EdgeView, ReconnectHandles } from '../scene/EdgeView';
import { GroupView } from '../scene/GroupView';
import { NodeChrome, NodeView } from '../scene/NodeView';
import { Lifelines, SequenceBackdrop } from '../scene/Lifelines';
import { TimelineViews } from '../scene/TimelineView';
import { replyPair } from '../../model/status';
import { CodeEditor } from './CodeEditor';
import { InlineEditor } from './InlineEditor';
import { Overlay } from './Overlay';
import { Frame } from './Frame';
import { Notes } from './Notes';
import { TextHits } from './TextHits';
import { SlidePage, StepBar } from './SlidePage';
import { StateBar } from './StateBar';
import { ZoomControls } from './ZoomControls';
import { KeptPlacements } from './KeptPlacements';
import { LayoutPreviewBar } from '../LayoutPreviewBar';
import { Icon } from '../Icon';
import './canvas.css';
import { useDiagramSession } from '../session-context';

const CANVAS_LABEL =
  'Diagram canvas. N adds a box. Enter edits. C connects. Drag nodes to edit; drag background to pan. ' +
  'Escape returns to Edit. Shift drag selects. The wheel zooms; Shift + wheel pans. Question mark opens shortcuts.';

export interface CanvasProps {
  /** Open the host's context menu; the canvas has already selected what was clicked. */
  onContextMenu?: (e: MouseEvent) => void;
  /** Files dropped on the canvas. Without it the canvas takes no drops. */
  onDropFiles?: (files: File[]) => Promise<void> | void;
  /** Shown under the hint on an empty canvas, such as a button that builds from a list. */
  emptyAction?: JSX.Element;
  /** The host's slot targets, above the drawing and below the chrome layer. */
  anchorLayer?: HTMLElement;
  /** Nodes a host body covers: their titles hide, and their ports and handles draw on top. */
  bodies?: () => ReadonlySet<string>;
}

/** Host content and form fields that take their own focus and keys. */
const FIELD = '[data-draft-input], input, textarea, select, [contenteditable]';

/**
 * The canvas for the session in context: drawing, selection, dragging, inline editing, layout
 * previews, the timeline and the brush. Pointing at it or focusing it makes its session active.
 */
export function Canvas(props: CanvasProps) {
  const s = useDiagramSession();
  // SVG ids are page-wide: each canvas prefixes its own, so a second canvas on the page draws
  // its own dots and arrowheads, not the first one's.
  const idPrefix = `${createUniqueId()}-`;
  let stage!: HTMLElement;
  let svg!: SVGSVGElement;
  let world!: SVGGElement;
  const [dropping, setDropping] = createSignal(false);
  let dragDepth = 0;

  onMount(() => {
    s.registerCanvas(svg);
    const observer = new ResizeObserver(([entry]) =>
      s.setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(stage);
    svg.addEventListener('wheel', s.onWheel, { passive: false });
    // Before any handler inside it runs, so menus, shortcuts and commands act on this session.
    const activate = () => setActiveSession(s);
    // A press on the drawing takes focus from anything outside it, such as a host's field in a
    // viewer's slot, so the next key reaches this editor. Most presses call preventDefault, so
    // the browser would leave focus where it was. A press on a field keeps the field's focus.
    const press = (e: PointerEvent) => {
      activate();
      if (e.composedPath().some(n => n instanceof Element && n.matches(FIELD))) return;
      // The page's focus, through every shadow root: it may sit far outside this editor.
      let active = stage.ownerDocument.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      if (active && active !== stage.ownerDocument.body && !stage.contains(active)) s.focusCanvas();
    };
    stage.addEventListener('pointerdown', press, true);
    stage.addEventListener('focusin', activate, true);
    // Keyboard, screen-reader and synthetic clicks needn't come with a pointerdown or focusin.
    stage.addEventListener('click', activate, true);
    onCleanup(() => {
      observer.disconnect();
      svg.removeEventListener('wheel', s.onWheel);
      stage.removeEventListener('pointerdown', press, true);
      stage.removeEventListener('focusin', activate, true);
      stage.removeEventListener('click', activate, true);
    });
  });

  const camera = () => s.doc.camera;
  // The drawing in the chosen emphasis state; edits still go to `doc`.
  const shown = createMemo(s.drawnDoc);
  const isSelected = (id: string) => s.selection().has(id);
  const onTimeline = createMemo(
    () => new Set((shown().layout.timelines ?? []).flatMap(t => t.ids)),
  );
  // In a sequence, one selected message brings its call or its replies with it, and their bar.
  const paired = createMemo(() => {
    const only = s.singleSelection();
    return new Set(only ? replyPair(shown(), only) : []);
  });
  const pairedBars = () =>
    (shown().layout.sequence?.activations ?? []).filter(b => paired().has(b.call));
  const empty = () => !s.nodeIds().length && !s.groupIds().length;
  // Memos hold each answer by reference, so a pointer move that changes neither redraws no box.
  const shifts = createMemo(() => s.drag()?.shift);
  const lifted = createMemo(() => new Set(s.drag()?.lifted));

  const onPointerUp = (e: PointerEvent) => {
    s.onPointerUp(e);
    try {
      svg.releasePointerCapture(e.pointerId);
    } catch {
      // Already released.
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth = 0;
    setDropping(false);
    void props.onDropFiles?.([...(e.dataTransfer?.files ?? [])]);
  };
  const hasFiles = (e: DragEvent) =>
    !!props.onDropFiles && !!e.dataTransfer?.types.includes('Files');

  return (
    <main
      ref={stage}
      class="stage"
      classList={{
        'is-dragging': !!s.drag() && s.drag()!.kind === 'pan',
        // While a gesture runs, nothing under the pointer takes a hover look.
        'is-gesture': !!s.drag() && s.drag()!.kind !== 'pan',
        'drop-refused': !!s.drag()?.refused,
        'space-held': s.spaceHeld(),
        'has-timeline': s.timelineOpen(),
        'has-brush': s.brushActive(),
      }}
      data-tool={s.tool()}
      aria-label="Diagram workspace"
      onDragEnter={e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth++;
        setDropping(true);
      }}
      onDragOver={e => hasFiles(e) && e.preventDefault()}
      onDragLeave={() => {
        if (--dragDepth <= 0) setDropping(false);
      }}
      onDrop={onDrop}
    >
      <svg
        ref={svg}
        class="canvas"
        role="application"
        tabindex="0"
        aria-label={CANVAS_LABEL}
        onPointerDown={s.onPointerDown}
        onPointerMove={s.onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => s.resetModifiers()}
        onPointerLeave={s.brushPointerLeave}
        onLostPointerCapture={() => s.brushActive() && s.cancelStroke()}
        onDblClick={s.onDoubleClick}
        onContextMenu={e => {
          e.preventDefault();
          s.selectForContextMenu(e);
          props.onContextMenu?.(e);
        }}
      >
        <defs>
          <pattern
            id={`${idPrefix}canvas-dots`}
            width="24"
            height="24"
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${camera().x % (24 * camera().k)},${camera().y % (24 * camera().k)}) scale(${camera().k})`}
          >
            <circle cx="1" cy="1" r=".7" fill="var(--dot)" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${idPrefix}canvas-dots)`} />
        <g
          ref={world}
          class="scene"
          classList={{
            connecting: s.tool() === 'connect' || !!s.connectFrom(),
            reflowing: !!s.drag()?.shift,
          }}
          transform={`translate(${camera().x},${camera().y}) scale(${camera().k})`}
        >
          <SlidePage part="under" />
          {/* A build step that hides the page's diagram hides all of it, hit targets too (#962). */}
          <Show when={!s.diagramHidden()}>
            <Show when={!empty()}>
              <Frame />
            </Show>
            <SequenceBackdrop doc={shown()} part="panel" />
            <g>
              <For each={s.groupIds()}>
                {id => (
                  <GroupView
                    doc={shown()}
                    id={id}
                    rect={s.sceneRects().get(id)!}
                    selected={isSelected(id)}
                    dropTarget={s.drag()?.dropTargetId === id}
                    shift={shifts()?.[id]}
                    lifted={lifted().has(id)}
                    editing={s.inlineEditId() === id}
                    interactive
                    zoom={camera().k}
                    idPrefix={idPrefix}
                  />
                )}
              </For>
            </g>
            <TimelineViews
              doc={shown()}
              rect={id => s.sceneRects().get(id)}
              selected={isSelected}
            />
            <SequenceBackdrop doc={shown()} part="phases" />
            <Lifelines doc={s.doc} ids={s.nodeIds()} rect={id => s.sceneRects().get(id)} />
            <SequenceBackdrop doc={shown()} part="bars" />
            <For each={pairedBars()}>
              {b => (
                <rect class="activation-paired" x={b.x} y={b.y} width={b.w} height={b.h} rx="1.5" />
              )}
            </For>
            <g>
              <For each={s.routeIds()}>
                {id => (
                  <Show when={s.routesById().get(id)}>
                    {route => (
                      <EdgeView
                        doc={shown()}
                        route={route()}
                        selected={isSelected(id)}
                        paired={!isSelected(id) && paired().has(id)}
                        editing={s.inlineEditId() === id}
                        interactive
                        idPrefix={idPrefix}
                      />
                    )}
                  </Show>
                )}
              </For>
            </g>
            <g>
              <For each={s.nodeIds().filter(id => !onTimeline().has(id))}>
                {id => (
                  <NodeView
                    doc={shown()}
                    id={id}
                    rect={s.geometry(id)}
                    selected={isSelected(id)}
                    editing={s.inlineEditId() === id}
                    dropTarget={s.drag()?.dropTargetId === id}
                    shift={shifts()?.[id]}
                    lifted={lifted().has(id)}
                    interactive
                    zoom={camera().k}
                    body={props.bodies?.().has(id)}
                    idPrefix={idPrefix}
                  />
                )}
              </For>
            </g>
          </Show>
          <SlidePage part="over" />
          <Show when={!s.diagramHidden()}>
            <For each={s.routeIds().filter(id => s.canReconnect(id))}>
              {id => (
                <Show when={s.routesById().get(id)}>
                  {route => <ReconnectHandles route={route()} zoom={camera().k} />}
                </Show>
              )}
            </For>
            <g>
              <For each={s.edgeIds()}>
                {id => (
                  <Show when={s.routesById().get(id)?.cross && s.routesById().get(id)}>
                    {route => (
                      <CrossingView doc={s.doc} route={route()} selected={isSelected(id)} />
                    )}
                  </Show>
                )}
              </For>
            </g>
            <Show when={s.doc.appearance.notes?.length}>
              <Notes />
            </Show>
            <Show when={!empty()}>
              <TextHits />
            </Show>
          </Show>
          <Overlay />
        </g>
      </svg>
      {props.anchorLayer}
      <Show when={props.bodies?.().size}>
        {/* Above the host's bodies: the ports and handles of the nodes they cover. A gesture
            that starts here captures the pointer here, so this layer takes the canvas's
            handlers too. */}
        <svg
          class="canvas-chrome"
          aria-hidden="true"
          onPointerDown={s.onPointerDown}
          onPointerMove={s.onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => s.resetModifiers()}
          onDblClick={s.onDoubleClick}
        >
          <g transform={`translate(${camera().x},${camera().y}) scale(${camera().k})`}>
            <For each={s.nodeIds().filter(id => props.bodies!().has(id))}>
              {id => (
                <NodeChrome
                  doc={shown()}
                  id={id}
                  rect={s.geometry(id)}
                  selected={isSelected(id)}
                  zoom={camera().k}
                />
              )}
            </For>
          </g>
        </svg>
      </Show>

      <Show when={s.fileUndrawn() && s.sourceError()}>
        {error => (
          <div class="empty-canvas" role="alert">
            <h2>This file has an error, so nothing is drawn.</h2>
            <p>{error().message}</p>
          </div>
        )}
      </Show>
      <Show when={empty() && !s.deckPage() && !s.fileUndrawn()}>
        <div class="empty-canvas">
          <h2>Draw something.</h2>
          <p>
            <kbd>N</kbd> adds a box. Type a title, then <kbd>Tab</kbd> to keep going.
          </p>
          {props.emptyAction}
        </div>
      </Show>
      <InlineEditor />
      <CodeEditor />
      <Show when={s.deckPage()} fallback={<StateBar />}>
        <StepBar />
      </Show>
      <ZoomControls />
      <KeptPlacements />
      <TimelineDeck />
      <BrushDock />
      <LayoutPreviewBar />
      <Show when={dropping()}>
        <div class="drop-overlay">
          <Icon name="upload" />
          Drop an image or a saved diagram
        </div>
      </Show>
    </main>
  );
}
