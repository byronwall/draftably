import { renderSvg as writeSvg, SvgLimitError, type Route } from './svg-renderer';
import { applyLinks, assertOptions, textLink } from './policy';
import { runtimeVersion, fontMetricsVersion } from './version';
import { forScheme, resolveAppearance } from '../model/appearance';
import { mergeSchemes } from './schemes';
import { compile, type Scene } from '../dsl/compile';
import { checkNotes } from '../dsl/conflicts';
import { projectScene } from '../dsl/project';
import { DslError, hasSlides, parseModel, readSource } from '../dsl/syntax';
import {
  checkModelLimits,
  diagnostic,
  fail,
  failureReason,
  nativeDiagnostic,
  noteOf,
} from './diagnostics';
import { withState } from '../model/status';
import type { Rect } from '../model/types';
import { placedItems, type DrawnRoute, type Geometry } from './geometry';
import { ROUTE_ENDS, routeWork, type RouteEnd } from '../model/routes';
import type {
  CompileLimits,
  Diagnostic,
  RenderLimits,
  RenderOptions,
  RenderResult,
  ValidateOptions,
  ValidationResult,
} from './types';

const NATIVE: Required<RenderLimits> = {
  maxSourceChars: 300_000,
  maxSourceBytes: 1_000_000,
  maxObjects: 500,
  maxEdges: 1_200,
  maxDepth: 12,
  maxRouteWork: Number.MAX_SAFE_INTEGER,
  maxOutputBytes: 8_000_000,
};
/** The routing work limit to apply: none at the native default, so routing is as the CLI's. */
const routeWorkOf = (limits: Required<CompileLimits>) =>
  limits.maxRouteWork < NATIVE.maxRouteWork ? limits.maxRouteWork : undefined;
/** The warning a drawing gets when its routing ran out of work, by how it ended. */
const UNFINISHED = {
  rough:
    'Routing or label placement ran out of its work limit: lines may cross more, and labels sit less clear, than `draftably render` draws them.',
  stopped:
    'Routing stopped at its work limit: some lines run straight through boxes or groups, and labels ignore the lines. `draftably render` draws this file in full.',
};
const encoder = new TextEncoder();
const xmlChar = (n: number) =>
  n === 0x9 ||
  n === 0xa ||
  n === 0xd ||
  (n >= 0x20 && n <= 0xd7ff) ||
  (n >= 0xe000 && n <= 0xfffd) ||
  (n >= 0x10000 && n <= 0x10ffff);

function checkText(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const n = value.charCodeAt(i);
    if (n >= 0xd800 && n <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
      if (!xmlChar(0x10000 + ((n - 0xd800) << 10) + (next - 0xdc00))) return false;
    } else if (n >= 0xdc00 && n <= 0xdfff) return false;
    else if (!xmlChar(n)) return false;
  }
  return true;
}

function hasInvalidText(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value === 'string') return !checkText(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  return Array.isArray(value)
    ? value.some(v => hasInvalidText(v, seen))
    : Object.values(value).some(v => hasInvalidText(v, seen));
}

function limitsOf(
  input: Partial<RenderLimits> | undefined,
  compileOnly = false,
): Required<RenderLimits> {
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input)))
    throw new TypeError('limits must be an object.');
  const allowed = compileOnly
    ? Object.keys(NATIVE).filter(k => k !== 'maxOutputBytes')
    : Object.keys(NATIVE);
  for (const key of Object.keys(input ?? {}))
    if (!allowed.includes(key)) throw new RangeError(`Unknown limit ${key}.`);
  const limits = { ...NATIVE, ...input };
  for (const key of allowed) {
    const value = limits[key as keyof RenderLimits];
    if (!Number.isSafeInteger(value) || value <= 0 || value > NATIVE[key as keyof RenderLimits])
      throw new RangeError(
        `${key} must be a positive safe integer no greater than ${NATIVE[key as keyof RenderLimits]}.`,
      );
  }
  return limits;
}

function checkCompiledLimits(
  scene: Scene,
  limits: RenderLimits,
  sourceId?: string,
): Diagnostic | undefined {
  const objects = scene.objects.length;
  if (objects > limits.maxObjects)
    return diagnostic(
      'DRAFT_LIMIT',
      `The diagram has ${objects} objects; the limit is ${limits.maxObjects}.`,
      sourceId,
    );
  if (scene.edges.length > limits.maxEdges)
    return diagnostic(
      'DRAFT_LIMIT',
      `The diagram has ${scene.edges.length} edges; the limit is ${limits.maxEdges}.`,
      sourceId,
    );
  const byId = scene.byId;
  for (const object of scene.objects) {
    let depth = 1,
      parent = object.parent;
    while (parent !== 'root') {
      depth++;
      parent = byId.get(parent)?.parent ?? 'root';
    }
    if (depth > limits.maxDepth)
      return diagnostic(
        'DRAFT_LIMIT',
        `The diagram has containment depth ${depth}; the limit is ${limits.maxDepth}.`,
        sourceId,
        object.line,
      );
  }
}

