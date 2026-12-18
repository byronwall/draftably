/**
 * Draw one page of a file of slides or panels: a slide, a poster or a document page, laid out and
 * drawn as `draftably inspect file#page --svg` does. Loaded only for such a file, so a diagram
 * never downloads the slide layout.
 */
import { deckConflicts } from '../dsl/conflicts';
import { deckFaces, layoutDeck, parseDeck, pickLayout, slideSvg } from '../dsl/slides';
import { DslError, type SourceDoc } from '../dsl/syntax';
import { routeScope } from '../model/routes';
import {
  checkModelLimits,
  diagnostic,
  fail,
  hasInvalidText,
  nativeDiagnostic,
  noteOf,
  UNFINISHED,
} from './diagnostics';
import { textLink } from './policy';
import { fontMetricsVersion, runtimeVersion } from './version';
import type {
  Diagnostic,
  RenderFailure,
  RenderLimits,
  RenderOptions,
  RenderResult,
  ValidateOptions,
  ValidationResult,
} from './types';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** The deck laid out, or why it cannot be: the errors `draftably check` would stop on. */
async function layout(
  doc: SourceDoc,
  limits: RenderLimits,
  sourceId: string | undefined,
  signal: AbortSignal | undefined,
  work: number | undefined,
) {
  const aborted = () =>
    fail('aborted', diagnostic('DRAFT_ABORTED', 'Rendering was aborted.', sourceId));
  try {
    const deck = parseDeck(doc),
      scope = routeScope(work);
    if (hasInvalidText(deck))
      return {
        failure: fail(
          'input',
          diagnostic(
            'DRAFT_TEXT_INVALID',
            'A decoded slide label contains text that XML cannot represent.',
            sourceId,
          ),
        ),
      };
    // Each slide's diagram is held to the limits one diagram file has.
    for (const slide of deck.slides)
      for (const b of slide.blocks) {
        if (b.kind !== 'diagram') continue;
        const over = checkModelLimits(b.model, limits, sourceId);
        if (over) return { failure: fail('limit', over) };
        b.scope = scope;
      }
    const laid = await layoutDeck(deck);
    if (signal?.aborted) return { failure: aborted() };
    return { deck, laid, scope };
  } catch (error) {
    const d = nativeDiagnostic(error, sourceId);
    const reason: RenderFailure['reason'] =
      d.code === 'DRAFT_INTERNAL' ? 'internal' : d.code === 'DRAFT_LIMIT' ? 'limit' : 'input';
    return { failure: fail(reason, d) };
  }
}

/** The warning a diagram gets when its routing ran out, for a whole file of pages. */
const unfinished = (end: 'full' | 'rough' | 'stopped', sourceId: string | undefined) =>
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

/**
 * Keep the links the host's policy allows, and unwrap the others. A page holds links from its
 * text and from its diagrams; both go through the policy that note links do.
 */
function applyPageLinks(svg: string, options: RenderOptions) {
  const link = textLink(options),
    target = options.links?.mode === 'safe' ? (options.links.target ?? '_self') : '_self';
  let blocked = false;
  const out = svg.replace(
    /<a\b([^>]*?)\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g,
    (_, lead: string, raw: string, inner: string) => {
      const url = link(unesc(raw));
      if (url === null) {
        blocked ||= options.links?.mode === 'safe';
        return inner;
      }
      const rel = target === '_blank' ? ' rel="noopener noreferrer"' : '';
      return `<a${lead} href="${esc(url)}" target="${target}"${rel}>${inner}</a>`;
    },
  );
  return { svg: out, blocked };
}

/** Put `prefix` before every ID and reference, so two inline drawings never share one. */
const prefixIds = (svg: string, prefix: string) =>
  svg
    .replace(/(\sid=")([^"]*)"/g, `$1${prefix}-$2"`)
    .replace(/="url\(#([^)"]*)\)"/g, `="url(#${prefix}-$1)"`)
    .replace(
      /(\saria-labelledby=")([^"]*)"/g,
      (_, lead: string, ids: string) =>
        `${lead}${ids
          .split(/\s+/)
          .map(id => `${prefix}-${id}`)
          .join(' ')}"`,
    );

