/** Automatic layout: bounded passes, previewed rebuilds, and the layout lab's options. */
import { batch, createEffect, createMemo, createSignal, on, untrack } from 'solid-js';
import { LANES_HOLD } from '../../dsl/layout-edits';
import {
  LayoutLab,
  type LayoutOptions,
  type LayoutReport,
  type LayoutScope,
} from '../../engines/layout-engine';
import { normalize } from '../../model/document';
import { clamp, clone, parseOwn } from '../../model/geometry';
import { findGroup, holdTimelines, selectionRoots } from '../../model/graph';
import {
  handPlacements,
  describeArrangement,
  layoutShape,
  type LayoutShape,
  type ShapeChange,
} from '../../dsl/layout-edits';
import { compileWithout } from '../../dsl/conflicts';
import { UnsupportedEdit } from '../../dsl/translate';
import { DslError } from '../../dsl/syntax';
import type { Scene } from '../../dsl/compile';
import type {
  Diagram,
  LayoutAlgorithmId,
  NodeGeometry,
  Rect,
  RoutingSettings,
} from '../../model/types';
import { CancelledError, startEngineTask, type RunningTask } from '../../lib/engine-tasks';
import { sourceScope, UnstorableLayout } from './file-session';
import { toast } from '../toast';
import type { DocumentPart } from './document';
import type { FileSessionPart } from './file-session';
import type { EditorPart } from './editor';
import type { ScenePart } from './scene';

export type LabScope = 'auto' | LayoutScope;

/**
 * The boxes a Lay out again kept where they were placed by hand, shown on the canvas until the
 * next edit. `ghosts` holds where the layout alone would put each one, as they are computed.
 */
export interface KeptPlacements {
  /** The source the run drew; each ghost is it compiled without that box's placement lines. */
  source: string;
  scope: string;
  ids: string[];
  ghosts: Record<string, Rect>;
  /** Releases made from the canvas bar since the run, which its Undo takes back one at a time. */
  released: number;
  /** The revision drawn when they were shown; another edit ends them. */
  revision: number;
}

/** Ghosts computed per kept box, at most. Each one is a compile in the worker. */
const GHOST_LIMIT = 12;

export interface LayoutPreview {
  before: string;
  /** In a file: the text the preview was made from. Another text ends it, so Keep never saves
   * over a change made since (on disk, in another tab, by undo). */
  base?: string;
  mode: 'pass' | 'rebuild';
  /** Objects a bounded pass moved; a rebuild's preview is a new drawing, so it has no count. */
  moved?: number;
  /** In a diagram file: the source that Keep saves, the line it changes, what it says once saved. */
  file?: {
    source: string;
    label: string;
    message: string;
    line: string | null;
    removed: number;
    /** The direction and format asked for so far. A further choice builds on them. */
    shape?: ShapeChange;
    /** The connection preset asked for, which Keep saves with the shape. */
    routing?: RoutingSettings;
    /** Boxes released in this preview. A further direction or format keeps them released. */
    released?: string[];
    /** The scope whose whole hand arrangement is released here. */
    reset?: string;
  };
}

export interface RunLayoutOptions extends LayoutOptions {
  preview?: boolean;
  fit?: boolean;
}

export type LayoutOutcome =
  | { status: 'busy' | 'cancelled' }
  /** A diagram file's layout recipe was previewed or saved. */
  | { status: 'recipe' | 'recipe-preview'; source: string }
  | { status: 'error'; message: string }
  | ({ status: 'complete' | 'preview' } & LayoutReport);

const engineName = (id: string) => LayoutLab.algorithms.find(a => a.id === id)?.name ?? id;

/** Recipes whose content sets every position, so moving a shape has nothing to keep. */
const SHAPED_BY_CONTENT: Record<string, string> = {
  sequence: 'Sequence diagrams follow message order.',
  cells: 'Cells follow their columns and spans.',
  table: 'Tables follow their rows.',
  timeline: 'Timelines place each row by its dates.',
};

/** Recipes with a structure of their own, which an engine would replace and lose. */
const STRUCTURED: Record<string, string> = {
  ...SHAPED_BY_CONTENT,
  lanes: 'Lanes keep their rows. Another arrangement would remove them.',
};

