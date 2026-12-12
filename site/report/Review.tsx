import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  untrack,
} from 'solid-js';
import {
  canvasBox,
  drawnDiff,
  drawnOf,
  drawnSvg,
  markAround,
  markBox,
  marksSvg,
  REPORT_LIMITS,
  type Mark,
  type Rect,
} from '../../src/model/report';
import { itemBox } from '../../src/runtime/geometry';
import { runtimeVersion } from '../../src/runtime/version';
import { draw, drawDeck, paperOf } from '../draw';
import { deckPageName, deckPages, deckPageSvg, hasSlides } from '../../src/dsl/slides';
import { readSource } from '../../src/dsl/syntax';
import { highlightHtml } from '../highlight';
import { releaseOf } from '../../src/lib/report-link';
import type { Copy } from '../../src/lib/report-words';
import { markAt, type Point } from './marks';
import { sendReport } from './report';

type Tool = Mark['kind'];
const TOOLS: [Tool, string, string, string][] = [
  ['rect', 'Rectangle', 'M2.5 3.5h11v9h-11z', 'Drag a box, or click a shape or line to box it'],
  ['arrow', 'Arrow', 'M3 13L13 3M6.5 3H13v6.5', 'Drag an arrow to what is wrong'],
  ['text', 'Text', 'M3.5 4V3h9v1M8 3v10M6 13h4', 'Click where the text goes'],
];

const ZOOM = { min: 0.1, max: 4 };
/** Room around the drawing for marks, and how far past a mark near the edge the canvas goes. */
const MARGIN = 120,
  ROOM = 40;
const clamp = (z: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, z));
const round = (v: number) => Math.round(v * 10) / 10;

const NOTES = {
  same: 'Your words and the numbers in them were replaced on this device. Dates, sizes and the layout stay.',
  changed:
    'Your words and the numbers in them were replaced on this device. Dates and sizes stay. This changed the layout a little, and you chose to send it as is.',
  original: 'This holds your original text, because you chose to send it.',
};

