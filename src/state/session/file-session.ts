/**
 * A `.draft` file opened through `pnpm draftably open` (or `DIAGRAM_ROOT=… pnpm dev`), or an example
 * opened as a scratch copy.
 *
 * The file on disk is the source of truth. Each valid revision is compiled and projected into the
 * editor document; browser storage is switched off. An invalid revision keeps the last valid
 * drawing on screen and reports the error line.
 *
 * Committed viewer edits are translated into source statements (`dsl/translate.ts`), shown, and
 * saved with the revision they were based on. Undo and redo step through source versions. If the
 * file changes on disk while an edit is unsaved, the edit is kept aside and the file is shown;
 * the user then keeps the file or explicitly saves the edit over it.
 *
 * An example works the same way, except that nothing is sent to disk: its edits live in browser
 * storage until the user saves the example as a new file.
 */
import { batch, createSignal } from 'solid-js';
import { produce, unwrap } from 'solid-js/store';
import {
  checkSource,
  compile,
  completeIcons,
  type Diagnostic,
  type Scene,
} from '../../dsl/compile';
import { setIconSource, type IconSet } from '../../model/iconify';
import { edgeEnds, projectScene } from '../../dsl/project';
import { DslError, printSource, readSource } from '../../dsl/syntax';
import {
  anchorSurroundings,
  type Drop,
  keepDropped,
  movedOutsideEdit,
  positionLines,
  reflowGroup,
  tagDirection,
  translateEdit,
  KeptPlace,
  UnsupportedEdit,
} from '../../dsl/translate';
import { removeWhere, settleTimelines, statements } from '../../dsl/source-edits';
import { staleLines } from '../../dsl/stale';
import { slideSource, type SlideSource } from '../../dsl/slide-source';
import { parseDeck } from '../../dsl/slides';
import {
  releasePlacements,
  releaseAll,
  setLayoutRecipe,
  setLayoutShape,
  type ShapeChange,
  setRouting,
  UnstorableLayout,
  writeArrangement,
} from '../../dsl/layout-edits';
import type { RoutingResult } from '../../engines/routing-engine';
import { runShared } from '../../lib/engine-tasks';
import { cacheScene, cachedScene } from '../../lib/scene-cache';
import type { CodeFiles } from '../../model/code-src';
import { fromWire, type ImageFiles, type WireImages } from '../../model/image-file';
import { emptyDiagram, normalize, routingFingerprint } from '../../model/document';
import type { Diagram, LayoutSettings, Rect, RoutingSettings } from '../../model/types';
import { clone, parseOwn } from '../../model/geometry';
import { adoptTimelines, pruneTimelines } from '../../model/graph';
import { type EditKind } from './document';
import { step, syncAt, type Disk, type Effect, type Sync, type SyncEvent } from './sync';
import { toast, type ToastAction } from '../toast';
import type { DocumentPart } from './document';
import type { CanvasTextPart } from './canvas-text';
import {
  hidesDiagram,
  isDeckSource,
  layoutDeckView,
  pageKey,
  pageOf,
  sceneOf,
  type DeckView,
} from './deck';

/**
 * Read icon sets the local server has installed (`/api/icons`), so a served file draws the
 * `prefix:name` icons the CLI draws. Only the CLI's own server answers; elsewhere this is Lucide.
 */
async function useServedIconSets() {
  try {
    const res = await fetch('./api/icons');
    if (!res.ok) return;
    const prefixes: string[] = await res.json();
    setIconSource({
      load: async prefix =>
        prefixes.includes(prefix)
          ? ((await (await fetch(`./api/icons/${prefix}`)).json()) as IconSet)
          : undefined,
      list: () => prefixes,
    });
  } catch {
    // Lucide still draws.
  }
}

export interface FileSessionInfo {
  name: string;
  path: string;
  source: string;
  revision: string;
  /** Where the file's relative links start (files only). */
  root?: string;
  /** Set for an example: its id. The source is never written to disk. */
  example?: string;
  /** The file's path relative to the served folder (files only). */
  file?: string;
  /** The files its `src=` code nodes name, read by the file server (files only). */
  files?: CodeFiles;
  /** A deck's image files, base64 (files only). */
  images?: WireImages;
  /** The file server's count of changes when it read this (files only): see `sync.ts`. */
  seq?: number;
  /** The file server's run that counted `seq` (files only). */
  boot?: string;
}

export type FileStatus = 'saved' | 'saving' | 'invalid' | 'conflict' | 'failed' | 'offline';

interface SourceStep {
  before: string;
  after: string;
  label: string;
  /** Set for text typed in the Source panel: one focus of the panel undoes as one step. */
  burst?: number;
}
/** The id of the blank draft that New opens: a scratch copy with no example behind it. */
export const DRAFT_ID = 'untitled';
/** The scratch copy of a diagram from a link or the Playground. */
export const SHARED_ID = 'shared';
/** A bundled example, not a diagram someone wrote. */
const isExample = (id?: string) => id !== DRAFT_ID && id !== SHARED_ID;

/** What a move would save: the objects each line takes in, and the file with them. */
export interface MovePlan {
  lines: string[][];
  file?: string;
  refused?: string;
  /** Where boxes saved with a `near` were dropped, and the text that holds it (see `misplaced`). */
  drops?: Drop[];
  source?: string;
}

type Routes = { fingerprint: string; result: RoutingResult };
interface Compiled {
  scene: Scene;
  /** A deck: every page; `scene` is then the shown page's diagram, picked when it is shown. */
  deck?: DeckView;
  /** Routes drawn off the main thread, for the document `fingerprint` describes, or on their way. */
  routes?: Routes | Promise<Routes | undefined>;
}

/** The source scope a layout scope maps to: `root`, a group, or null for a loose selection. */
export function sourceScope(scope: { scope: string; containerId?: string }): string | null {
  if (scope.scope === 'all') return 'root';
  if (scope.scope === 'container' && scope.containerId) return scope.containerId;
  return null;
}
export { UnstorableLayout };

// --- Scratch edits ----------------------------------------------------------------------------

/** Unsaved example edits by key: `example:<id>`, or the `#s=` data of a shared diagram. */
const SCRATCH_STORE = 'draftably.scratch';

function readScratch(): Record<string, { source: string; at: number }> {
  try {
    return JSON.parse(localStorage.getItem(SCRATCH_STORE) ?? '{}');
  } catch {
    return {};
  }
}