export function createLayout(s: DocumentPart & FileSessionPart & EditorPart & ScenePart) {
  const state = (() => {
    const [busy, setBusy] = createSignal(false);
    const [report, setReport] = createSignal<LayoutReport | null>(null);
    const [preview, setPreview] = createSignal<LayoutPreview | null>(null);
    const [labScope, setLabScope] = createSignal<LabScope>('auto');
    /** In a diagram file: the engine to rebuild with, when it is not what the file says. */
    const [labEngine, setLabEngine] = createSignal<LayoutAlgorithmId | null>(null);
    const [checkpoint, setCheckpoint] = createSignal<Diagram | null>(null);
    return {
      busy,
      setBusy,
      report,
      setReport,
      preview,
      setPreview,
      labScope,
      setLabScope,
      labEngine,
      setLabEngine,
      checkpoint,
      setCheckpoint,
    };
  })();

  const {
    busy: layoutBusy,
    report: layoutReport,
    setReport: setLayoutReport,
    preview: layoutPreview,
    labScope,
    setLabScope,
    labEngine,
    setLabEngine,
    checkpoint: layoutCheckpoint,
  } = state;

  /** What a layout run applies to, based on the selection. */
  function currentScope(): { scope: LayoutScope; containerId?: string } {
    const roots = selectionRoots(s.doc, s.selection());
    if (roots.length === 1 && findGroup(s.doc, roots[0]))
      return { scope: 'container', containerId: roots[0] };
    if (roots.length) return { scope: 'selection' };
    return { scope: 'all' };
  }

  /** What Tidy positions changes now, as the menu and the toolbar say it. */
  function layoutTarget() {
    const scope = state.labScope() === 'auto' ? currentScope().scope : state.labScope();
    if (scope === 'all') return 'the whole diagram';
    if (scope === 'neighbourhood') return 'the selection and its neighbours';
    return scope === 'container' ? 'this group' : 'the selection';
  }

  /** Ids that layout must not move: brush holds. Set by the brush module. */
  let fixedIdsProvider: () => string[] = () => [];
  const setFixedIdsProvider = (provider: () => string[]) => (fixedIdsProvider = provider);
  const fixedIds = () => fixedIdsProvider();

  let running: RunningTask<{ document: Diagram; report: LayoutReport }> | null = null;
  let job = 0;
  /** The shape still compiling, so a second click stacks on it instead of replacing it. */
  let asked: ShapeChange = {};

  function cancelLayout() {
    job++;
    asked = {};
    running?.cancel();
    running = null;
    state.setBusy(false);
  }

  async function runLayout(options: RunLayoutOptions = {}): Promise<LayoutOutcome> {
    if (state.busy()) return { status: 'busy' };
    if (s.fileMode() && options.mode === 'rebuild') return runRecipe(options);
    if (s.doc.layout.sequence) {
      toast(LANES_HOLD);
      return { status: 'cancelled' };
    }
    s.prepareForEdit();
    const before = s.snapshot(),
      base = fileText(),
      startRevision = s.revision(),
      thisJob = ++job,
      whole = !s.diagramClipped();
    const { preview, fit, ...overrides } = options;
    const opts: LayoutOptions = {
      ...s.doc.settings,
      ...currentScope(),
      fixedIds: fixedIds(),
      ...overrides,
      selected: overrides.selected || [...s.selection()],
      viewport: { w: s.stageSize().width, h: s.stageSize().height },
    };
    state.setBusy(true);
    try {
      LayoutLab.settings(opts);
      console.info('[layout] start', {
        algorithm: opts.algorithm,
        mode: opts.mode || 'pass',
        scope: opts.scope,
      });
      running = startEngineTask({ kind: 'layout', doc: parseOwn(before), options: opts });
      const result = await running.promise;
      result.report.thread = running.thread();
      if (job !== thisJob || s.revision() !== startRevision || fileText() !== base)
        return { status: 'cancelled' };
      const old = clone(s.doc.layout.nodes);
      // An engine moves boxes freely; a timeline's members keep their dated places, as in a commit.
      const next = normalize(result.document);
      holdTimelines(parseOwn(before), next);
      // In a file, a container can open or close while the pass runs: that is a view, not an edit.
      next.collapsed = [...s.doc.collapsed];
      batch(() => {
        s.restoreDocument(next);
        state.setReport(result.report);
        s.resetRoutes();
      });
      if (preview) {
        state.setPreview({
          before,
          base,
          mode: result.report.mode === 'rebuild' ? 'rebuild' : 'pass',
          moved: result.report.moved,
        });
        s.setPersistenceBlocked(true);
      } else s.commit(before, 'Layout: ' + result.report.name, 'arrangement');
      await animateLayout(old, clone(s.doc.layout.nodes));
      // A preview, or a result that grew past a diagram shown whole, is fitted so all of it shows.
      if (fit || ((preview || whole) && s.diagramClipped())) s.fitView();
      const r = result.report;
      toast(
        `${r.mode === 'rebuild' ? 'Rebuild' : 'Pass'} · ${r.name} · ${r.moved} moved · max ${r.maxDisplacement}px` +
          (r.after.overlaps ? ` · ${r.after.overlaps} overlaps remain` : ''),
      );
      return { status: preview ? 'preview' : 'complete', ...r };
    } catch (error) {
      if (error instanceof CancelledError) return { status: 'cancelled' };
      const message = error instanceof Error ? error.message : String(error);
      console.error('[layout] failed', error);
      toast(message);
      return { status: 'error', message };
    } finally {
      if (thisJob === job) {
        running = null;
        state.setBusy(false);
      }
    }
  }

  /**
   * In a diagram file, a rebuild is a layout recipe: the scope's `layout` line names the engine.
   * The new source is compiled and shown exactly as the file will draw it.
   */
  async function runRecipe(options: RunLayoutOptions): Promise<LayoutOutcome> {
    const { preview, fit, ...overrides } = options;
    const fail = (message: string): LayoutOutcome => {
      toast(message);
      return { status: 'error', message };
    };
    const blocked = s.fileBlocked();
    if (blocked) return fail(blocked);
    const scope = sourceScope({ ...currentScope(), ...overrides });
    if (!scope)
      return fail(
        'A layout recipe arranges the whole diagram or one container. Select one container, or nothing.',
      );
    let next: ReturnType<typeof s.sourceWithRecipe>, settings;
    try {
      settings = LayoutLab.settings({ ...s.doc.settings, ...overrides, mode: 'rebuild' });
      next = s.sourceWithRecipe(scope, settings);
    } catch (error) {
      if (error instanceof UnstorableLayout || error instanceof Error) return fail(error.message);
      throw error;
    }
    const name = engineName(settings.algorithm),
      where = scope === 'root' ? 'the diagram' : scope;
    return showRecipe(
      {
        source: next.source,
        label: `Layout: ${name}`,
        message:
          `${where} uses ${name}` +
          (next.removed ? ` · removed ${next.removed} position refinements` : ''),
        line: s.changedLine(next.source),
        removed: next.removed,
      },
      { preview, fit },
    );
  }

  /** Show a new `layout` line on the canvas: as a preview, or saved. */
  async function showRecipe(
    file: NonNullable<LayoutPreview['file']>,
    { preview, fit }: { preview?: boolean; fit?: boolean },
  ): Promise<LayoutOutcome> {
    // One preview replaces another, so the drawing to go back to stays the first one.
    const held = preview ? state.preview() : null;
    if (!held) s.prepareForEdit();
    const before = held?.before ?? s.snapshot(),
      base = fileText(),
      startRevision = s.revision(),
      thisJob = ++job,
      whole = !s.diagramClipped();
    state.setBusy(true);
    try {
      let projected;
      try {
        projected = await s.projectSource(file.source);
      } catch (error) {
        // On a slide, a change to a line its `show` draws belongs to the model. A line the
        // language refuses (Columns=2 on cells with a marker) says why, and nothing changes.
        if (!(error instanceof UnsupportedEdit || error instanceof DslError)) throw error;
        const message = error.message.replace(/^Line \d+: /, '');
        toast(message);
        return { status: 'error', message };
      }
      // `file.source` was written from `base`: saved over a newer text, it would undo that change.
      if (job !== thisJob || s.revision() !== startRevision || fileText() !== base)
        return { status: 'cancelled' };
      const old = clone(s.doc.layout.nodes);
      if (preview) {
        batch(() => {
          s.restoreDocument(projected);
          s.resetRoutes();
          state.setPreview({ before, base, mode: 'rebuild', file });
        });
      } else if (!(await s.commitSource(file.source, file.label, file.message)))
        return { status: 'cancelled' };
      await animateLayout(old, clone(s.doc.layout.nodes));
      // A preview, or a result that grew past a diagram shown whole, is fitted so all of it shows.
      if (fit || ((preview || whole) && s.diagramClipped())) s.fitView();
      return { status: preview ? 'recipe-preview' : 'recipe', source: file.source };
    } finally {
      if (thisJob === job) {
        state.setBusy(false);
        asked = {};
      }
    }
  }

  /** Run with the lab's scope. `mode` is a bounded pass or a full rebuild. */
  function runLabLayout(
    mode: 'pass' | 'rebuild' = 'pass',
    preview = false,
    settings: LayoutOptions = {},
  ) {
    const scope = state.labScope(),
      engine = state.labEngine();
    if (s.fileMode() && mode === 'rebuild' && !engine) return layOutAgain();
    return runLayout({
      ...(scope === 'auto' ? currentScope() : { scope }),
      mode,
      preview,
      ...(engine ? { algorithm: engine } : {}),
      ...settings,
    });
  }

  /**
   * Preview a browser diagram with a new direction or format, on top of any already being previewed.
   * The settings change only with the preview, so Discard puts them back too.
   */
  async function previewSettings(patch: Partial<Pick<LayoutOptions, 'direction' | 'aspect'>>) {
    const next = {
      ...(state.preview()
        ? { direction: s.doc.settings.direction, aspect: s.doc.settings.aspect }
        : {}),
      ...patch,
    };
    cancelLayout();
    discardPreview();
    const outcome = await runLabLayout('rebuild', true, next);
    if (outcome.status === 'preview') updateLayoutSettings(next);
  }

  /** The source scope the Arrange panel acts on, or null for a loose selection. */
  function arrangeScope() {
    const scope = state.labScope();
    return sourceScope(scope === 'auto' ? currentScope() : { ...currentScope(), scope });
  }

  /** The recipes that hold here: the scope's own, and the root's, which holds a loose selection. */
  function arrangeRecipes() {
    if (!s.fileMode()) return [];
    const source = state.preview()?.file?.source ?? s.editSource(),
      scope = arrangeScope();
    return [...new Set([scope, 'root'])].flatMap(id =>
      id ? [layoutShape(source, id).recipe] : [],
    );
  }

  const ruleFrom = (rules: Record<string, string>) =>
    arrangeRecipes()
      .map(recipe => rules[recipe])
      .find(Boolean) ?? null;

  /** Why shapes here cannot be moved by a layout tool, or null when they can. */
  const movesBlocked = () => ruleFrom(SHAPED_BY_CONTENT);

  /** Why the arrangement here cannot be replaced, or null when it can. */
  const rebuildBlocked = () => ruleFrom(STRUCTURED);

  /** A sequence draws its messages straight across, so there are no routes to choose. */
  const routesBlocked = () =>
    arrangeRecipes().includes('sequence') ? SHAPED_BY_CONTENT.sequence : null;

  /**
   * Preview a change to the scope's `layout` line, on top of any direction or format already being
   * previewed, keeping the boxes released in it. A choice that returns to the file ends the preview,
   * unless boxes were released in it. With no change, this removes the scope's soft refinements, so
   * the recipe alone draws it; `keepPlaced` keeps its hand placements.
   */
  async function previewShape(change: ShapeChange, keepPlaced = false): Promise<LayoutOutcome> {
    const blocked = s.fileBlocked(),
      scope = arrangeScope();
    if (blocked || !scope) {
      const message = blocked ?? 'A layout line arranges the whole diagram or one group.';
      toast(message);
      return { status: 'error', message };
    }
    const file = layoutShape(s.editSource(), scope),
      held = state.preview()?.file,
      routing = held?.routing,
      released = held?.released,
      reset = held?.reset,
      shape: ShapeChange = { ...held?.shape, ...asked, ...change };
    // A row or column says its direction by name, so a direction chosen before the type would
    // turn the new type into the other one.
    if (change.recipe && !change.direction) delete shape.direction;
    for (const key of Object.keys(shape) as Array<keyof LayoutShape & keyof ShapeChange>)
      if (shape[key] === file[key]) delete shape[key];
    const fresh = !Object.keys(change).length;
    if (!Object.keys(shape).length && !fresh && !routing && !released && !reset)
      return endPreview();
    const next =
      Object.keys(shape).length || fresh ? s.sourceWithShape(scope, shape, keepPlaced) : null;
    if (fresh && !next?.removed) {
      if (!keepPlaced) toast('Nothing to reset: the recipe already draws this.');
      return { status: 'cancelled' };
    }
    let source = next?.source ?? s.editSource();
    if (routing) source = s.sourceWithRouting(routing, source);
    const release = released ? s.sourceWithRelease(new Set(released), source) : null;
    if (release) source = release.source;
    const swept = reset ? s.sourceWithReset(reset, source) : null;
    if (swept) source = swept.source;
    const line = s.changedLines(source).join(' · ') || null;
    asked = shape;
    return showRecipe(
      {
        source,
        label: 'Arrange',
        message: line ?? 'Removed hand placements',
        line,
        removed: (next?.removed ?? 0) + (release?.removed ?? 0),
        shape,
        routing,
        released,
        reset,
      },
      { preview: true },
    );
  }

  /** Preview router settings, stacked on any direction or format being previewed. */
  async function previewRouting(routing: RoutingSettings): Promise<LayoutOutcome> {
    const held = state.preview()?.file,
      source = s.sourceWithRouting(routing, held?.source);
    if (source === s.editSource()) return endPreview();
    const line = s.changedLines(source).join(' · ') || null;
    return showRecipe(
      {
        source,
        label: 'Change routing',
        message: line ?? 'Change routing',
        line,
        removed: held?.removed ?? 0,
        shape: held?.shape,
        routing,
        released: held?.released,
        reset: held?.reset,
      },
      { preview: true },
    );
  }

  /** The choices have returned to the file, so nothing is left to show or to finish computing. */
  function endPreview(): LayoutOutcome {
    cancelLayout();
    discardPreview();
    return { status: 'cancelled' };
  }

  /** Ease shapes from their old to new positions. Edits during the animation stop it. */
  function animateLayout(from: NodeGeometry, to: NodeGeometry): Promise<void> {
    // Hidden pages get no animation frames, so skip straight to the result.
    if (s.reducedMotion() || document.hidden) return Promise.resolve();
    const startRevision = s.revision();
    return new Promise(resolve => {
      const start = performance.now();
      const frame = (now: number) => {
        if (s.revision() !== startRevision) {
          s.setAnimationGeometry(null);
          resolve();
          return;
        }
        const t = clamp((now - start) / 180, 0, 1),
          k = 1 - (1 - t) ** 3,
          nodes: NodeGeometry = {};
        for (const [id, p] of Object.entries(to)) {
          const old = from[id] || p;
          nodes[id] = {
            ...p,
            x: old.x + (p.x - old.x) * k,
            y: old.y + (p.y - old.y) * k,
            w: old.w + (p.w - old.w) * k,
            h: old.h + (p.h - old.h) * k,
          };
        }
        s.setAnimationGeometry(t < 1 ? nodes : null);
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
  }

  function acceptPreview() {
    const p = state.preview();
    if (!p) return;
    if (p.base !== fileText()) return dropStalePreview();
    batch(() => {
      state.setPreview(null);
      s.setAnimationGeometry(null);
      s.setPersistenceBlocked(false);
    });
    if (p.file) void s.commitSource(p.file.source, p.file.label, p.file.message);
    else s.commit(p.before, 'Layout preview', 'arrangement');
  }

  function discardPreview() {
    const p = state.preview();
    if (!p) return;
    batch(() => {
      state.setPreview(null);
      s.setAnimationGeometry(null);
      s.setPersistenceBlocked(false);
      s.restoreDocument(normalize(JSON.parse(p.before)));
      s.resetRoutes();
    });
    s.persist();
  }

  /** While held, show the arrangement from before the previewed layout. */
  function holdPreviewBefore(held: boolean) {
    const p = state.preview();
    s.setAnimationGeometry(held && p ? (parseOwn(p.before) as Diagram).layout.nodes : null);
  }

  /** Layout settings are preferences, not edits: they save without an undo step. */
  function updateLayoutSettings(patch: Partial<Diagram['settings']>) {
    try {
      const next = LayoutLab.settings({ ...s.doc.settings, ...patch });
      s.mutate(d => Object.assign(d.settings, next));
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    }
  }

  function captureCheckpoint() {
    acceptPreview();
    state.setCheckpoint(parseOwn(s.snapshot()));
    toast('Checkpoint captured. Restore it before trying another approach.');
  }

  /** Registered by the document actions module to avoid a circular import at startup. */
  let openDocument: (doc: Diagram, label: string) => void = () => {};
  const setDocumentOpener = (open: (doc: Diagram, label: string) => void) => (openDocument = open);

  function restoreCheckpoint() {
    const saved = state.checkpoint();
    if (!saved) return;
    discardPreview();
    openDocument(clone(saved), 'Restore layout checkpoint');
  }

  // --- Hand placements --------------------------------------------------------------------------

  const [kept, setKept] = createSignal<KeptPlacements | null>(null);
  /** A kept box the pointer is on, in the Arrange panel's list or on its ghost. */
  const [pointedPlacement, setPointedPlacement] = createSignal<string | null>(null);
  /** Set while a release from the canvas bar redraws, so that edit does not end the bar. */
  let releasing = false;

  /**
   * The text a file preview is made from and checked against: the whole file, so a change to
   * another slide counts too and a change of slide does not. Undefined outside a file.
   */
  function fileText() {
    return s.fileMode() ? s.liveSource() : undefined;
  }

  /**
   * End a preview whose file text changed under it. The newer text is drawn, or on its way, so
   * the drawing from before the preview is not restored either.
   */
  function dropStalePreview() {
    cancelLayout();
    batch(() => {
      state.setPreview(null);
      s.setAnimationGeometry(null);
      s.setPersistenceBlocked(false);
    });
    toast('The file changed, so the layout preview was closed. Nothing was saved.');
  }

  createEffect(() => {
    const p = state.preview();
    if (p && p.base !== fileText()) untrack(dropStalePreview);
  });

  // Any other edit ends the kept boxes, and so does leaving a preview they were shown on: their
  // ghosts describe the drawing before it.
  createEffect(() => {
    // On a deck the bar holds the slide's own source, so it is compared with that.
    const k = kept(),
      drawn = state.preview()?.file?.source ?? (s.liveSource(), s.editSource()),
      revision = s.revision();
    if (k && !releasing && (revision !== k.revision || drawn !== k.source)) setKept(null);
  });

  // A preview, a running layout and the kept boxes belong to the slide they were made on.
  // Only a change of page counts: a build step or a new revision of the same page keeps them. The
  // new page's drawing replaces the preview, so nothing is restored.
  const pageName = createMemo(() => {
    const page = s.deckPage();
    return page && (page.panel ?? page.name);
  });
  createEffect(
    on(
      pageName,
      () => {
        cancelLayout();
        if (state.preview())
          batch(() => {
            state.setPreview(null);
            s.setAnimationGeometry(null);
            s.setPersistenceBlocked(false);
          });
        setKept(null);
      },
      { defer: true },
    ),
  );

  /** A box's name as the canvas shows it. */
  const placementTitle = (id: string) =>
    s.doc.graph.nodes.find(n => n.id === id)?.title ??
    s.doc.graph.groups.find(g => g.id === id)?.title ??
    id;

  /**
   * The boxes placed by hand in the Arrange panel's scope (the whole diagram for a loose one). A
   * box released in the open preview is no longer kept there, so it leaves the list.
   */
  function placedHere(): Array<{ id: string; title: string }> {
    const scene = s.fileMode() ? s.fileScene() : null;
    if (!scene) return [];
    const released = new Set(state.preview()?.file?.released);
    return [...handPlacements(scene, arrangeScope() ?? 'root').keys()]
      .filter(id => !released.has(id))
      .map(id => ({ id, title: placementTitle(id) }));
  }

  /** The scene `source` draws: the open file's, or a fresh compile of a preview. */
  const sceneOf = async (source: string): Promise<Scene> =>
    source === s.editSource() && s.fileScene() ? s.fileScene()! : s.placeScene(source);

  /**
   * Show the boxes in `scope` that `source` holds by hand, and compute where the layout alone would
   * put each one: the same source compiled in the worker without that box's placement lines, by
   * the rule `check --hints` uses. The bar shows at once; each ghost follows when it is computed.
   */
  async function showKept(source: string, scope: string, released = 0) {
    const scene = await sceneOf(source),
      held = handPlacements(scene, scope);
    if (!held.size) return setKept(null);
    const shown: KeptPlacements = {
      source,
      scope,
      ids: [...held.keys()],
      ghosts: {},
      released,
      revision: s.revision(),
    };
    setKept(shown);
    for (const [id, lines] of [...held].slice(0, GHOST_LIMIT))
      // The scene's lines are the file's, so the box's lines come out of the whole file.
      void compileWithout(s.toFile(source), new Set(lines), s.placeFile).then(
        raw => {
          const o = raw.byId.get(id),
            now = kept();
          if (!o || now?.source !== source) return;
          setKept({ ...now, ghosts: { ...now.ghosts, [id]: { x: o.x, y: o.y, w: o.w, h: o.h } } });
        },
        () => {},
      );
  }

  /**
   * Lay out again from the file's recipe. Boxes placed by hand stay where they are, and the canvas
   * shows where the recipe alone would put each one so it can be released. Other soft refinements
   * are removed in a preview, as before.
   */
  async function layOutAgain(): Promise<LayoutOutcome> {
    const scope = arrangeScope(),
      scene = s.fileScene();
    if (!scope || !scene || !handPlacements(scene, scope).size) return previewShape({});
    const outcome = await previewShape({}, true);
    if (outcome.status !== 'cancelled' && outcome.status !== 'recipe-preview') return outcome;
    if (outcome.status === 'cancelled' && s.fileBlocked()) return outcome;
    await showKept(state.preview()?.file?.source ?? s.editSource(), scope);
    return outcome.status === 'cancelled' ? { status: 'recipe', source: s.editSource() } : outcome;
  }

  /**
   * Release boxes placed by hand: remove their placement lines and lay out again. Saved as one
   * edit, like Keep; on top of a preview it stays part of that preview. From the canvas bar, the
   * bar stays to show the boxes still kept.
   */
  function releasePlacements(ids: string[], fromBar = false): Promise<LayoutOutcome> {
    // One at a time: a second Release reads the source the first wrote. Run at once, its layout
    // job would cancel the first's, and its source would put the first box's line back.
    const run = releases.then(() => releaseNow(ids, fromBar));
    releases = run.catch(() => {});
    return run;
  }
  let releases: Promise<unknown> = Promise.resolve();

  async function releaseNow(ids: string[], fromBar: boolean): Promise<LayoutOutcome> {
    const blocked = s.fileBlocked();
    if (blocked) {
      toast(blocked);
      return { status: 'error', message: blocked };
    }
    const held = state.preview()?.file,
      next = s.sourceWithRelease(new Set(ids), held?.source);
    if (!next.removed) return { status: 'cancelled' };
    const what = ids.length === 1 ? placementTitle(ids[0]) : `${ids.length} boxes`,
      shown = kept();
    setPointedPlacement(null);
    releasing = fromBar && !!shown;
    try {
      const outcome = await showRecipe(
        {
          source: next.source,
          label: 'Release hand placement',
          message: `released ${what}`,
          line: null,
          removed: (held?.removed ?? 0) + next.removed,
          shape: held?.shape,
          routing: held?.routing,
          released: held ? [...(held.released ?? []), ...ids] : undefined,
          reset: held?.reset,
        },
        { preview: !!held },
      );
      if (releasing && outcome.status !== 'cancelled')
        await showKept(next.source, shown!.scope, shown!.released + 1);
      return outcome;
    } finally {
      releasing = false;
    }
  }

  /** What Release all would take back in the Arrange panel's scope, in words; '' for nothing. */
  function handSet(): string {
    if (!s.fileMode() || !s.fileScene()) return '';
    const source = state.preview()?.file?.source ?? s.editSource();
    // Text that does not read has nothing to release until it is fixed.
    try {
      return describeArrangement(s.sourceWithReset(arrangeScope() ?? 'root', source).removed);
    } catch (error) {
      if (error instanceof DslError) return '';
      throw error;
    }
  }

  /**
   * Release all: take back every position, size, side and alignment set by hand in `scope`, as one
   * edit, and say what went. On top of a preview it stays part of that preview.
   */
  function releaseAll(scope = arrangeScope() ?? 'root'): Promise<LayoutOutcome> {
    const run = releases.then(() => releaseAllNow(scope));
    releases = run.catch(() => {});
    return run;
  }

  async function releaseAllNow(scope: string): Promise<LayoutOutcome> {
    const blocked = s.fileBlocked(),
      scene = s.fileScene();
    if (blocked || !scene) {
      if (blocked) toast(blocked);
      return { status: 'error', message: blocked ?? 'No file is open.' };
    }
    const held = state.preview()?.file,
      next = s.sourceWithReset(scope, held?.source),
      what = describeArrangement(next.removed);
    if (!what) return { status: 'cancelled' };
    const ids = [...handPlacements(scene, scope).keys()];
    setPointedPlacement(null);
    setKept(null);
    const outcome = await showRecipe(
      {
        source: next.source,
        label: 'Release all',
        message: `released all: removed ${what}`,
        line: held?.line ?? null,
        removed: held?.removed ?? 0,
        shape: held?.shape,
        routing: held?.routing,
        released: held ? [...(held.released ?? []), ...ids] : undefined,
        reset: held ? scope : undefined,
      },
      { preview: !!held },
    );
    if (outcome.status !== 'cancelled' && outcome.status !== 'error') toast(`Removed ${what}.`);
    return outcome;
  }

  /** The canvas bar's Undo: take back its last release and show the boxes kept again. */
  async function undoRelease() {
    const shown = kept();
    if (!shown?.released || state.preview()) return;
    releasing = true;
    s.undo();
    s.whenDrawn(() => {
      releasing = false;
      void showKept(s.editSource(), shown.scope, shown.released - 1);
    });
  }

  const dismissKept = () => setKept(null);

  // Starting an edit keeps the previewed layout, as if Keep had been pressed.
  s.onBeforeEdit(() => acceptPreview());
  return {
    layoutBusy,
    layoutReport,
    setLayoutReport,
    layoutPreview,
    labScope,
    setLabScope,
    labEngine,
    setLabEngine,
    layoutCheckpoint,
    currentScope,
    layoutTarget,
    setFixedIdsProvider,
    fixedIds,
    cancelLayout,
    runLayout,
    runLabLayout,
    previewSettings,
    arrangeScope,
    movesBlocked,
    rebuildBlocked,
    routesBlocked,
    previewShape,
    previewRouting,
    acceptPreview,
    discardPreview,
    holdPreviewBefore,
    updateLayoutSettings,
    captureCheckpoint,
    setDocumentOpener,
    restoreCheckpoint,
    keptPlacements: kept,
    dismissKept,
    placedHere,
    placementTitle,
    pointedPlacement,
    setPointedPlacement,
    releasePlacements,
    releaseAll,
    handSet,
    undoRelease,
  };
}

export type LayoutPart = ReturnType<typeof createLayout>;
