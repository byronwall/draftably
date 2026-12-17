/** How the runtime words a failure, shared by the diagram and page renderers. */
import { DslError, type Model } from '../dsl/syntax';
import type { Diagnostic as CompileDiagnostic } from '../dsl/compile';
import type { Diagnostic, RenderFailure, RenderLimits } from './types';

export const diagnostic = (
  code: string,
  message: string,
  sourceId?: string,
  line?: number,
  column?: number,
  nativeCode?: string,
  itemIds: readonly string[] = [],
): Diagnostic => ({
  code,
  severity: 'error',
  message,
  ...(line
    ? { location: { ...(sourceId ? { sourceId } : {}), line, ...(column ? { column } : {}) } }
    : {}),
  itemIds: [...itemIds],
  ...(nativeCode ? { nativeCode } : {}),
});

export function fail(reason: RenderFailure['reason'], d: Diagnostic): RenderFailure {
  return { ok: false, reason, diagnostics: [d] };
}

export const failureReason = (d: Diagnostic): RenderFailure['reason'] =>
  d.code === 'DRAFT_INTERNAL' ? 'internal' : d.code === 'DRAFT_LIMIT' ? 'limit' : 'input';

/** A compiler or layout note as the runtime reports it. */
export const noteOf = (d: CompileDiagnostic, sourceId?: string): Diagnostic => ({
  code: d.code === 'fit' ? 'DRAFT_LAYOUT_NOTE' : 'DRAFT_COMPILE',
  severity: d.level,
  message: d.message,
  ...(d.line ? { location: { ...(sourceId ? { sourceId } : {}), line: d.line } } : {}),
  itemIds: [...d.ids],
  nativeCode: d.code,
});

export function nativeDiagnostic(error: unknown, sourceId?: string): Diagnostic {
  if (!(error instanceof DslError))
    return diagnostic('DRAFT_INTERNAL', 'The diagram could not be compiled.', sourceId);
  return diagnostic(
    /Limit:/.test(error.message) ? 'DRAFT_LIMIT' : 'DRAFT_PARSE',
    error.message.replace(/^Line \d+(?:, column \d+)?: /, ''),
    sourceId,
    error.line || undefined,
    error.column || undefined,
  );
}

export function checkModelLimits(
  model: Model,
  limits: RenderLimits,
  sourceId?: string,
): Diagnostic | undefined {
  if (model.objects.length > limits.maxObjects)
    return diagnostic(
      'DRAFT_LIMIT',
      `The diagram has ${model.objects.length} objects; the limit is ${limits.maxObjects}.`,
      sourceId,
    );
  if (model.edges.length > limits.maxEdges)
    return diagnostic(
      'DRAFT_LIMIT',
      `The diagram has ${model.edges.length} edges; the limit is ${limits.maxEdges}.`,
      sourceId,
    );
  const byId = new Map(model.objects.map(object => [object.id, object]));
  for (const object of model.objects) {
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

/** The warning a drawing gets when its routing ran out of work, by how it ended. */
export const UNFINISHED = {
  rough:
    'Routing or label placement ran out of its work limit: lines may cross more, and labels sit less clear, than `draftably render` draws them.',
  stopped:
    'Routing stopped at its work limit: some lines run straight through boxes or groups, and labels ignore the lines. `draftably render` draws this file in full.',
};

const xmlChar = (n: number) =>
  n === 0x9 ||
  n === 0xa ||
  n === 0xd ||
  (n >= 0x20 && n <= 0xd7ff) ||
  (n >= 0xe000 && n <= 0xfffd) ||
  (n >= 0x10000 && n <= 0x10ffff);

export function checkText(value: string): boolean {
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

export function hasInvalidText(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value === 'string') return !checkText(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  return Array.isArray(value)
    ? value.some(v => hasInvalidText(v, seen))
    : Object.values(value).some(v => hasInvalidText(v, seen));
}
