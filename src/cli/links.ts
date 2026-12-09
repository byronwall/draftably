/**
 * `check` advice for file links: a relative `href` whose file is not at the link base, with the
 * path that probably meant, so an agent can fix it. The link itself is never changed.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Diagnostic, Scene } from '../dsl/compile';
import { baseUrl, linkTarget, staticHref } from '../model/link';
import { unsafeLinks } from '../model/rich-text';
import type { Model } from '../dsl/syntax';
import { gitRoot } from '../server/file-session';

/** Folders a search for a misplaced link never enters. */
const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage', 'tmp']);
const MAX_FILES = 20_000;

/** Every file under `root`, relative to it with forward slashes. */
function filesUnder(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out;
}

/** Where relative links in `file` start: `config link-base=` from its folder, else its git root. */
function linkBase(scene: Scene, file: string) {
  const dir = path.dirname(path.resolve(file)),
    setBase = scene.model.appearance.config?.linkBase;
  return setBase === undefined ? gitRoot(dir) : path.resolve(dir, setBase);
}

/** File links in an SVG of `file`, as paths from its folder: right when the SVG is saved beside it. */
export const svgHref = (scene: Scene, file: string) => {
  const url = scene.model.appearance.config?.linkBase;
  if (url && baseUrl('x', url)) return (href: string) => baseUrl(href, url) ?? href;
  const posix = (p: string) => p.split(path.sep).join('/'),
    base = posix(linkBase(scene, file)),
    folder = posix(path.dirname(path.resolve(file)));
  return (href: string) => staticHref(href, base, folder);
};

/** A `link-scheme` warning for each note or footnote link that draws as plain text. */
export function schemeNotes(m: Model): Diagnostic[] {
  const texts = [
    ...(m.appearance.notes ?? []).map((n, i) => ({ text: n.text, line: m.noteLines[i] })),
    ...(m.appearance.footnotes ?? []).map((n, i) => ({ text: n.text, line: m.footnoteLines[i] })),
  ];
  return texts.flatMap(({ text, line }) =>
    unsafeLinks(text).map(href => schemeNote(href, line, [])),
  );
}

/** The warning for a link `safeHref` refuses. */
export const schemeNote = (href: string, line: number | undefined, ids: string[]): Diagnostic => ({
  level: 'warning',
  code: 'link-scheme',
  message: `The link to ${href} draws as plain text: links may use http, https, mailto or a relative path.`,
  ...(line ? { line } : {}),
  ids,
});

export function linkNotes(scene: Scene, file: string): Diagnostic[] {
  const schemes = schemeNotes(scene.model);
  // Links joined to a URL base aren't on disk to check.
  if (baseUrl('x', scene.model.appearance.config?.linkBase)) return schemes;
  const dir = path.dirname(path.resolve(file)),
    repo = gitRoot(dir),
    base = linkBase(scene, file),
    notes: Diagnostic[] = schemes;
  let files: string[] | undefined;
  for (const o of scene.objects) {
    if (!o.href) continue;
    const t = linkTarget(o.href);
    if (t.kind === 'url' || fs.existsSync(path.resolve(base, t.path))) continue;
    // The likely meaning: the path from the diagram's own folder, or the one file in the
    // repository whose path ends the same way.
    const fromDir = path.relative(base, path.resolve(dir, t.path)).split(path.sep).join('/');
    let guess = fs.existsSync(path.resolve(dir, t.path)) ? fromDir : undefined;
    if (!guess) {
      files ??= filesUnder(repo);
      const tail = t.path.replace(/^(\.\.?\/)+/, ''),
        hits = files.filter(f => f === tail || f.endsWith('/' + tail));
      if (hits.length === 1)
        guess = path.relative(base, path.join(repo, hits[0])).split(path.sep).join('/');
    }
    const line = t.line ? `:${t.line}${t.col ? `:${t.col}` : ''}` : '';
    notes.push({
      level: 'warning',
      code: 'link-missing',
      message:
        `${o.id} links to ${t.path}, which is not in ${path.relative(process.cwd(), base) || '.'}.` +
        (guess
          ? ` Did you mean href="${guess}${line}"?`
          : ' Relative links start at the git root; set config link-base= to change that.'),
      line: o.line,
      ids: [o.id],
    });
  }
  return notes;
}
