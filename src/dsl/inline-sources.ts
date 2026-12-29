/**
 * Exports embed a self-contained `.draft`: `inlineSources` swaps each `src=` on a code node for an
 * inline body, and adds an `icon` statement for each of the person's own icons, read from the files
 * the host gave the compiler.
 */
import { CODE_TAB } from '../model/code';
import { langOf, parseSrc, srcBody, type CodeFiles } from '../model/code-src';
import { iconFromSvg, iconToSvg } from '../model/icon-svg';
import { isIconFile } from '../model/iconify';
import {
  bare,
  isSection,
  printSource,
  readSource,
  SOURCE_LIMIT,
  type SourceDoc,
  type Statement,
} from './syntax';

/** The icon files `doc` uses and holds no `icon` statement for, once each. */
function iconPaths(doc: SourceDoc): string[] {
  const used = new Set<string>(),
    held = new Set<string>();
  for (const s of doc.lines) {
    if (s.kind !== 'statement') continue;
    if (s.command === 'icon') held.add(s.args[0]?.value);
    if (s.command === 'legend' && s.args[0]?.value === 'icon') used.add(s.args[1]?.value ?? '');
    for (const [k, w] of s.attrs) if (k === 'icon') used.add(w.value);
  }
  return [...used].filter(p => isIconFile(p) && !held.has(p));
}

/** The paths every `src=` and icon file in `source` names, once each. */
export function srcPaths(source: string): string[] {
  const doc = readSource(source),
    out = new Set<string>(iconPaths(doc));
  for (const s of doc.lines)
    if (s.kind === 'statement' && s.command === 'node') {
      const v = s.attrs.find(([k]) => k === 'src')?.[1].value,
        ref = v && parseSrc(v);
      if (ref) out.add(ref.path);
    }
  return [...out];
}

/** The paths every slide `image src=` in `source` names, once each. */
export function imagePaths(source: string): string[] {
  const out = new Set<string>();
  for (const s of readSource(source).lines)
    if (s.kind === 'statement' && s.command === 'image') {
      const v = s.attrs.find(([k]) => k === 'src')?.[1].value;
      if (v) out.add(v);
    }
  return [...out];
}

/** A closing tag that no body line equals. */
function tagFor(lines: string[], word = 'CODE') {
  for (let n = 0; ; n++) {
    const tag = n ? `${word}${n}` : word;
    if (!lines.some(l => l.trim() === tag)) return tag;
  }
}

/**
 * `source` with each readable `src=` replaced by an inline body: what an export
 * embeds, so the image opens again without the original files. `lang=` and `start=` are written
 * when the file implied them, so the colors, line numbers and `range lines=` stay the same.
 * An icon is written as draftably draws it, without what its editor left in the file (names, folders).
 * A `src=` or icon whose file is missing or refused stays as written. Throws when the result is too long to read
 * back.
 */
export function inlineSources(source: string, files: CodeFiles | undefined): string {
  if (!files || !Object.keys(files).length) return source;
  const doc = readSource(source);
  let changed = false;
  for (const s of doc.lines) {
    if (s.kind !== 'statement' || s.command !== 'node') continue;
    const at = s.attrs.findIndex(([k]) => k === 'src');
    if (at < 0 || s.body) continue;
    const word = s.attrs[at][1],
      ref = parseSrc(word.value),
      file = ref && files[ref.path];
    if (!ref || !file || 'error' in file) continue;
    const tab = Number(s.attrs.find(([k]) => k === 'tab')?.[1].value ?? CODE_TAB),
      body = srcBody(word.value, ref, file, tab);
    if (body.placeholder) continue;
    const attrs = s.attrs.filter(([k]) => k !== 'src' && k !== 'tab'),
      has = (k: string) => attrs.some(([key]) => key === k),
      lang = langOf(ref.path),
      plain = (value: string) => ({ ...word, value, quoted: false });
    if (!has('lang') && lang) attrs.push(['lang', plain(lang)]);
    if (!has('start') && body.start !== 1) attrs.push(['start', plain(String(body.start))]);
    const tag = tagFor(body.lines);
    changed = true;
    s.attrs = attrs;
    s.body = {
      tag,
      lines: body.lines.map(l => (l ? '  ' + l : '')),
      close: tag,
    };
  }
  const icons = iconPaths(doc).flatMap((path): Statement[] => {
    const file = files[path],
      icon = file && 'text' in file ? iconFromSvg(file.text) : undefined;
    if (!icon || 'error' in icon) return [];
    const lines = [iconToSvg(icon)],
      tag = tagFor(lines, 'SVG');
    return [
      {
        kind: 'statement',
        command: 'icon',
        args: [bare(path)],
        attrs: [],
        line: 0,
        body: { tag, lines, close: tag },
      },
    ];
  });
  if (!changed && !icons.length) return source;
  // The whole file shares its icons, so in a deck they go above the first slide.
  const slide = doc.lines.findIndex(l => l.kind === 'statement' && isSection(l.command));
  doc.lines.splice(slide < 0 ? doc.lines.length : slide, 0, ...icons);
  const out = printSource(doc);
  // An export must open again: refuse one whose source `readSource` would not read back.
  if (out.length > SOURCE_LIMIT)
    throw Error(
      `With its src= and icon files inlined, the source is ${out.length.toLocaleString('en-US')} characters, over the ${SOURCE_LIMIT.toLocaleString('en-US')} a .draft may hold. Narrow the src= line ranges, simplify the icons, or export with --no-source.`,
    );
  return out;
}