/** The parsed source when it holds slides or panels, which draw as pages. */
function pageDoc(source: string) {
  try {
    const doc = readSource(source);
    return hasSlides(doc) ? doc : undefined;
  } catch (error) {
    // The diagram path reads it again and reports why it does not read.
    if (error instanceof DslError) return undefined;
    throw error;
  }
}

function preflight(
  source: string,
  limits: RenderLimits,
  sourceId?: string,
): Diagnostic | undefined {
  if (
    limits.maxObjects === NATIVE.maxObjects &&
    limits.maxEdges === NATIVE.maxEdges &&
    limits.maxDepth === NATIVE.maxDepth
  )
    return;
  try {
    return checkModelLimits(parseModel(source), limits, sourceId);
  } catch (error) {
    return nativeDiagnostic(error, sourceId);
  }
}

export interface InternalRender {
  result: RenderResult;
  scene?: Scene;
}

/** Internal bridge for repository callers that need the editable Scene alongside public output. */
export async function renderWithScene(
  source: string,
  options: RenderOptions = {},
): Promise<InternalRender> {
  assertOptions(options);
  if (typeof source !== 'string') throw new TypeError('source must be a string.');
  const limits = limitsOf(options.limits),
    sourceId = options.sourceId;
  if (options.signal?.aborted)
    return {
      result: fail('aborted', diagnostic('DRAFT_ABORTED', 'Rendering was aborted.', sourceId)),
    };
  if (
    source.length > limits.maxSourceChars ||
    encoder.encode(source).byteLength > limits.maxSourceBytes
  )
    return {
      result: fail(
        'limit',
        diagnostic('DRAFT_LIMIT', 'The source exceeds the configured size limit.', sourceId),
      ),
    };
  if (
    !checkText(source) ||
    [options.title, options.description, options.styleNonce].some(
      v => v !== undefined && !checkText(v),
    )
  )
    return {
      result: fail(
        'input',
        diagnostic(
          'DRAFT_TEXT_INVALID',
          'The source contains text that XML cannot represent.',
          sourceId,
        ),
      ),
    };
  const pages = pageDoc(source);
  if (pages) {
    const { renderPage } = await import('./render-page');
    return { result: await renderPage(source, pages, options, limits) };
  }
  if (options.page != null)
    return {
      result: fail(
        'input',
        diagnostic('DRAFT_PAGE_UNKNOWN', 'This source has no slides or pages.', sourceId),
      ),
    };
  const preflightError = preflight(source, limits, sourceId);
  if (preflightError) return { result: fail(failureReason(preflightError), preflightError) };
  let scene: Scene;
  try {
    scene = await compile(source);
  } catch (error) {
    const d = nativeDiagnostic(error, sourceId);
    return { result: fail(failureReason(d), d) };
  }
  if (options.signal?.aborted)
    return {
      result: fail('aborted', diagnostic('DRAFT_ABORTED', 'Rendering was aborted.', sourceId)),
    };
  const limitError = checkCompiledLimits(scene, limits, sourceId);
  if (limitError) return { result: fail('limit', limitError), scene };
  if (scene.diagnostics.some(d => d.level === 'error')) {
    const d = scene.diagnostics.find(x => x.level === 'error')!;
    return {
      result: fail(
        'input',
        diagnostic('DRAFT_COMPILE', d.message, sourceId, d.line, undefined, d.code, d.ids),
      ),
      scene,
    };
  }
  if (hasInvalidText(scene))
    return {
      result: fail(
        'input',
        diagnostic(
          'DRAFT_TEXT_INVALID',
          'A decoded diagram label contains text that XML cannot represent.',
          sourceId,
        ),
      ),
      scene,
    };
  if (
    options.state != null &&
    !(scene.model.appearance.states ?? []).some(s => s.id === options.state)
  )
    return {
      result: fail(
        'input',
        diagnostic('DRAFT_STATE_UNKNOWN', `Unknown state ${options.state}.`, sourceId),
      ),
      scene,
    };
  if (options.signal?.aborted)
    return {
      result: fail('aborted', diagnostic('DRAFT_ABORTED', 'Rendering was aborted.', sourceId)),
    };
  let doc = projectScene(scene);
  if (options.state) doc = withState(doc, options.state);
  // The dark drawing shares the light one's layout; only its theme differs. A file's own theme
  // draws the same in both, so it needs no second drawing.
  const scheme = options.colorScheme ?? 'light',
    darkLook = scheme === 'light' ? doc.appearance : forScheme(doc.appearance, true),
    both = scheme === 'auto' && darkLook !== doc.appearance;
  if (scheme === 'dark') doc = { ...doc, appearance: darkLook };
  const linkDiagnostics = applyLinks(doc, options);
  const prefix = options.target === 'inline' ? options.idPrefix : 'draft';
  const esc = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const metadata = options.includeSource
    ? `<metadata id="${prefix}-source" data-draftably-source="1" data-draftably-version="${runtimeVersion}">${esc(source)}</metadata>`
    : undefined;
  let fontCss = '';
  try {
    if (options.fonts !== 'host')
      fontCss = (await import('../lib/font-data')).fontFaceCss(
        resolveAppearance(doc.appearance),
        doc.graph.nodes.some(n => n.code),
        !!doc.layout.timelines?.length,
      );
  } catch {
    return {
      result: fail(
        'environment',
        diagnostic('DRAFT_ENVIRONMENT', 'Bundled fonts could not be loaded.', sourceId),
      ),
    };
  }
  if (options.signal?.aborted)
    return {
      result: fail('aborted', diagnostic('DRAFT_ABORTED', 'Rendering was aborted.', sourceId)),
    };
  let svg = '',
    end: RouteEnd;
  let drawn: { rects: Map<string, Rect>; routes: DrawnRoute[] } | undefined;
  try {
    // Both drawings embed the same fonts. They go in once, after the merge, so neither the second
    // drawing nor the color scan copies them.
    const fonts = both ? '/*draft-fonts*/' : fontCss;
    const write = (d: typeof doc, routes?: Route[]) =>
      writeSvg(d, {
        routes,
        onDrawn: value => (drawn = value),
        idPrefix: prefix,
        fontCss: fonts,
        title: options.title,
        description: options.description,
        styleNonce: options.styleNonce,
        linkTarget: options.links?.mode === 'safe' ? (options.links.target ?? '_self') : '_self',
        textHref: textLink(options),
        metadata,
        maxOutputBytes: limits.maxOutputBytes,
      });
    // Every routing is held to the work limit; `write` does not await.
    const work = routeWorkOf(limits);
    ({ end } = routeWork(work, () => (svg = write(doc)), true));
    if (both) {
      // Should the drawings ever differ in more than color, the page gets the light one.
      // The dark drawing reuses the light one's routes: colors never move a line. A Compare
      // routes its panels again: from the same allowance it routes them the same, and the
      // route cache returns them.
      const routes = (drawn as { routes: Route[] } | undefined)?.routes,
        dark = routeWork(work, () => write({ ...doc, appearance: darkLook }, routes), true);
      if (ROUTE_ENDS.indexOf(dark.end) > ROUTE_ENDS.indexOf(end)) end = dark.end;
      svg = mergeSchemes(svg, dark.value) ?? svg;
      const at = svg.indexOf(fonts);
      svg = svg.slice(0, at) + fontCss + svg.slice(at + fonts.length);
      if (new TextEncoder().encode(svg).length > limits.maxOutputBytes)
        throw new SvgLimitError(`The SVG is larger than ${limits.maxOutputBytes} bytes.`);
    }
  } catch (error) {
    return {
      result:
        error instanceof SvgLimitError
          ? fail('limit', diagnostic('DRAFT_LIMIT', error.message, sourceId))
          : fail(
              'internal',
              diagnostic('DRAFT_INTERNAL', 'The diagram could not be drawn.', sourceId),
            ),
      scene,
    };
  }
  if (!checkText(svg))
    return {
      result: fail(
        'input',
        diagnostic(
          'DRAFT_TEXT_INVALID',
          'The generated SVG contains text that XML cannot represent.',
          sourceId,
        ),
      ),
      scene,
    };
  const match =
    /<svg[^>]*viewBox="([\d.-]+) ([\d.-]+) ([\d.]+) ([\d.]+)"[^>]*width="([\d.]+)"[^>]*height="([\d.]+)"/.exec(
      svg,
    );
  if (!match)
    return {
      result: fail(
        'internal',
        diagnostic('DRAFT_INTERNAL', 'The SVG dimensions could not be read.', sourceId),
      ),
      scene,
    };
  const items = [
    ...scene.objects.map(o => ({ id: o.id, kind: o.type, label: o.label, line: o.line })),
    ...scene.edges.map(e => ({
      id: e.id,
      kind: 'edge' as const,
      label: e.label ?? '',
      line: e.line,
      from: e.source,
      to: e.target,
    })),
  ];
  const viewBox = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])] as const;
  const geometry: Geometry | null = drawn
    ? {
        revision: 0,
        frame: { x: viewBox[0], y: viewBox[1], width: viewBox[2], height: viewBox[3] },
        ...placedItems(doc, drawn.rects, drawn.routes),
      }
    : null;
  const value = {
    svg,
    title: options.title ?? scene.title,
    ...(options.description !== undefined ? { description: options.description } : {}),
    width: Number(match[5]),
    height: Number(match[6]),
    viewBox,
    items,
    geometry,
    states: (scene.model.appearance.states ?? []).map(s => ({ id: s.id, label: s.label })),
    activeState: options.state ?? null,
    pages: [],
    page: null,
    provenance: {
      runtimeVersion,
      fontMetricsVersion,
      dslVersion: 1 as const,
      renderContextVersion: '1',
    },
  };
  const diagnostics: Diagnostic[] = scene.diagnostics.map(d => noteOf(d, sourceId));
  if (options.signal?.aborted)
    return {
      result: fail('aborted', diagnostic('DRAFT_ABORTED', 'Rendering was aborted.', sourceId)),
      scene,
    };
  const routing =
    end === 'full'
      ? []
      : [
          {
            ...diagnostic(
              'DRAFT_ROUTE_UNFINISHED',
              UNFINISHED[end],
              sourceId,
              undefined,
              undefined,
              end,
            ),
            severity: 'warning' as const,
          },
        ];
  return {
    result: { ok: true, value, diagnostics: [...diagnostics, ...linkDiagnostics, ...routing] },
    scene,
  };
}