/** The diagram as it will be sent, with marks on top, a note and Send. */
export function Review(props: {
  copy: Copy;
  /** Why a file dropped or pasted over this report did not open. */
  refused: string;
  onReset: () => void;
  /** A new copy of the same diagram is being made: nothing may be sent from this one. */
  pending?: boolean;
  /**
   * Hide the words again with ids kept or not, carrying the marks and note over. Only when this
   * page hid the words itself.
   */
  rehide?: (keepIds: boolean, carry: { marks: Mark[]; note: string; pageAt: number }) => void;
}) {
  const [drawing] = createResource(
    () => props.copy.source,
    source => (hasSlides(readSource(source)) ? drawDeck(source) : draw(source)),
  );
  // A deck shows one page at a time: the one the copy names, else its first.
  // eslint-disable-next-line solid/reactivity
  const [page, setPage] = createSignal(props.copy.slide);
  const pages = createMemo(() => {
    const deck = drawing()?.deck;
    return deck ? deckPages(deck) : [];
  });
  /**
   * The page on screen, as the Page list names it: the one picked, else the one the copy names
   * (a panel names its print page) or holds the place of.
   */
  const shownPage = () => {
    const deck = drawing()?.deck,
      name = page() ?? pages()[props.copy.pageAt ?? 0];
    try {
      return deck ? deckPageName(deck, name) : name;
    } catch {
      return name;
    }
  };
  const svg = createMemo(() => {
    const d = drawing();
    if (!d?.deck) return d?.svg ?? null;
    try {
      return deckPageSvg(d.deck, shownPage(), d.fontCss);
    } catch {
      return null;
    }
  });
  // Marks a link brought (`draftably report --mark`) are the first marks, ready to adjust.
  // eslint-disable-next-line solid/reactivity
  const [marks, setMarks] = createSignal<Mark[]>(props.copy.marks ?? []);
  /** The ids the sender's side drew elsewhere than this page does. */
  const elsewhere = createMemo(() => {
    const geo = drawing()?.geometry,
      sent = props.copy.drawn,
      here = geo && drawnOf(geo, 'cli', id => id);
    return sent && here ? drawnDiff(sent, here) : [];
  });
  const [history, setHistory] = createSignal<Mark[][]>([]);
  const [tool, setTool] = createSignal<Tool>('rect');
  const [picked, setPicked] = createSignal(-1);
  const [shape, setShape] = createSignal<Mark | null>(null);
  const [typing, setTyping] = createSignal<Point | null>(null);
  // eslint-disable-next-line solid/reactivity
  const [note, setNote] = createSignal(props.copy.note ?? '');
  const [state, setState] = createSignal<'editing' | 'sending' | 'sent'>('editing');
  const [problem, setProblem] = createSignal('');
  const [reportId, setReportId] = createSignal('');
  const [copied, setCopied] = createSignal(false);
  const [zoom, setZoom] = createSignal(1);
  const NONE: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** The drawing's own box. */
  const [box, setBox] = createSignal(NONE);
  /** What shows: the drawing with its margin. It only grows, so nothing shrinks under a mark. */
  const [view, setView] = createSignal(NONE);
  let canvas!: HTMLDivElement;
  let sheet!: HTMLDivElement;
  let stage!: HTMLDivElement;
  let layer: SVGGElement | undefined;

  const sent = () => state() === 'sent';
  // What was sent is what shows: no mark or word changes from the press on Send. While the copy
  // is hidden again, the marks and note it carries are the ones taken at the click: an edit then
  // would be lost.
  const locked = () => state() !== 'editing' || !!props.pending;

  const change = (next: Mark[]) => {
    setHistory(h => [...h, marks()]);
    setMarks(next);
  };
  const add = (mark: Mark) => {
    if (marks().length >= REPORT_LIMITS.marks)
      return setProblem(`A report holds at most ${REPORT_LIMITS.marks} marks.`);
    change([...marks(), mark]);
    setPicked(marks().length - 1);
  };
  const undo = () => {
    const before = history().at(-1);
    if (!before || locked()) return;
    setHistory(h => h.slice(0, -1));
    setMarks(before);
    setPicked(-1);
  };
  const remove = () => {
    const i = picked();
    if (i < 0 || locked()) return;
    change(marks().filter((_, at) => at !== i));
    setPicked(-1);
  };

  const fit = () => {
    const { w, h } = view();
    const room = canvas.getBoundingClientRect();
    if (!w || !h || !room.width) return;
    sheet.style.margin = '';
    setZoom(clamp(Math.min(1.5, (room.width - 32) / w, (room.height - 32) / h)));
  };

  /** Move the sheet so the drawing, which grew `left` and `up` pixels, stays where it was. */
  const hold = (was: DOMRect, left: number, up: number) => {
    // From the canvas's corner, then by margin where there is room and by scrolling where not.
    sheet.style.margin = '0';
    const now = sheet.getBoundingClientRect();
    const x = was.left - left - now.left,
      y = was.top - up - now.top;
    if (x > 0) sheet.style.marginLeft = `${x}px`;
    else canvas.scrollLeft -= x;
    if (y > 0) sheet.style.marginTop = `${y}px`;
    else canvas.scrollTop -= y;
  };

  // The drawing goes in once; the marks layer is a group in the same SVG, so both share one set of
  // `viewBox` units at every zoom, as they do when the service draws the report.
  createEffect(
    on(svg, svg => {
      if (!svg) return;
      // The SVG comes from our own renderer, which escapes every label.
      stage.innerHTML = svg;
      const el = stage.querySelector('svg')!;
      const [x, y, w, h] = el.getAttribute('viewBox')!.split(/\s+/).map(Number);
      layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      layer.setAttribute('class', 'report-layer');
      el.append(layer);
      shown = undefined;
      setBox({ x, y, w, h });
      setView(canvasBox({ x, y, w, h }, untrack(marks), MARGIN, ROOM));
      fit();
    }),
  );
  /** The view and zoom on screen. */
  let shown: { view: Rect; zoom: number } | undefined;
  createEffect(() => {
    const to = view(),
      z = zoom();
    const el = stage.querySelector('svg');
    if (!el) return;
    // The canvas grew: any growth would move a centred sheet, so it is held still.
    const was = shown && shown.zoom === z && shown.view !== to ? shown.view : undefined;
    const at = was && sheet.getBoundingClientRect();
    el.setAttribute('viewBox', `${to.x} ${to.y} ${to.w} ${to.h}`);
    el.setAttribute('width', String(to.w * z));
    el.setAttribute('height', String(to.h * z));
    if (was && at) hold(at, (was.x - to.x) * z, (was.y - to.y) * z);
    shown = { view: to, zoom: z };
  });
  createEffect(() => {
    const drawn = box();
    const draft = shape();
    const all = draft ? [...marks(), draft] : marks();
    // A mark near the edge, or a drag past it, grows the canvas.
    const need = canvasBox(drawn, all, MARGIN, ROOM);
    setView(v => {
      const x = Math.min(v.x, need.x),
        y = Math.min(v.y, need.y),
        w = Math.max(v.x + v.w, need.x + need.w) - x,
        h = Math.max(v.y + v.h, need.y + need.h) - y;
      return x === v.x && y === v.y && w === v.w && h === v.h ? v : { x, y, w, h };
    });
    const on = marks()[picked()];
    const ring = on && markBox(on);
    if (!layer) return;
    layer.innerHTML =
      (props.copy.drawn && elsewhere().length ? drawnSvg(props.copy.drawn, elsewhere()) : '') +
      marksSvg(all) +
      (ring
        ? `<rect class="report-picked" x="${ring.x - 6}" y="${ring.y - 6}" width="${ring.w + 12}" height="${ring.h + 12}" rx="6"/>`
        : '');
  });

  /** The pointer in `viewBox` units. */
  const pointOf = (e: PointerEvent): Point => {
    const svg = stage.querySelector('svg')!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: round(p.x), y: round(p.y) };
  };

  /** A box around the drawn node, edge or group `id`. */
  const boxAround = (id: string): Mark | null => {
    const geo = drawing()?.geometry,
      found = geo && itemBox(geo, id);
    return found ? markAround(found, 6) : null;
  };

  let drag: { from: Point; x: number; y: number; item?: string } | undefined;
  const dragged = (from: Point, to: Point): Mark | null => {
    if (tool() === 'rect')
      return {
        kind: 'rect',
        x: Math.min(from.x, to.x),
        y: Math.min(from.y, to.y),
        w: round(Math.abs(to.x - from.x)),
        h: round(Math.abs(to.y - from.y)),
      };
    if (tool() === 'arrow') return { kind: 'arrow', x1: from.x, y1: from.y, x2: to.x, y2: to.y };
    return null;
  };
  const moved = (e: PointerEvent) =>
    !!drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4;

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || locked() || !layer || (e.target as Element).closest('input')) return;
    e.preventDefault();
    // A text still being typed is placed first.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    stage.setPointerCapture(e.pointerId);
    // The drawn object under the press, by its id: the marks layer has none.
    const item = (e.target as Element).closest('[data-id]')?.getAttribute('data-id') ?? undefined;
    drag = { from: pointOf(e), x: e.clientX, y: e.clientY, item };
  };
  const onMove = (e: PointerEvent) => {
    if (drag && moved(e)) setShape(dragged(drag.from, pointOf(e)));
  };
  const onUp = (e: PointerEvent) => {
    if (!drag) return;
    const mark = moved(e) ? dragged(drag.from, pointOf(e)) : null;
    const { from: at, item } = drag;
    drag = undefined;
    setShape(null);
    if (mark) return add(mark);
    // A click picks the mark under it. Where there is none, the text tool types, and the
    // rectangle boxes the node, edge or group clicked.
    const i = markAt(marks(), at, 6 / zoom());
    setPicked(i);
    if (i >= 0) return;
    if (tool() === 'text') setTyping(at);
    const around = tool() === 'rect' && item ? boxAround(item) : null;
    if (around) add(around);
  };

  const place = (text: string) => {
    const at = typing();
    setTyping(null);
    const words = text.trim();
    // Just under where the text was typed.
    if (at && words) add({ kind: 'text', x: at.x, y: round(at.y + 5), text: words });
  };

  /** Zoom to `next`, keeping the point (`px`, `py`) of the canvas where it is. */
  const zoomAt = (next: number, px: number, py: number) => {
    const was = zoom(),
      left = canvas.scrollLeft,
      top = canvas.scrollTop;
    sheet.style.margin = '';
    setZoom(next);
    canvas.scrollLeft = ((left + px) * next) / was - px;
    canvas.scrollTop = ((top + py) * next) / was - py;
  };
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const frame = canvas.getBoundingClientRect();
    zoomAt(
      clamp(zoom() * Math.exp(-e.deltaY * 0.01)),
      e.clientX - frame.left,
      e.clientY - frame.top,
    );
  };
  /** The − and + buttons: a step about the middle of what shows. */
  const step = (by: number) =>
    zoomAt(clamp(zoom() * by), canvas.clientWidth / 2, canvas.clientHeight / 2);

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if ((e.metaKey || e.ctrlKey) && e.key === 'z') undo();
    else if (e.key === 'Escape') setPicked(-1);
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));

  const send = async () => {
    setState('sending');
    setProblem('');
    setPicked(-1);
    const result = await sendReport(
      {
        source: props.copy.source,
        marks: marks(),
        note: note(),
        version: runtimeVersion,
        // A link names the CLI or editor that made it; a file opened here was made by the site.
        app: props.copy.app ?? `site ${releaseOf(__DRAFTABLY_BUILD__)}`,
        layout: props.copy.layout,
        ...(props.copy.drawn ? { drawn: props.copy.drawn } : {}),
        ...(pages().length ? { slide: shownPage() } : {}),
      },
      location.origin,
    );
    if ('error' in result) {
      setState('editing');
      setProblem(result.error);
    } else {
      setReportId(result.id);
      setState('sent');
    }
  };

  const broken = () => drawing() && !svg();

  return (
    <div class="report-body">
      <section class="report-draw" aria-label="Diagram and marks">
        <div class="report-bar" role="toolbar" aria-label="Marks">
          <For each={TOOLS}>
            {([id, label, path, hint]) => (
              <button
                type="button"
                title={hint}
                class="report-tool"
                aria-pressed={tool() === id}
                disabled={locked()}
                onClick={() => setTool(id)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d={path} />
                </svg>
                {label}
              </button>
            )}
          </For>
          <span class="report-sep" />
          <button
            type="button"
            class="report-tool"
            disabled={!history().length || locked()}
            onClick={undo}
          >
            Undo
          </button>
          <button
            type="button"
            class="report-tool"
            disabled={picked() < 0 || locked()}
            onClick={remove}
          >
            Delete
          </button>
          <Show when={pages().length}>
            <label class="select report-page" title="The page of the deck this report is about">
              <span class="select-label">Page</span>
              <select
                aria-label="Page"
                value={shownPage()}
                disabled={locked()}
                onChange={e => {
                  // Marks sit on one page: a new page starts with none.
                  setHistory([]);
                  setMarks([]);
                  setPicked(-1);
                  setPage(e.currentTarget.value);
                }}
              >
                <For each={pages()}>{name => <option value={name}>{name}</option>}</For>
              </select>
            </label>
          </Show>
          <div class="report-zoom">
            <button
              type="button"
              class="report-tool"
              aria-label="Zoom out"
              title="Zoom out"
              disabled={zoom() <= ZOOM.min}
              onClick={() => step(1 / 1.25)}
            >
              −
            </button>
            <button
              type="button"
              class="report-tool report-percent"
              title="Fit to view. Ctrl/⌘ + wheel or pinch to zoom"
              onClick={fit}
            >
              {Math.round(zoom() * 100)}%
            </button>
            <button
              type="button"
              class="report-tool"
              aria-label="Zoom in"
              title="Zoom in"
              disabled={zoom() >= ZOOM.max}
              onClick={() => step(1.25)}
            >
              +
            </button>
          </div>
        </div>
        <div
          class="report-canvas"
          ref={canvas}
          style={{ background: svg() ? paperOf(svg()!) : undefined }}
          onWheel={onWheel}
        >
          <Show when={broken()}>
            <p class="report-broken">
              This page cannot draw this diagram. You can still send it with a note.
            </p>
          </Show>
          <div class="report-sheet" ref={sheet}>
            <div
              class="report-stage"
              classList={{ 'is-locked': locked() }}
              ref={stage}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={() => ((drag = undefined), setShape(null))}
            />
            <Show when={typing()}>
              {at => (
                <input
                  class="report-type"
                  aria-label="Mark text"
                  maxlength={REPORT_LIMITS.markText}
                  style={{
                    left: `${(at().x - view().x) * zoom()}px`,
                    top: `${(at().y - view().y) * zoom()}px`,
                  }}
                  ref={input => queueMicrotask(() => input.focus())}
                  onKeyDown={e => {
                    if (e.key === 'Enter') place(e.currentTarget.value);
                    if (e.key === 'Escape') setTyping(null);
                  }}
                  onBlur={e => place(e.currentTarget.value)}
                />
              )}
            </Show>
          </div>
        </div>
      </section>
      <aside class="report-side">
        <h1>This is exactly what we receive.</h1>
        <p>
          {NOTES[props.copy.layout]}
          {props.copy.keptIds ? ' Your ids stay as you wrote them.' : ''} Your marks and note are
          sent as you write them, so leave private words out.
        </p>
        <Show when={props.rehide}>
          {rehide => (
            <label class="report-keep">
              <input
                type="checkbox"
                ref={box => {
                  // Shows the new choice while the copy is hidden again; once nothing is pending
                  // it shows what the copy on screen was hidden with, which Send sends. A
                  // cancelled choice so returns to the copy's.
                  createEffect(() => {
                    const kept = !!props.copy.keptIds;
                    if (!props.pending) box.checked = kept;
                  });
                }}
                disabled={locked()}
                onChange={e =>
                  rehide()(e.currentTarget.checked, {
                    marks: marks(),
                    note: note(),
                    pageAt: Math.max(0, pages().indexOf(shownPage())),
                  })
                }
              />
              Keep IDs (they may hold private words)
            </label>
          )}
        </Show>
        <Show when={elsewhere().length}>
          <p class="report-elsewhere">
            Your {props.copy.drawn?.by === 'editor' ? 'editor' : 'draftably'} drew{' '}
            {elsewhere().length === 1 ? '1 thing' : `${elsewhere().length} things`} in another place
            than this page does. The dashed blue lines show where you saw them. The report sends
            your drawing too.
          </p>
        </Show>
        <label class="report-note">
          What is wrong?
          <textarea
            rows={4}
            maxlength={REPORT_LIMITS.note}
            placeholder="This line crosses the box."
            disabled={locked()}
            value={note()}
            onInput={e => setNote(e.currentTarget.value)}
          />
        </label>
        <div class="report-send">
          <Show
            when={!sent()}
            fallback={
              <button type="button" class="tool" onClick={() => props.onReset()}>
                Report another
              </button>
            }
          >
            <button
              type="button"
              class="tool primary"
              disabled={state() === 'sending' || !drawing() || props.pending}
              onClick={() => void send()}
            >
              Send report
            </button>
            <button type="button" class="tool quiet" onClick={() => props.onReset()}>
              Start over
            </button>
          </Show>
        </div>
        <p
          class="report-answer"
          classList={{ 'is-error': !sent() && !!(problem() || props.refused) }}
          role="status"
        >
          <Show when={sent()} fallback={problem() || props.refused}>
            {reportId() ? 'Sent as report ' : 'Sent.'}
            <code>{reportId()}</code>
            <Show when={reportId()}>
              <button
                type="button"
                class="tool quiet report-copy"
                onClick={() =>
                  void navigator.clipboard.writeText(reportId()).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  })
                }
              >
                {copied() ? 'Copied' : 'Copy'}
              </button>
            </Show>
          </Show>
        </p>
        <h2>Diagram source we receive</h2>
        <pre class="report-source">
          {/* highlightHtml escapes the source. */}
          {/* eslint-disable-next-line solid/no-innerhtml */}
          <code innerHTML={highlightHtml(props.copy.source)} />
        </pre>
      </aside>
    </div>
  );
}