export async function renderPage(
  source: string,
  doc: SourceDoc,
  options: RenderOptions,
  limits: RenderLimits,
  work: number | undefined,
): Promise<RenderResult> {
  const sourceId = options.sourceId;
  const made = await layout(doc, limits, sourceId, options.signal, work);
  if (made.failure) return made.failure;
  const { deck, laid, scope } = made;
  const errors = laid.diagnostics.filter(d => d.level === 'error');
  if (errors.length)
    return { ok: false, reason: 'input', diagnostics: errors.map(d => noteOf(d, sourceId)) };
  if (options.state != null)
    return fail(
      'input',
      diagnostic(
        'DRAFT_STATE_UNKNOWN',
        `A file of slides has no state option. Name a step with page, such as page: "${laid.slides[0].name}@1".`,
        sourceId,
      ),
    );
  let picked: ReturnType<typeof pickLayout>;
  try {
    picked = pickLayout(laid, options.page ?? undefined);
  } catch (error) {
    if (!(error instanceof DslError)) throw error;
    return fail('input', diagnostic('DRAFT_PAGE_UNKNOWN', error.message, sourceId));
  }
  const { layout: page, step } = picked;
  let fontCss = '';
  try {
    if (options.fonts !== 'host')
      fontCss = (await import('../lib/font-data')).facesCss(deckFaces([page]));
  } catch {
    return fail(
      'environment',
      diagnostic('DRAFT_ENVIRONMENT', 'Bundled fonts could not be loaded.', sourceId),
    );
  }
  const prefix = options.target === 'inline' ? options.idPrefix : 'draft';
  const title = options.title ?? (page.slide.title || deck.title || page.name);
  // A build step redraws its diagram, under the same limit as the layout.
  const linked = applyPageLinks(
    scope.run(() => slideSvg(page, fontCss, step)),
    options,
  );
  let svg = options.target === 'inline' ? prefixIds(linked.svg, prefix) : linked.svg;
  // The page's own `<style>` and its diagrams' take the nonce; all text in the drawing is escaped.
  if (options.styleNonce) {
    const nonce = esc(options.styleNonce);
    svg = svg.replace(/<style>/g, () => `<style nonce="${nonce}">`);
  }
  const head =
    `<title id="${prefix}-page-title">${esc(title)}</title>` +
    (options.description !== undefined
      ? `<desc id="${prefix}-page-desc">${esc(options.description)}</desc>`
      : '') +
    (options.includeSource
      ? `<metadata id="${prefix}-source" data-draftably-source="1" data-draftably-version="${runtimeVersion}">${source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</metadata>`
      : '');
  const labels = `${prefix}-page-title${options.description !== undefined ? ` ${prefix}-page-desc` : ''}`;
  // A function, so `$` in a title or a source is never read as a replacement pattern.
  svg = svg.replace(
    /^<svg([^>]*)>/,
    (_, attrs: string) => `<svg${attrs} role="img" aria-labelledby="${labels}">${head}`,
  );
  if (new TextEncoder().encode(svg).length > limits.maxOutputBytes)
    return fail(
      'limit',
      diagnostic('DRAFT_LIMIT', `The SVG is larger than ${limits.maxOutputBytes} bytes.`, sourceId),
    );
  // Info notes describe each slide's fit, for `validate` and `check`; a drawing carries warnings.
  const diagnostics: Diagnostic[] = [
    ...laid.diagnostics.filter(d => d.level !== 'info').map(d => noteOf(d, sourceId)),
    ...unfinished(scope.end, sourceId),
  ];
  if (linked.blocked)
    diagnostics.push({
      code: 'DRAFT_LINK_BLOCKED',
      severity: 'warning',
      message: 'The host link policy blocked a destination.',
      itemIds: [],
    });
  const { w, h } = page.page;
  return {
    ok: true,
    value: {
      svg,
      title,
      ...(options.description !== undefined ? { description: options.description } : {}),
      width: w,
      height: h,
      viewBox: [0, 0, w, h],
      items: [],
      geometry: null,
      states: [],
      activeState: null,
      pages: laid.slides.map(l => l.name),
      page: step === undefined ? page.name : `${page.name}@${step + 1}`,
      steps: page.steps.length,
      provenance: {
        runtimeVersion,
        fontMetricsVersion,
        dslVersion: 1,
        renderContextVersion: '1',
      },
    },
    diagnostics,
  };
}

/** `validate` for a file of pages: the layout's notes, and with `layoutChecks` its diagrams'. */
export async function validatePages(
  doc: SourceDoc,
  options: ValidateOptions,
  limits: RenderLimits,
  work: number | undefined,
): Promise<ValidationResult> {
  const sourceId = options.sourceId;
  const made = await layout(doc, limits, sourceId, options.signal, work);
  if (made.failure) return made.failure;
  const found = made.laid.diagnostics;
  // A source with errors gets only its errors, as a diagram does.
  const errors = found.filter(d => d.level === 'error');
  const notes = errors.length
    ? errors
    : [...found, ...(options.layoutChecks ? deckConflicts(made.laid, work) : [])];
  const diagnostics = [
    ...notes.map(d => noteOf(d, sourceId)),
    ...(errors.length ? [] : unfinished(made.scope.end, sourceId)),
  ];
  return notes.some(d => d.level === 'error')
    ? { ok: false, reason: 'input', diagnostics }
    : { ok: true, diagnostics };
}