export async function renderSvg(source: string, options?: RenderOptions): Promise<RenderResult> {
  return (await renderWithScene(source, options)).result;
}

export async function validate(
  source: string,
  options: ValidateOptions = {},
): Promise<ValidationResult> {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new TypeError('Validation options must be an object.');
  if (options.sourceId !== undefined && typeof options.sourceId !== 'string')
    throw new TypeError('sourceId must be a string.');
  if (typeof source !== 'string') throw new TypeError('source must be a string.');
  const limits = limitsOf(options.limits, true),
    sourceId = options.sourceId;
  if (options.signal?.aborted)
    return fail('aborted', diagnostic('DRAFT_ABORTED', 'Validation was aborted.', sourceId));
  if (
    source.length > limits.maxSourceChars ||
    encoder.encode(source).byteLength > limits.maxSourceBytes
  )
    return fail(
      'limit',
      diagnostic('DRAFT_LIMIT', 'The source exceeds the configured size limit.', sourceId),
    );
  if (!checkText(source))
    return fail(
      'input',
      diagnostic(
        'DRAFT_TEXT_INVALID',
        'The source contains text that XML cannot represent.',
        sourceId,
      ),
    );
  const pages = pageDoc(source);
  if (pages) {
    const { validatePages } = await import('./render-page');
    return validatePages(pages, options, limits as RenderLimits, routeWorkOf(limits));
  }
  const preflightError = preflight(source, limits as RenderLimits, sourceId);
  if (preflightError) return fail(failureReason(preflightError), preflightError);
  try {
    const scene = await compile(source);
    if (options.signal?.aborted)
      return fail('aborted', diagnostic('DRAFT_ABORTED', 'Validation was aborted.', sourceId));
    const limitError = checkCompiledLimits(scene, limits as RenderLimits, sourceId);
    if (limitError) return fail('limit', limitError);
    if (hasInvalidText(scene))
      return fail(
        'input',
        diagnostic(
          'DRAFT_TEXT_INVALID',
          'A decoded diagram label contains text that XML cannot represent.',
          sourceId,
        ),
      );
    const errors = scene.diagnostics.filter(d => d.level === 'error');
    // A source with errors gets only its errors: the drawing checks route it, which can cost
    // seconds that rendering never spends (it stops at the first error).
    if (errors.length)
      return {
        ok: false,
        reason: 'input',
        diagnostics: errors.map(d =>
          diagnostic('DRAFT_COMPILE', d.message, sourceId, d.line, undefined, d.code, d.ids),
        ),
      };
    // With layoutChecks, the notes `draftably check` gives, so the service's check matches the
    // CLI's. A drawing conflict can itself be an error.
    const notes = options.layoutChecks
      ? checkNotes(scene, [], routeWorkOf(limits), doc => applyLinks(doc, options))
      : scene.diagnostics;
    const diagnostics = notes.map(d => ({
      code: 'DRAFT_COMPILE',
      severity: d.level,
      message: d.message,
      ...(d.line ? { location: { ...(sourceId ? { sourceId } : {}), line: d.line } } : {}),
      itemIds: [...d.ids],
      nativeCode: d.code,
    }));
    return notes.some(d => d.level === 'error')
      ? { ok: false, reason: 'input', diagnostics }
      : { ok: true, diagnostics };
  } catch (error) {
    const d = nativeDiagnostic(error, sourceId);
    return fail(failureReason(d), d);
  }
}