export function createFileSession(s: DocumentPart & CanvasTextPart) {
  const state = (() => {
    const [info, setInfo] = createSignal<FileSessionInfo | null>(null);
    // Separate concerns, so a write for one never erases another: the save and a held conflict
    // (`sync`, see `sync.ts`) and the event stream. `fileStatus` is derived from them.
    const [sync, setSync] = createSignal<Sync>(syncAt({ source: '', revision: '', seq: 0 }));
    /** The event stream that follows the file on disk dropped and has not reopened. */
    const [offline, setOffline] = createSignal(false);
    const [sourceError, setSourceError] = createSignal<{ message: string; line: number } | null>(
      null,
    );
    const [scene, setScene] = createSignal<Scene | null>(null);
    const [undoStack, setUndoStack] = createSignal<SourceStep[]>([]);
    const [redoStack, setRedoStack] = createSignal<SourceStep[]>([]);
    /** Objects outside the last external change that moved anyway. */
    const [movedByChange, setMovedByChange] = createSignal<string[]>([]);
    /** A revision is being laid out; layout engines run asynchronously. */
    const [compiling, setCompiling] = createSignal(false);
    /** The open example came back with unsaved edits from an earlier visit. */
    const [restored, setRestored] = createSignal(false);
    /** The source has been edited since it opened, saved or not, undone or not. */
    const [edited, setEdited] = createSignal(false);
    return {
      edited,
      setEdited,
      restored,
      setRestored,
      compiling,
      setCompiling,
      movedByChange,
      setMovedByChange,
      info,
      setInfo,
      sync,
      setSync,
      offline,
      setOffline,
      sourceError,
      setSourceError,
      scene,
      setScene,
      undoStack,
      setUndoStack,
      redoStack,
      setRedoStack,
    };
  })();

  /** The open file or example, or null when the editor works on browser storage as usual. */
  const fileSession = state.info;
  /**
   * The file whose drawing is on screen: set when a source projects, so it lags `fileSession`
   * while another file opens or stays invalid. An editor draft opens and saves only when the two
   * agree.
   */
  const [shownFile, setShownFile] = createSignal<FileSessionInfo | null>(null);
  const fileMode = () => !!state.info();
  /**
   * The open file has not drawn yet: it is opening and the last file's drawing is still on screen,
   * or its first source has an error and nothing of it is shown.
   */
  const fileUndrawn = () => !!state.info() && shownFile() !== state.info();

  // --- Decks --------------------------------------------------------------------------------------

  /** The open file's pages when it is a deck, as last drawn; null for a diagram. */
  const [deckView, setDeckView] = createSignal<DeckView | null>(null);
  /** The page shown, by name (`why`, `runbook~2`, `p2`), and its build step: 0 draws it whole. */
  const [slide, setSlide] = createSignal(readSlideParam(s.options.urlState));
  /** The deck page on screen, or null when the file is a diagram. */
  const deckPage = () => {
    const view = deckView();
    return view ? pageOf(view, slide().name) : null;
  };
  /** The shown page's build step, from 1; 0 draws the page whole. A stale step counts as 0. */
  const slideStep = () => {
    const page = deckPage(),
      k = slide().step;
    return page && k <= page.layout.steps.length ? k : 0;
  };
  /** The shown build step hides the page's diagram block, as `slideSvg` at that step does. */
  const diagramHidden = () => {
    const page = deckPage();
    return !!page && hidesDiagram(page, slideStep());
  };

  /**
   * Show the page `name` at `step`. Another page projects its own diagram, so the selection is its
   * own; a step only changes what draws. Resolves true once another page is on screen, for the
   * caller to fit it.
   */
  /** Edit the deck's text with `edit` (a function of the whole file) as one undoable step. */
  function editFile(edit: (file: string) => string, label: string) {
    // A Source draft on screen draws lines the file does not hold yet.
    if (state.compiling() || state.sourceError() || shownSource !== localSource) {
      toast(
        state.sourceError()
          ? 'Fix the error in the file first.'
          : state.compiling()
            ? 'Still laying out the file. Try again in a moment.'
            : 'Save your edit in Source first.',
      );
      return Promise.resolve(false);
    }
    let next;
    try {
      next = edit(localSource);
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
      return Promise.resolve(false);
    }
    // The redraw restores the selection; the block being edited stays picked for the next field.
    return s.holdSlideBlock(() => commitFile(next, label, label));
  }

  async function showSlide(name: string, step = 0): Promise<boolean> {
    const view = deckView();
    if (!view) return false;
    const page = pageOf(view, name),
      same = page === deckPage();
    if (same && step === slideStep()) return false;
    if (!same && (queued || commands.length)) {
      // A waiting edit was made on the slide being left: it is not the next slide's.
      toast('The slide changed before your edit was saved, so it was not saved.');
      queued = null;
      commands.length = 0;
    }
    if (!same) s.setSlideBlock(null);
    const was = deckPage();
    setSlide({ name: pageKey(page), step: Math.max(0, Math.min(step, page.layout.steps.length)) });
    // Another panel of the same print page: each panel's page sits at its own origin, so the
    // camera moves with it and the page stays where it is on screen.
    if (!same && was?.n === page.n) {
      const c = s.doc.camera;
      s.setCamera({
        ...c,
        x: c.x - (page.origin.x - was.origin.x) * c.k,
        y: c.y - (page.origin.y - was.origin.y) * c.k,
      });
    }
    writeSlideParam(s.options.urlState, pageKey(page), slideStep());
    if (same) return false;
    // A newer revision is being laid out: it draws the page now chosen when it lands. Drawing the
    // shown revision here would replace it with an older one.
    if (state.compiling()) return true;
    return !!(await showSource(shownSource || localSource, []));
  }

  /**
   * The page and step `by` from the shown one: `by` pages, or `by` steps through each page's steps
   * with `steps`. Null at either end of the deck.
   */
  function slideFrom(by: number, steps = false): { name: string; step: number } | null {
    const view = deckView(),
      page = deckPage();
    if (!view || !page) return null;
    if (steps) {
      const k = slideStep() + by;
      if (k >= 0 && k <= page.layout.steps.length) return { name: pageKey(page), step: k };
    }
    const next = view.pages[page.n - 1 + by];
    return next ? { name: next.name, step: steps && by < 0 ? next.layout.steps.length : 0 } : null;
  }
  /** True while an example is open: edits are kept in this browser only. */
  const exampleMode = () => !!state.info()?.example;
  /** What a scratch copy is called on screen. */
  const scratchName = () => (isExample(state.info()?.example) ? 'Example' : 'Draft');
  /** The example has edits that are not in any file. */
  const exampleEdited = () => exampleMode() && state.undoStack().length > 0;
  /** The user already agreed to leave the page, so the browser need not ask again. */
  let leaving = false;
  const leaveAgreed = () => leaving;
  const agreeToLeave = () => void (leaving = true);
  /** The conflict's proposal: the edit held aside. Empty text is an edit too. */
  const held = () => state.sync().held;
  const conflictHeld = () => held() !== null;
  /** A held conflict or a failed save: an edit the user must keep, retry or drop. */
  const unresolved = () => conflictHeld() || state.sync().save === 'failed';
  /**
   * An edit that is not on disk and needs the user: a held conflict, a failed save, or Source
   * text in a served file that stays a draft once it settles (it does not compile).
   */
  const pendingEdit = () => unresolved() || (!!state.info()?.file && sourceDraft() !== null);
  /**
   * Refuse to leave the open file while it has a pending edit, with a toast that says why. Every
   * way to open something else in place asks this first, since a new session drops the edit. Ask
   * it after `settleEdits`, so Source text still on its way has saved or been held.
   */
  function leaveBlocked() {
    if (!pendingEdit()) return false;
    toast(
      unresolved()
        ? 'Your last edit was not saved. Retry it or keep the file before opening another.'
        : 'Your Source text has an error, so it was not saved. Fix or undo it before opening another.',
    );
    return true;
  }
  /** The event stream is down: the toolbar may show a conflict or failure over it. */
  const fileOffline = state.offline;
  /** What the toolbar shows: the concern that needs the user most wins. */
  const fileStatus = (): FileStatus =>
    held() !== null
      ? 'conflict'
      : state.sync().save === 'failed'
        ? 'failed'
        : state.offline()
          ? 'offline'
          : state.sync().save === 'saving'
            ? 'saving'
            : state.sourceError()
              ? 'invalid'
              : 'saved';
  const sourceError = state.sourceError;
  const fileScene = state.scene;
  const fileDiagnostics = (): Diagnostic[] =>
    deckView()?.layout.diagnostics ?? state.scene()?.diagnostics ?? [];
  const conflictProposal = held;
  const movedByChange = state.movedByChange;
  const fileCompiling = state.compiling;
  /** The open example's unsaved edits were restored from browser storage. */
  const exampleRestored = () => exampleMode() && state.restored();

  /** The revision last confirmed on disk. */
  const diskRevision = () => state.sync().disk.revision;
  /** Selects this file's session on the server: `?file=…`. */
  let fileQuery = '';
  /**
   * Names this editor to the server, on its event stream and its saves, so the server sends a
   * save to every other editor of the file but not back to this one: an echo of an older save,
   * heard while a newer one is in flight, would put the older text back.
   */
  const client = Math.random().toString(36).slice(2);
  const withClient = (query: string) => `${query}${query ? '&' : '?'}client=${client}`;
  /** What an edit is called once it is kept: saved to disk, or only in the example. */
  const keptLabel = () => (exampleMode() ? `${scratchName()} only` : 'Saved');
  /** The source the viewer shows; it differs from the disk's while a save is pending. */
  let localSource = '';
  /**
   * Source ids given to new objects whose saved version is not drawn yet. An edit made in that
   * window still names the editor's temporary id, so it is translated through these first.
   */
  const pendingIds = new Map<string, string>();
  /**
   * The source those objects were created in, or a local edit of it. The ids hold only there: a
   * source someone else wrote (a host, the disk) can use the same id for another object.
   */
  let pendingFor = '';
  const pendingId = (id: string, source: string) =>
    source === pendingFor ? pendingIds.get(id) : undefined;
  /** A local edit turns the current source into `next`: objects created in it are still there. */
  function carryPending(next: string) {
    if (pendingFor !== localSource) pendingIds.clear();
    pendingFor = next;
  }
  /** An edit made while the file was compiling, saved once the compile finishes. */
  let queued: { before: string; after: string; label: string } | null = null;
  /**
   * Editor commands waiting for the revision being laid out. Each one reads the latest drawn
   * source when it runs, so a change on disk made meanwhile is checked, not written over.
   */
  const commands: { session: FileSessionInfo | null; run: () => void }[] = [];
  /** The last revision could not be drawn (not a source error): commands are refused until one is. */
  let undrawable = false;
  /** Set while waiting edits run: a command a running one submits waits its turn. */
  let flushing = false;
  const flushQueued = () => {
    // A drawing of text not committed yet (Source panel typing): its caller commits, then flushes.
    if (shownSource !== localSource || flushing) return;
    flushing = true;
    try {
      drain();
    } finally {
      flushing = false;
    }
  };
  const drain = () => {
    const edit = queued;
    queued = null;
    if (edit) handleEdit(edit.before, edit.label, 'edit', edit.after);
    // Each command that edits starts a compile, so the rest wait for that one in turn.
    while (commands.length && !state.compiling()) {
      const { session, run } = commands.shift()!;
      // A command belongs to the file it was made in: another file never receives it.
      if (session !== state.info()) toast('Another file is open now, so your edit was not saved.');
      else run();
    }
  };
  /**
   * Run an editor command against the latest drawn source: now, or once the revision being laid
   * out is on screen. A command holds what its editor opened with and the fields it writes, not a
   * snapshot of the drawing, so it applies to whatever the file says by then.
   */
  function whenDrawn(command: () => void) {
    if (undrawable) return toast('The file could not be drawn, so your edit was not saved.');
    if (state.info() && (state.compiling() || shownSource !== localSource || flushing))
      commands.push({ session: state.info(), run: command });
    else {
      flushQueued();
      command();
    }
  }
  const renamePending = <T>(value: T): T =>
    pendingIds.size && pendingFor === localSource
      ? JSON.parse(JSON.stringify(value), function (key, v) {
          if (pendingIds.has(key) && this && typeof this === 'object' && !Array.isArray(this)) {
            this[pendingIds.get(key)!] = v;
            return undefined;
          }
          return typeof v === 'string' ? (pendingIds.get(v) ?? v) : v;
        })
      : value;
  /** The file's whole text: on a deck, every slide. */
  const currentSource = () => localSource;
  let slideCache: { file: string; id: string; src: SlideSource | null } | undefined;
  /** On a deck, the shown slide's diagram as a source of its own; null on a print page. */
  function slideText(file = localSource): SlideSource | null {
    const page = deckPage();
    if (!page || (page.layout.panels && !page.panel)) return null;
    const id = page.panel ?? page.name.split('~')[0];
    if (slideCache?.file !== file || slideCache.id !== id) {
      let src: SlideSource | null = null;
      try {
        src = slideSource(file, id, codeFiles);
      } catch (error) {
        if (!(error instanceof DslError)) throw error;
      }
      slideCache = { file, id, src };
    }
    return slideCache.src;
  }
  /**
   * The source the editor's tools read and write: the file, or on a deck the shown slide's diagram.
   * `toFile` turns an edited one back into the file.
   */
  const editSource = () => slideText()?.text ?? localSource;
  /** A checked canvas edit updates timeline marks before layout. An invalid draft leaves them alone. */
  let timelineFile = '';
  const timelineSource = () => slideText(timelineFile)?.text ?? timelineFile;
  const toFile = (source: string) => slideText()?.splice(source) ?? source;
  /** A line of `editSource()` as the file writes it: on a slide, its root is `<slide>.diagram`. */
  const asWritten = (line: string) => {
    const page = deckPage(),
      id = slideText() && (page!.panel ?? page!.name.split('~')[0]);
    return id ? line.replace(/^(layout|order) root\b/, `$1 ${id}.diagram`) : line;
  };
  /** A deck page the tools cannot edit yet: a print page. */
  const pageLocked = () => !!deckPage() && !slideText();
  /** `currentSource` as a signal, for views that follow the text as edits rewrite it. */
  const [liveSource, setLiveSource] = createSignal('');
  function setLocal(source: string) {
    localSource = source;
    setLiveSource(source);
  }
  /** Text typed in the Source panel that is not the shown source yet: pending, or invalid. */
  const [sourceDraft, setDraft] = createSignal<string | null>(null);
  /**
   * Counts the versions of the file taken from outside: an open, a change on disk, a 409. A save
   * of ours is not one. A count, since revision ids carry no order and a file can return to one.
   */
  let outside = 0;
  /** `outside` when the Source draft started: the draft was typed against that version. */
  let draftBase = 0;

  /** Editor state that is not in the file and survives each reprojection. */
  const viewState = () => {
    const current = unwrap(s.doc);
    return {
      settings: clone(current.settings),
      camera: { ...current.camera },
      theme: current.theme,
      collapsed: [...current.collapsed],
    };
  };

  let showing = 0;
  /** The source the drawing on screen was projected from. */
  let shownSource = '';

  /** How a redrawn file reaches the scene's routes; `scene.ts` registers it (it imports this module). */
  let routeSink: {
    adopt: (routes: { fingerprint: string; result: RoutingResult }) => void;
    quick: (on: boolean) => void;
    /** A shown revision's full routes are still on their way from the worker. */
    awaiting: (on: boolean) => void;
  } = { adopt: () => {}, quick: () => {}, awaiting: () => {} };
  const setRouteSink = (sink: typeof routeSink) => (routeSink = sink);

  /**
   * The text of the files the source's `src=` code nodes name, from the file server. Examples and
   * the static app have none, so those nodes draw a placeholder.
   */
  let codeFiles: CodeFiles | undefined;
  /** The files as one string, which keys compiled scenes along with the source. */
  let codeFilesKey = '';
  /** A deck's `image src=` files, as the CLI reads them; the static app has none. */
  let imageFiles: ImageFiles | undefined;
  /**
   * The pictures the drawing on screen was laid out with. A picture event can change
   * `imageFiles` with no redraw (the file it names is held, or not drawn yet), and a report's
   * layout check must use what the sender sees.
   */
  let drawnImages: ImageFiles | undefined;
  /** The `seq` and server run of the report the files were last taken from. */
  let filesAt: { seq: number; boot?: string } = { seq: 0 };
  /**
   * Take the server's copy of the `src=` files; true when it differs from the one shown. A report
   * older than the one they were taken from is not: a save's answer can arrive after a newer event.
   */
  function takeFiles({
    files,
    images,
    seq = 0,
    boot,
  }: {
    files?: CodeFiles;
    images?: WireImages;
    seq?: number;
    boot?: string;
  }) {
    if (seq < filesAt.seq && boot === filesAt.boot) return false;
    filesAt = { seq, boot };
    const some = (o?: object) => !!o && Object.keys(o).length > 0,
      key = some(files) || some(images) ? JSON.stringify([files ?? {}, images ?? {}]) : '';
    if (key === codeFilesKey) return false;
    codeFiles = some(files) ? files : undefined;
    imageFiles = some(images) ? fromWire(images!) : undefined;
    codeFilesKey = key;
    return true;
  }

  /** Recently compiled sources. A preview and the commit that follows compile the same source. */
  const compiled = new Map<string, Promise<Compiled>>();
  function compileCached(source: string): Promise<Compiled> {
    const key = codeFilesKey ? source + '\0' + codeFilesKey : source;
    let scene = compiled.get(key);
    if (!scene) {
      scene = isDeckSource(source) ? compileDeck(source) : compileOffThread(source, key);
      compiled.set(key, scene);
      const forget = () => compiled.delete(key);
      // An icon that did not load is asked for again the next time the file opens.
      scene.then(c => c.scene.diagnostics.some(d => d.code === 'unknown-icon') && forget(), forget);
      while (compiled.size > 16) compiled.delete(compiled.keys().next().value!);
    }
    return scene;
  }

  /** The scene a compile draws on the canvas: on a deck, the shown slide's diagram. */
  const pageScene = (c: Compiled) =>
    c.deck ? sceneOf(c.deck, pageOf(c.deck, slide().name)) : c.scene;

  /**
   * Refuse a file that does not compile. On a deck, `source` is the slide diagram the edit wrote:
   * its scene is returned, and the deck is read for its own rules.
   */
  function checkEdit(file: string, source = file): Scene | null {
    if (!isDeckSource(file)) return checkSource(file, codeFiles);
    const deck = parseDeck(file, codeFiles, imageFiles);
    if (source === file) return null;
    // A view can show a calculated queue without its source. Validate its resolved
    // model, as the exported slide does, instead of parsing the selection again.
    const page = deckPage();
    const id = page?.panel ?? page?.name.split('~')[0];
    const block = deck.slides.find(p => p.id === id)?.blocks.find(b => b.kind === 'diagram');
    return checkSource(block?.kind === 'diagram' ? block.model : source, codeFiles);
  }

  /** A deck, laid out as the CLI lays it out. Its diagrams are small, so this runs here. */
  async function compileDeck(source: string): Promise<Compiled> {
    const deck = await layoutDeckView(source, codeFiles, imageFiles);
    return { scene: deck.empty, deck };
  }

  /**
   * Layout and routing run in the engine worker while the drawing stays responsive. Layout takes
   * milliseconds and routing seconds on a large file, so the scene comes back first and is drawn
   * with quick routes; its full routes follow. A source the worker refuses is compiled here again,
   * which reports the error with its line.
   */
  async function compileOffThread(source: string, key: string): Promise<Compiled> {
    // The files `key` was made from: a files event during the await below must not mix in.
    const files = codeFiles;
    // Opened before, by this build: the routes stand if this view projects the same document.
    const kept = await cachedScene<{ scene: Scene; routes: Routes }>(key);
    if (kept) return kept;
    const view = viewState();
    let scene: Scene;
    try {
      // The worker reads Lucide only; a set the local server has fills in here.
      scene = await completeIcons(await runShared({ kind: 'compile', source, files }));
    } catch {
      return { scene: await compile(source, files) };
    }
    const routes = runShared({ kind: 'scene', source, view, files }).then(
      ({ fingerprint, routing }) => {
        const routes = { fingerprint, result: routing };
        // An icon that did not load is asked for again the next time the file opens.
        if (!scene.diagnostics.some(d => d.code === 'unknown-icon'))
          void cacheScene(key, { scene, routes });
        return routes;
      },
      () => undefined,
    );
    return { scene, routes };
  }

  /**
   * Compile `source` and show it. Resolves to the scene, or null when the source is invalid or a
   * newer call superseded this one.
   */
  async function showSource(
    source: string,
    selection: string[] | (() => string[]) = s.selectedIds(),
    mapId: (id: string) => string = id => id,
  ): Promise<Scene | null> {
    const ticket = ++showing;
    // Read before the compile below reads them: this drawing is laid out with these.
    const images = imageFiles;
    state.setCompiling(true);
    let scene: Scene, routes: Compiled['routes'], deck: DeckView | undefined;
    try {
      const compiled = await compileCached(source);
      ({ routes, deck } = compiled);
      scene = pageScene(compiled);
    } catch (error) {
      if (ticket !== showing) return null;
      state.setCompiling(false);
      routeSink.quick(false);
      if (!(error instanceof DslError)) {
        // Nothing will draw this revision: waiting edits are refused, not left to wait.
        if (queued || commands.length)
          toast('The file could not be drawn, so your edit was not saved.');
        queued = null;
        commands.length = 0;
        undrawable = true;
        throw error;
      }
      state.setSourceError({ message: error.message, line: error.line });
      undrawable = false;
      // Nothing of this file was drawn yet: the canvas must not keep another diagram.
      if (fileUndrawn()) s.restoreDocument(Object.assign(emptyDiagram(''), viewState()));
      // Waiting edits run now and are refused: the file has an error to fix first.
      if (source === localSource) shownSource = source;
      else if (commands.length) {
        // Typed text with an error replaced the drawing they waited for: they are refused, so a
        // later redraw never saves them unasked.
        commands.length = 0;
        toast('The source has an error, so your edit was not saved.');
      }
      flushQueued();
      return null;
    }
    if (ticket !== showing) return null;
    // The worker's routes stand only if it projected the same document; otherwise the scene routes it.
    const adopt = (r: Routes | undefined) => {
      if (r?.fingerprint === routingFingerprint(unwrap(s.doc))) routeSink.adopt(r);
    };
    const pending = routes instanceof Promise ? routes : null;
    if (pending)
      void pending.then(r => {
        if (ticket !== showing) return;
        batch(() => {
          adopt(r);
          routeSink.awaiting(false);
        });
      });
    batch(() => {
      // A projection that a newer one superseded never mapped its new ids: the saved ones still do.
      const drawn = projectScene(scene, viewState());
      s.mapSourceIds(id => {
        const mapped = mapId(id);
        return mapped !== id ? mapped : (pendingId(id, source) ?? id);
      }, drawn);
      s.restoreDocument(drawn, { keepCamera: true });
      timelineFile = source;
      shownSource = source;
      drawnImages = images;
      undrawable = false;
      // The drawing on screen is now this file's, in the same batch as its projection.
      setShownFile(state.info());
      if (!pending) adopt(routes as Routes | undefined);
      routeSink.awaiting(!!pending);
      // A drag in a file keeps quick routes until its saved version is drawn.
      routeSink.quick(false);
      // Selected text (a note, a legend row) stays selected across its own save.
      if (!s.selectedText())
        s.setSelection(typeof selection === 'function' ? selection() : selection);
      state.setScene(scene);
      // The shown page keeps its place on screen: its origin follows the diagram's own bounds, so
      // the camera moves with it and only the diagram changes.
      const was = deckPage(),
        now = deck && was && pageOf(deck, pageKey(was));
      if (was && now && pageKey(now) === pageKey(was)) {
        const c = s.doc.camera;
        s.setCamera({
          ...c,
          x: c.x - (now.origin.x - was.origin.x) * c.k,
          y: c.y - (now.origin.y - was.origin.y) * c.k,
        });
      }
      setDeckView(deck ?? null);
      state.setSourceError(null);
      state.setCompiling(false);
    });
    flushQueued();
    return scene;
  }

  function resetHistory() {
    state.setUndoStack([]);
    state.setRedoStack([]);
  }

  /**
   * Step the sync machine and run what it says. Resolves once a disk version it shows is drawn.
   */
  function dispatch(event: SyncEvent): Promise<void> {
    const drawn: Promise<unknown>[] = [];
    batch(() => {
      const { next, effects } = step(state.sync(), event, localSource);
      state.setSync(next);
      for (const effect of effects) drawn.push(run(effect));
    });
    return Promise.all(drawn).then(() => {});
  }

  function run(effect: Effect): Promise<unknown> {
    switch (effect.do) {
      case 'put':
        return put(effect.source, effect.base);
      case 'take':
        return takeDisk(effect.disk, effect.announce);
      case 'hold':
        return holdAgainst(effect.disk);
      case 'done':
        if (savedMessage) toast(savedMessage, savedAction);
        savedMessage = null;
        savedAction = undefined;
        return Promise.resolve();
    }
  }

  /** Show a newer file from disk. Local history cannot undo past someone else's change. */
  async function takeDisk({ source }: Disk, announce: boolean) {
    const previous = state.scene(),
      previousSource = localSource;
    setLocal(source);
    outside++;
    resetHistory();
    // Ids the last local edits gave new objects do not carry into a source someone else wrote.
    pendingIds.clear();
    const scene = await showSource(source);
    if (!scene || !announce) return;
    const moved = previous
      ? movedOutsideEdit(previous, scene, readSource(previousSource), readSource(source))
      : [];
    state.setMovedByChange(moved);
    const name = state.info()!.name;
    toast(
      moved.length
        ? `${name} changed on disk · also moved: ${moved.slice(0, 4).join(', ')}${moved.length > 4 ? '…' : ''}`
        : `${name} changed on disk.`,
    );
  }

  // --- Saving -----------------------------------------------------------------------------------

  /** Shown once the server confirms the save, so a refused save never reads as saved. */
  let savedMessage: string | null = null;
  /** A button on that message, such as keeping a drop's exact position. */
  let savedAction: ToastAction | undefined;

  function save() {
    // Every kept edit, undo and redo is saved through here.
    state.setEdited(true);
    if (hostSave) {
      // A host owns the text: it receives every kept edit and stores it however it likes.
      void dispatch({ type: 'kept' });
      savedMessage = null;
      savedAction = undefined;
      hostSave(localSource);
      return;
    }
    if (exampleMode()) {
      // Examples keep their edits in browser storage; there is no file to write.
      keepScratch();
      if (savedMessage) toast(savedMessage, savedAction);
      savedMessage = null;
      savedAction = undefined;
      return;
    }
    void dispatch({ type: 'edit' });
  }

  /** Send `sending` to disk and tell the sync machine how it went. */
  async function put(sending: string, base: string) {
    // The session this save belongs to.
    const session = state.info();
    let res: Response, body;
    try {
      res = await fetch(`./api/source${withClient(fileQuery)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source: sending, base }),
      });
      body = await res.json();
    } catch {
      toast('Not saved: the file server is not reachable.');
      return dispatch({ type: 'failed' });
    }
    // Another file opened while this save was in flight: its answer is not that file's, and an
    // edit made in that file meanwhile is saved on its own once this one ends.
    if (state.info() !== session) return dispatch({ type: 'orphaned' });
    // The 409 carries the file as the server read it.
    if (res.status === 409)
      return dispatch({
        type: 'refused',
        disk: { source: body.source, revision: body.revision, seq: body.seq, boot: body.boot },
      });
    if (!res.ok) {
      toast(`Not saved: ${body.error ?? res.statusText}`);
      return dispatch({ type: 'failed' });
    }
    // The save may name another src= file; draw it once the server has read it.
    if (takeFiles(body)) void showSource(localSource);
    return dispatch({
      type: 'saved',
      sent: sending,
      revision: body.revision,
      seq: body.seq,
      boot: body.boot,
    });
  }

  /** The unsaved edit is held aside (the machine keeps it): show the newer file. */
  function holdAgainst({ source }: Disk) {
    savedMessage = null;
    savedAction = undefined;
    setLocal(source);
    outside++;
    resetHistory();
    return showSource(source);
  }

  /** Discard the edit that could not be saved and keep the file as it is on disk. */
  function keepDiskVersion() {
    void dispatch({ type: 'keep' });
    // The user chose the file: Source text typed while the conflict showed goes with the edit.
    setDraft(null);
  }

  /** Save the edit that could not be saved, replacing the newer file. */
  function saveProposalOverDisk() {
    const proposal = held();
    if (proposal === null) return;
    setLocal(proposal);
    void showSource(proposal);
    state.setEdited(true);
    void dispatch({ type: 'mine' });
  }

  /** Try the last failed save again. */
  const retrySave = () => void save();

  let typing = 0;

  /** What text typed in the Source panel now is typed against: the open file and its version. */
  const sourceBase = () => ({ file: state.info(), version: outside });

  /**
   * Show and save text typed in the Source panel. A valid text is drawn, recorded and saved as is;
   * an invalid one keeps the last valid drawing and reports its line. Texts typed in one `burst`
   * (one focus of the panel) undo as one step. `from` is `sourceBase()` as it was at the first
   * key: the panel sends its keys after a pause, in which another file can open or this one can
   * change on disk. Text typed in one file is never saved to another.
   */
  function typeSource(next: string, burst: number, from = sourceBase()) {
    const typed = typeDraft(next, burst, from);
    inFlight = typed.then(
      () => {},
      () => {},
    );
    return typed;
  }
  /** The Source text last sent, until it is saved, held or refused. */
  let inFlight: Promise<void> = Promise.resolve();

  async function typeDraft(next: string, burst: number, from: ReturnType<typeof sourceBase>) {
    const file = from.file;
    if (file !== state.info())
      return toast('Another file is open now, so your edit was not saved.');
    const ticket = ++typing;
    if (sourceDraft() === null) draftBase = from.version;
    setDraft(next);
    if (conflictHeld()) return;
    if (next === localSource) {
      // Typed back to the committed source: drop the error the draft reported, and draw that
      // source again if a draft's drawing is on screen or on its way.
      if (!state.sourceError()) {
        setDraft(null);
        if (state.compiling() || shownSource !== localSource || undrawable)
          void showSource(localSource);
        return;
      }
      if ((await showSource(next)) && ticket === typing) {
        setDraft(null);
      }
      return;
    }
    const scene = await showSource(next);
    if (ticket !== typing) return;
    // Another drawing (a change on disk) superseded this one before it showed: the text is still a
    // valid draft, so draw it again and save or hold it as if it had just been typed.
    if (!scene && !state.sourceError() && sourceDraft() === next)
      return typeDraft(next, burst, from);
    if (!scene) return;
    if (draftBase !== outside && state.info()?.file) {
      // The file changed on disk since this draft started, so the draft never saw that version.
      // Saved now, it would go out with the new revision and replace it with no 409. Hold it
      // instead and show the file; the user keeps the file or saves the draft over it.
      await settleSave();
      // An older edit of ours that is held or failed needs the user first: only one edit can be
      // held, so the draft stays a draft until that one is resolved.
      if (ticket !== typing || file !== state.info() || unresolved()) return;
      batch(() => {
        void dispatch({ type: 'hold', text: next });
        setDraft(null);
        void showSource(localSource);
      });
      return;
    }
    const top = state.undoStack().at(-1);
    batch(() => {
      if (top?.burst !== burst)
        state.setUndoStack(stack =>
          [...stack, { before: localSource, after: next, label: 'Edit source', burst }].slice(-80),
        );
      else if (top.before === next) state.setUndoStack(stack => stack.slice(0, -1));
      else state.setUndoStack(stack => [...stack.slice(0, -1), { ...top, after: next }]);
      state.setRedoStack([]);
      setLocal(next);
      setDraft(null);
    });
    savedMessage = null;
    savedAction = undefined;
    void save();
    // Edits that waited for this drawing apply to the text it was drawn from, now committed.
    flushQueued();
  }

  // --- Edits and history ---------------------------------------------------------------------------

  /** Undo an edit the file cannot take by showing the source again, with a reason. */
  function snapBack(message: string) {
    void showSource(localSource);
    toast(message);
    return false;
  }

  /** A drawing from a layout pass, timeline step or brush stroke, as positions in the source. */
  function arrangementEdit(scene: Scene, label: string) {
    const source = readSource(editSource()),
      after = normalize(JSON.parse(JSON.stringify(unwrap(s.doc))));
    const was = positionLines(source),
      placed = writeArrangement(source, scene, after),
      anchored = anchorSurroundings(source, scene, placed);
    tagDirection(source, scene, was);
    const notes = placed.length
      ? [`${placed.length} positions` + (anchored.length ? ` · anchored ${anchored.length}` : '')]
      : [];
    return {
      source,
      ids: new Map<string, string>(),
      notes: [label, ...notes],
      drops: [] as Drop[],
    };
  }

  const translated = (scene: Scene, before: string, after: string, label: string) =>
    translateEdit({
      source: readSource(editSource()),
      scene,
      before: renamePending(normalize(JSON.parse(before))),
      after: renamePending(normalize(JSON.parse(after))),
      label,
      selection: renamePending(s.selectedIds()),
    });

  /**
   * What `handleEdit` would do with a move, without saving it: the lines that take the boxes in
   * (`lines`) and the file with them, or why it would refuse. A move saved as a position has no
   * lines, because its boxes land where they are dropped.
   */
  function planMove(before: string, after: string): MovePlan {
    const scene = state.scene();
    if (!scene || fileBlocked()) return { lines: [] };
    try {
      const { source, lines, drops } = translated(scene, before, after, 'Move objects');
      if (!lines.length) return { lines };
      settleTimelines(source);
      const text = printSource(source);
      return { lines, file: toFile(text), drops, source: text };
    } catch (error) {
      if (error instanceof KeptPlace) return { lines: [s.selectedIds()], file: localSource };
      if (error instanceof UnsupportedEdit) return { lines: [], refused: error.message };
      throw error;
    }
  }

  /**
   * Where the drawing of a planned file puts each object, in the coordinates of the drawing on
   * screen, with the position correction that `checkDrops` makes after the save.
   */
  async function placesIn(file: string, plan: MovePlan): Promise<Map<string, Rect>> {
    const was = deckPage(),
      by = { x: 0, y: 0 };
    let scene: Scene;
    if (was) {
      const { deck } = await compileCached(file),
        now = pageOf(deck!, pageKey(was));
      scene = sceneOf(deck!, now);
      // As `showSource` does with the camera: the page keeps its place on screen.
      by.x = now.origin.x - was.origin.x;
      by.y = now.origin.y - was.origin.y;
    } else scene = await placeFile(file);
    const off = misplaced(scene, plan.drops ?? []);
    if (off.length) return placesIn(toFile(exactSource(off, plan.source)), { lines: [] });
    return new Map(
      scene.objects.map(o => [o.id, { x: o.x - by.x, y: o.y - by.y, w: o.w, h: o.h }]),
    );
  }

  function handleEdit(
    before: string,
    label: string,
    kind: EditKind = 'edit',
    after = JSON.stringify(unwrap(s.doc)),
  ): boolean {
    if (state.sourceError()) {
      // The source cannot draw, so a redraw would not undo the edit: put the drawing back.
      s.restoreDocument(normalize(JSON.parse(before)));
      toast('Fix the error in the file before editing here.');
      return false;
    }
    if (fileUndrawn()) {
      // The drawing on screen is the last file's while this one draws: an edit of it names that
      // file's objects, and the same id in this file is another object.
      s.restoreDocument(normalize(JSON.parse(before)));
      toast('Another file is opening, so your edit was not saved.');
      return false;
    }
    if (conflictHeld()) return snapBack('Keep the file or save your edit before editing again.');
    if (pageLocked()) return snapBack('A print page edits in the source for now.');
    if (state.compiling()) {
      // A label typed right after adding a shape lands here; keep it rather than refuse it.
      if (kind === 'edit') {
        queued = { before: queued?.before ?? before, after, label };
        // The compile plans this edit's timelines only once it runs: until then, a row or link
        // the edit removed must not stay drawn.
        if (s.doc.layout.timelines?.length) s.setDoc(produce(pruneTimelines));
        return true;
      }
      return snapBack('Still laying out the file. Try again in a moment.');
    }
    const scene = state.scene();
    if (!scene) return snapBack('The file has no valid drawing yet.');
    let result;
    try {
      result =
        kind === 'arrangement'
          ? arrangementEdit(scene, label)
          : translated(scene, before, after, label);
    } catch (error) {
      if (error instanceof UnsupportedEdit) return snapBack(error.message);
      throw error;
    }
    // Whatever wrote it, the source keeps the timeline rule before it is checked and saved.
    settleTimelines(result.source);
    const text = printSource(result.source);
    let next, checked;
    try {
      next = toFile(text);
      // Nothing the file stores changed (for example a move of an object that was not selected).
      if (next === localSource) return snapBack('That change is not saved to diagram files.');
      checked = checkEdit(next, text)!;
    } catch (error) {
      if (error instanceof UnsupportedEdit) return snapBack(error.message);
      if (error instanceof DslError) return snapBack(`That edit cannot be saved. ${error.message}`);
      throw error;
    }
    const mapId = (id: string) => result.ids.get(id) ?? id,
      { drops } = result;
    // A written edge can stand in for the line a table row's `->` draws. Without it the row's line
    // comes back, so the edit cannot remove it.
    // In a change diagram the line can also move between panels, which its status says.
    const shown = new Map(s.doc.graph.edges.map(e => [mapId(e.id), e.status]));
    const back = checked.edges.find(
      e => e.inferred && (!shown.has(e.id) || (shown.get(e.id) ?? undefined) !== e.status),
    );
    if (back)
      return snapBack(
        `Without that line, the row ${back.source} draws its own line to ${back.target}. Remove \`-> ${back.target}\` from its table's body in the source.`,
      );
    // Which lines are a mind map's branches or an org chart's reporting lines depends on the whole
    // file, so take each line's head from the checked source.
    const ends = new Map(checked.edges.map(e => [e.id, edgeEnds(e)]));
    // A timeline's rows, titles and links are marks the compiler made. The checked source has
    // the edited ones, so the drawing shows them now and not the old ones until the compile.
    const planned =
      checked.timelines?.length || s.doc.layout.timelines?.length
        ? projectScene(checked, viewState())
        : null;
    const editorIds = new Map([...result.ids].map(([id, sourceId]) => [sourceId, id])),
      was = planned && (parseOwn(before) as Diagram);
    s.setDoc(
      produce(d => {
        // A row's own line that a written edge replaced is gone from the checked source.
        const gone = d.graph.edges.filter(e => e.inferred && !ends.has(mapId(e.id)));
        for (const e of gone) {
          d.graph.edges.splice(d.graph.edges.indexOf(e), 1);
          delete d.layout.edges[e.id];
        }
        for (const e of d.graph.edges) {
          const end = ends.get(mapId(e.id));
          if (!end) continue;
          delete e.head;
          delete e.branch;
          Object.assign(e, end);
        }
        if (planned) {
          adoptTimelines(d, planned, was!, id => editorIds.get(id) ?? id);
          timelineFile = next;
        }
      }),
    );
    batch(() => {
      state.setUndoStack(stack =>
        [...stack, { before: localSource, after: next, label }].slice(-80),
      );
      state.setRedoStack([]);
    });
    carryPending(next);
    setLocal(next);
    for (const [id, sourceId] of result.ids) pendingIds.set(id, sourceId);
    savedMessage = `${keptLabel()} · ${result.notes.length ? result.notes.join(' · ') : label}`;
    // An automatic position correction is part of the duplicate, even if it takes a second save.
    const duplicate = label === 'Duplicate selection' ? savedMessage : undefined;
    void showSource(next, () => s.selectedIds().map(mapId), mapId).then(
      drawn => drawn && checkDrops(drawn, next, drops, duplicate),
    );
    const shownPage = () => {
        const on = deckPage();
        return on ? pageKey(on) : null;
      },
      page = shownPage(),
      file = state.info();
    savedAction = drops.length
      ? {
          label: 'Keep exact position',
          // The drop belongs to the file and slide it was made on.
          run: () =>
            state.info() !== file
              ? toast('Another file is open now, so that position was not kept.')
              : shownPage() === page
                ? void keepExact(drops)
                : toast('That box is on another slide now. Go back to it to keep its position.'),
        }
      : undefined;
    void save();
    return true;
  }

  /** The source with each dropped object at the exact point it was let go. */
  function exactSource(drops: Drop[], text = editSource()) {
    const source = readSource(text);
    keepDropped(source, drops);
    return printSource(source);
  }

  /** Save a `stay` where each dropped object was let go, in place of its `near`. */
  function keepExact(drops: Drop[]) {
    const ids = drops.map(d => d.id).join(', ');
    return commitSource(exactSource(drops), 'Keep exact position', `kept ${ids} where dropped`);
  }

  /** The dropped objects that a drawing does not put where they were dropped. */
  const misplaced = (scene: Scene, drops: Drop[]) =>
    drops.filter(d => {
      const o = scene.byId.get(d.id);
      return !o || Math.abs(o.x - d.x) > 1 || Math.abs(o.y - d.y) > 1;
    });

  /**
   * A `near` that does not draw an object where it was dropped is not what the drop asked for:
   * save its exact position instead, as part of the same edit. The note does not say where: a box
   * dropped on another one still gives way to it.
   */
  function checkDrops(scene: Scene, source: string, drops: Drop[], duplicate?: string) {
    if (localSource !== source) return;
    const off = misplaced(scene, drops);
    if (!off.length) return;
    const next = toFile(exactSource(off));
    state.setUndoStack(stack => [...stack.slice(0, -1), { ...stack.at(-1)!, after: next }]);
    carryPending(next);
    setLocal(next);
    const names = off.map(d => scene.byId.get(d.id)?.label || d.id).join(', ');
    savedMessage = duplicate ?? `${keptLabel()} · Placed ${names}`;
    savedAction = undefined;
    void showSource(next);
    void save();
  }

  /**
   * Record and save a change made directly to the source, such as a reflow or a layout recipe.
   * `message` describes it after "Saved ·" (or "Example only ·"). Resolves once the new revision
   * is on screen; false when the source was refused.
   */
  async function commitSource(source: string, label: string, message: string, select?: string[]) {
    let next;
    try {
      next = toFile(source);
    } catch (error) {
      if (!(error instanceof UnsupportedEdit)) throw error;
      toast(error.message);
      return false;
    }
    return commitFile(next, label, message, source, select);
  }

  /** Save a new version of the whole file as one undoable edit, checked first. */
  async function commitFile(
    next: string,
    label: string,
    message: string,
    source = next,
    select?: string[],
  ) {
    try {
      if (next === localSource) {
        toast('Nothing to change.');
        return false;
      }
      checkEdit(next, source);
    } catch (error) {
      if (error instanceof DslError) toast(`That change cannot be saved. ${error.message}`);
      else throw error;
      return false;
    }
    batch(() => {
      state.setUndoStack(stack =>
        [...stack, { before: localSource, after: next, label }].slice(-80),
      );
      state.setRedoStack([]);
    });
    // The new row only exists after layout. Delete must not act on the old selection meanwhile.
    if (select) s.clearSelection();
    carryPending(next);
    setLocal(next);
    savedMessage = `${keptLabel()} · ${message}`;
    savedAction = undefined;
    void save();
    await showSource(next, select);
    return true;
  }

  // --- Layout tools ------------------------------------------------------------------------------

  /** Reporting needs the current native source and its matching drawing, not a disk revision.
   * A JSON-only browser diagram has no .draft source to anonymize. */
  function reportBlocked(): string | null {
    if (!fileMode() || !liveSource().trim())
      return 'Open a .draft diagram, or paste your source in the Playground to report it.';
    if (state.sourceError() || fileDiagnostics().some(d => d.level === 'error'))
      return 'Fix the source error before reporting the diagram.';
    if (state.compiling() || sourceDraft() !== null)
      return 'Wait for the current source to draw before reporting.';
    if (undrawable || !state.scene() || shownSource !== localSource || shownFile() !== state.info())
      return 'The current source has no valid drawing yet.';
    return null;
  }

  /** Why the file cannot take a layout change right now, or null when it can. */
  function fileBlocked(): string | null {
    if (state.sourceError()) return 'Fix the error in the file first.';
    if (fileUndrawn()) return 'Another file is opening. Try again in a moment.';
    if (conflictHeld()) return 'Keep the file or save your edit first.';
    if (state.compiling()) return 'Still laying out the file. Try again in a moment.';
    if (!state.scene()) return 'The file has no valid drawing yet.';
    if (pageLocked()) return 'A print page edits in the source for now.';
    return null;
  }

  /**
   * The current source with `scope` arranged by the engine in `settings`. Throws
   * `UnstorableLayout` for an engine a file cannot name.
   */
  function sourceWithRecipe(
    scope: string,
    settings: LayoutSettings,
    direction?: 'right' | 'down',
    base?: { source: string; scene: Scene },
  ) {
    const source = readSource(base?.source ?? editSource()),
      removed = setLayoutRecipe(source, base?.scene ?? state.scene()!, scope, settings, direction);
    return { source: printSource(source), removed };
  }

  /**
   * The current source with a change to what a scope's `layout` line says. `keepPlaced` keeps the
   * boxes placed by hand, as Lay out again does.
   */
  function sourceWithShape(scope: string, change: ShapeChange, keepPlaced = false) {
    const source = readSource(editSource()),
      removed = setLayoutShape(source, state.scene()!, scope, change, keepPlaced);
    return { source: printSource(source), removed };
  }

  /** `base` (the current source by default) without the placement lines of these boxes. */
  function sourceWithRelease(ids: Set<string>, base = editSource()) {
    const source = readSource(base),
      removed = releasePlacements(source, ids);
    return { source: printSource(source), removed };
  }

  /** `base` with everything set by hand in `scope` taken back, and what that was. */
  function sourceWithReset(scope: string, base = editSource()) {
    const source = readSource(base),
      removed = releaseAll(source, state.scene()!, scope);
    return { source: printSource(source), removed };
  }

  /**
   * Compile a variant of the file for its positions only: in the worker, and without routes. A
   * deck is laid out whole, and its scene is the shown slide's.
   */
  const placeFile = (file: string): Promise<Scene> =>
    isDeckSource(file)
      ? compileCached(file).then(pageScene)
      : runShared({ kind: 'compile', source: file, files: codeFiles }).catch(() =>
          compile(file, codeFiles),
        );
  /** `placeFile` for a variant of `editSource()`. */
  const placeScene = (source: string): Promise<Scene> =>
    Promise.resolve(source).then(source => placeFile(toFile(source)));

  /** The `layout` or `routing` line that `source` adds to the file, as saving it would write. */
  function changedLines(source: string, base = editSource()) {
    const now = new Set(base.split('\n'));
    return source
      .split('\n')
      .filter(l => /^(layout|routing)\b/.test(l) && !now.has(l))
      .map(asWritten);
  }

  const changedLine = (source: string, base?: string) => changedLines(source, base)[0] ?? null;

  /** The current source with these router settings. */
  function sourceWithRouting(routing: RoutingSettings, base = editSource()) {
    const source = readSource(base);
    setRouting(source, routing);
    return printSource(source);
  }

  /** Compile a source variant into an editor document, keeping the current view state. */
  async function projectSource(source: string): Promise<Diagram> {
    return projectScene(pageScene(await compileCached(toFile(source))), viewState());
  }

  /**
   * Let the automatic recipe arrange a group's contents again. Its soft refinements are removed,
   * pins stay, and the objects around it are anchored.
   */
  function reflowSelectedGroup(id: string) {
    const scene = state.scene();
    if (!scene || state.sourceError() || conflictHeld())
      return toast('The file cannot be changed right now.');
    const source = readSource(editSource()),
      count = reflowGroup(source, scene, id);
    void commitSource(printSource(source), 'Reflow group', `reflowed ${count} objects in ${id}`);
  }

  /** Remove the refinements the layout notes call stale, as `format --drop-stale` does. */
  function removeStaleLines() {
    const scene = state.scene();
    if (!scene || state.sourceError() || conflictHeld() || shownSource !== localSource)
      return toast('The file cannot be changed right now.');
    // The scene's lines are the file's. On a deck, only the slide's own lines go: a model line
    // stale on this slide's view can still place a box on another.
    const lines = staleLines(scene),
      source = readSource(editSource()),
      at = slideText()?.lines,
      stale = new Set(statements(source).filter((st, k) => lines.has(at ? at[k] : st.line)));
    removeWhere(source, st => stale.has(st));
    void commitSource(
      printSource(source),
      'Remove stale lines',
      `removed ${stale.size} stale line${stale.size === 1 ? '' : 's'}`,
    );
  }

  function historyStep(direction: 'undo' | 'redo') {
    if (conflictHeld() || state.sourceError()) return;
    const from = direction === 'undo' ? state.undoStack : state.redoStack;
    const entry = from().at(-1);
    if (!entry) return;
    batch(() => {
      if (direction === 'undo') {
        state.setUndoStack(s => s.slice(0, -1));
        state.setRedoStack(s => [...s, entry]);
      } else {
        state.setRedoStack(s => s.slice(0, -1));
        state.setUndoStack(s => [...s, entry]);
      }
    });
    setLocal(direction === 'undo' ? entry.before : entry.after);
    void showSource(localSource);
    s.clearSelection();
    toast((direction === 'undo' ? 'Undid ' : 'Redid ') + entry.label.toLowerCase());
    void save();
  }

  // --- Session ---------------------------------------------------------------------------------

  /**
   * Ask the local server for the session of `file` (a path relative to the served folder).
   * Resolves false when the server has no such file, and null when a later open or `cancelOpen`
   * superseded this one, whatever the server answered.
   */
  async function openFileSession(file: string): Promise<boolean | null> {
    // Saves keep going to the open file until this one's session is begun.
    const query = `?file=${encodeURIComponent(file)}`,
      ticket = ++opening;
    let info: FileSessionInfo;
    try {
      const res = await fetch(`./api/session${query}`, {
        headers: { accept: 'application/json' },
      });
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json'))
        return ticket === opening ? false : null;
      info = { ...(await res.json()), file };
    } catch {
      return ticket === opening ? false : null;
    }
    await useServedIconSets();
    // Edits made in the open file while this one was asked for are saved to it first.
    await settleEdits();
    // A save that failed or met a newer file keeps this file open, with its Retry or choice.
    if (ticket === opening && leaveBlocked()) return null;
    // A later open won the race: this file is not the one to show.
    if (ticket !== opening) return null;
    document.title = `${file} · draftably`;
    await begin(info, query);
    // A newer navigation can land while the file draws. If it kept this file open (a second
    // click on it), this file still follows the disk; the newer one owns the view and the URL.
    if (state.info() === info) listen();
    return ticket === opening ? true : null;
  }

  /**
   * Start compiling a served file before it is opened, such as while a link to it is hovered.
   * Opening it then finds the compiled scene ready, unless the file changed meanwhile.
   */
  async function prefetchFile(file: string) {
    try {
      const res = await fetch(`./api/session?file=${encodeURIComponent(file)}`);
      if (res.ok) void compileCached((await res.json()).source).catch(() => {});
    } catch {
      // Opening the file reports the problem.
    }
  }

  /** Counts file opens, so only the newest one begins its session. */
  let opening = 0;
  /** A newer navigation took over: an open still on its way must not begin its session. */
  const cancelOpen = () => void ++opening;

  /** Wait for a save in flight, so leaving the file never drops an edit. */
  async function settleSave() {
    while (state.sync().save === 'saving') await new Promise(resolve => setTimeout(resolve, 20));
  }

  /** Wait for Source text on its way and the saves it starts: before leaving the file. */
  async function settleEdits() {
    await inFlight;
    await settleSave();
  }

  /**
   * Drop what belongs to the file being left, so none of it reaches the next one. Every way out
   * of a file runs this: opening another (`begin`) and closing for the start page.
   */
  function forgetLastFile() {
    // An edit queued in the last file is not the next file's. Commands stay: each one checks
    // which file it was opened in, and says why it was not saved.
    queued = null;
    // So do a disk change buffered during its save, a held edit, a failed save, a dropped stream
    // and a Source draft.
    void dispatch({ type: 'leave' });
    state.setOffline(false);
    setDraft(null);
  }

  /**
   * Leave the open file for the start page: stop following it on disk. A held or failed edit is
   * dropped with the file, so a caller that can still show the file asks `leaveBlocked` first.
   */
  function closeFileSession() {
    hostSave = null;
    stopListening();
    forgetLastFile();
    s.setCommitHandler(null);
    s.setHistoryHandler(null);
    state.setInfo(null);
    setShownFile(null);
    setDeckView(null);
  }

  /**
   * Open an example as a scratch copy. Nothing is read from or written to disk. Edits are kept in
   * browser storage under `key`, so a reload or a closed tab brings them back as unsaved edits.
   */
  async function openExampleSession(
    id: string,
    title: string,
    source: string,
    key = `example:${id}`,
  ) {
    document.title = `${isExample(id) ? `Example: ${title}` : title} · draftably`;
    scratchKey = key;
    const kept = readScratch()[key]?.source;
    const restored = kept != null && kept !== source;
    await begin({
      name: title,
      path: '',
      source: restored ? kept : source,
      revision: 'example',
      example: id,
    });
    exampleOriginal = source;
    if (!restored) return;
    state.setUndoStack([{ before: source, after: kept, label: 'Restore unsaved edits' }]);
    state.setRestored(true);
    state.setEdited(true);
  }

  /** Set while a host owns the source (`openSource`): it receives each kept edit. */
  let hostSave: ((source: string) => void) | null = null;

  /**
   * Edit `source` for a host such as an embedded editor. Nothing is read from or written to disk;
   * `onChange` receives the new text after every kept edit, undo and redo.
   */
  function openSource(source: string, onChange: (source: string) => void = () => {}) {
    hostSave = onChange;
    return begin({ name: '', path: '', source, revision: 'host' });
  }

  /** Show text the host changed. Local undo history cannot step past it. */
  function receiveSource(source: string) {
    if (source === localSource) return Promise.resolve();
    return dispatch({
      type: 'open',
      disk: { source, revision: `host:${source.length}:${Date.now()}`, seq: 0 },
    });
  }

  /** The source of the example as it was opened, for Reset. */
  let exampleOriginal = '';
  let scratchKey = '';

  /** Store the example's edits, or forget them once nothing is unsaved. Keeps the 10 newest. */
  function keepScratch() {
    if (!scratchKey) return;
    const all = readScratch();
    if (state.undoStack().length && localSource !== exampleOriginal)
      all[scratchKey] = { source: localSource, at: Date.now() };
    else delete all[scratchKey];
    const newest = Object.entries(all)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 10);
    try {
      localStorage.setItem(SCRATCH_STORE, JSON.stringify(Object.fromEntries(newest)));
    } catch {
      // Storage is full or blocked; the unload prompt still guards the edits.
    }
  }

  /** Throw away the example's edits and show it as it was opened. */
  function resetExample() {
    if (!exampleMode()) return;
    setLocal(exampleOriginal);
    resetHistory();
    keepScratch();
    state.setRestored(false);
    void showSource(localSource);
    s.clearSelection();
  }

  /** The example's edits now live in a file; leaving the page no longer loses them. */
  function markExampleSaved() {
    resetHistory();
    keepScratch();
  }

  /** Begin the session of `info`; `query` selects a served file's session on the server. */
  function begin(info: FileSessionInfo, query = ''): Promise<void> {
    if (info.revision !== 'host') hostSave = null;
    // The save URL changes with the session, in the same step: never before it.
    fileQuery = query;
    stopListening();
    forgetLastFile();
    if (!info.example) scratchKey = '';
    state.setRestored(false);
    state.setEdited(false);
    exampleOriginal = info.example ? info.source : '';
    s.disableBrowserStorage();
    s.setCommitHandler(handleEdit);
    s.setHistoryHandler({
      undo: () => historyStep('undo'),
      redo: () => historyStep('redo'),
      canUndo: () => state.undoStack().length > 0,
      canRedo: () => state.redoStack().length > 0,
    });
    // A page named in the URL belongs to the file the page opened with, not the next one.
    if (state.info()) setSlide({ name: null, step: 0 });
    state.setInfo(info);
    filesAt = { seq: 0 };
    takeFiles(info);
    return dispatch({
      type: 'open',
      disk: { source: info.source, revision: info.revision, seq: info.seq ?? 0, boot: info.boot },
    });
  }

  /** The server reports the file: an event or a read. The sync machine drops an older report. */
  function onReport(report: FileSessionInfo & { seq: number }) {
    const { source, revision, seq, boot } = report;
    // New `src=` files for the version on screen draw now; a newer version draws with them.
    if (takeFiles(report) && revision === diskRevision()) void showSource(localSource);
    void dispatch({ type: 'report', disk: { source, revision, seq, boot } });
  }

  let fileEvents: EventSource | null = null;
  /**
   * Counts the stream's opens and drops. A catch-up read belongs to the open that sent it: once
   * the stream drops or opens again, that read's answer says nothing about the stream now.
   */
  let streamTurn = 0;

  function stopListening() {
    fileEvents?.close();
    fileEvents = null;
  }

  function resumeListening(event: PageTransitionEvent) {
    if (event.persisted && state.info()?.file) listen();
  }

  function listen() {
    stopListening();
    const query = fileQuery;
    const events = new EventSource(`./api/events${withClient(query)}`);
    fileEvents = events;
    // Cached pages otherwise keep their HTTP/1 streams and exhaust the browser's connection pool.
    window.addEventListener('pagehide', stopListening);
    window.addEventListener('pageshow', resumeListening);
    events.addEventListener('source', event => {
      if (fileEvents !== events) return;
      onReport(JSON.parse((event as MessageEvent).data));
    });
    // A file a `src=` code node names changed on disk: draw the current source with it.
    events.addEventListener('files', event => {
      if (fileEvents !== events) return;
      if (takeFiles(JSON.parse((event as MessageEvent).data)) && !state.sourceError())
        void showSource(localSource);
    });
    events.addEventListener('error', () => {
      if (fileEvents !== events) return;
      streamTurn++;
      state.setOffline(true);
    });
    events.addEventListener('open', async () => {
      if (fileEvents !== events) return;
      // Catch up on anything missed while disconnected. Only this open's own read may say the
      // stream is up, and only while it is still the newest open with no drop after it.
      const turn = ++streamTurn,
        current = () => fileEvents === events && turn === streamTurn;
      try {
        const info = await (await fetch(`./api/session${query}`)).json();
        if (!current()) return;
        state.setOffline(false);
        // A change the stream sent, or a save that landed, after this read is newer than it: its
        // `seq` says so, and the sync machine drops the read.
        onReport(info);
      } catch {
        if (current()) state.setOffline(true);
      }
    });
  }

  /** Short text for the toolbar's save indicator. */
  function fileStatusText(): string {
    const info = state.info();
    if (info?.example) {
      const edits = state.undoStack().length;
      return edits
        ? `${scratchName()} · ${edits} unsaved edit${edits === 1 ? '' : 's'}`
        : `${scratchName()} · not on disk`;
    }
    const name = info?.file ?? info?.name ?? '';
    switch (fileStatus()) {
      case 'saving':
        return `${name} · Saving…`;
      case 'invalid':
        return `${name} · Source error`;
      case 'conflict':
        return `${name} · Changed on disk`;
      case 'failed':
        return `${name} · Not saved`;
      case 'offline':
        return `${name} · Disconnected`;
      default:
        return `${name} · Saved`;
    }
  }
  return {
    /** The `src=` files the server read, which exports inline. */
    codeFiles: () => codeFiles,
    openSource,
    receiveSource,
    liveSource,
    sourceDraft,
    fileSession,
    shownFile,
    fileUndrawn,
    fileMode,
    /**
     * A file or example is open and its source is what it opened with, or what the file holds
     * now (no edit is unsaved or invalid). An example's edits are never saved: they stay edits.
     */
    asOpened: () =>
      !!state.info() && (!state.edited() || (!exampleMode() && fileStatus() === 'saved')),
    exampleMode,
    scratchName,
    exampleEdited,
    leaveAgreed,
    agreeToLeave,
    fileStatus,
    fileOffline,
    pendingEdit,
    leaveBlocked,
    sourceError,
    fileScene,
    fileDiagnostics,
    conflictProposal,
    movedByChange,
    fileCompiling,
    exampleRestored,
    currentSource,
    editSource,
    timelineSource,
    asWritten,
    toFile,
    placeFile,
    planMove,
    placesIn,
    setRouteSink,
    showSource,
    keepDiskVersion,
    saveProposalOverDisk,
    retrySave,
    typeSource,
    sourceBase,
    commitSource,
    fileBlocked,
    reportBlocked,
    sourceWithRecipe,
    sourceWithShape,
    sourceWithRelease,
    sourceWithReset,
    placeScene,
    changedLines,
    changedLine,
    sourceWithRouting,
    projectSource,
    reflowSelectedGroup,
    removeStaleLines,
    openFileSession,
    cancelOpen,
    prefetchFile,
    settleSave,
    settleEdits,
    closeFileSession,
    openExampleSession,
    resetExample,
    markExampleSaved,
    fileStatusText,
    whenDrawn,
    deckView,
    deckPage,
    slideStep,
    diagramHidden,
    /** A deck's pictures as the drawing on screen used them, for a report's layout check. */
    imageFiles: () => drawnImages,
    editFile,
    pageLocked,
    showSlide,
    slideFrom,
  };
}

export type FileSessionPart = ReturnType<typeof createFileSession>;

/** The page and step in the URL (`?slide=why@2`), when the session follows the URL. */
function readSlideParam(urlState: boolean | undefined): { name: string | null; step: number } {
  const raw = urlState
    ? (new URLSearchParams(location.search).get('slide') ??
      (location.hash.startsWith('#s=')
        ? new URLSearchParams(location.hash.slice(1)).get('slide')
        : null))
    : null;
  if (!raw) return { name: null, step: 0 };
  const [name, at] = raw.split('@');
  return { name, step: Math.max(0, Number(at) || 0) };
}

function writeSlideParam(urlState: boolean | undefined, name: string, step: number) {
  if (!urlState) return;
  const url = new URL(location.href);
  url.searchParams.set('slide', step ? `${name}@${step}` : name);
  history.replaceState(history.state, '', url);
}
