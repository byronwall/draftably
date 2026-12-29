/**
 * Read the files a `.draft` file's `src=` code nodes and `icon=` name, for the CLI and the viewer's file
 * server. Paths are relative to the `.draft` file and must stay inside `root`, the folder the
 * viewer serves (or the file's git root for the CLI), as `workspace.ts` requires of `.draft` paths.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { CodeFiles } from '../model/code-src';
import { isIconFile } from '../model/iconify';
import {
  DECK_IMAGE_MB,
  IMAGE_LIMITS,
  IMAGE_MB,
  imageSrcProblem,
  type ImageFiles,
} from '../model/image-file';
import { imagePaths, srcPaths } from '../dsl/inline-sources';

/**
 * Larger files are refused: a code node shows an excerpt, and an export inlines it into a source
 * that must stay under `SOURCE_LIMIT` characters.
 */
const MAX_BYTES = 200_000;

const inside = (root: string, full: string) => full === root || full.startsWith(root + path.sep);

/** What `root` is, for messages: the viewer's served folder by default. */
const SERVED = 'the folder draftably serves';

/** What the CLI's root is: the `.draft` file's git root, or its folder outside a repository. */
export const cliRootName = (root: string) =>
  fs.existsSync(path.join(root, '.git'))
    ? "the .draft file's git root"
    : "the .draft file's folder";

/** The full path `src` names from the `.draft` at `draft`, or an error when it leaves `root`. */
export function srcFile(draft: string, root: string, src: string, rootName = SERVED) {
  const full = path.resolve(path.dirname(draft), src);
  if (!inside(root, full))
    return {
      error: `src="${src}" is outside ${root}, ${rootName}; draftably reads files inside it only.`,
    };
  return { full };
}

/** The text of every file `source` names with `src=` or as its own icon, read from beside `draft`. */
export function readCodeFiles(
  source: string,
  draft: string,
  root: string,
  rootName = SERVED,
): CodeFiles {
  const files: CodeFiles = {};
  let paths: string[];
  try {
    paths = srcPaths(source);
  } catch {
    return files; // The compiler reports the syntax error.
  }
  for (const src of paths) {
    const at = srcFile(draft, root, src, rootName),
      name = isIconFile(src) ? `icon=${src}` : `src="${src}"`;
    if ('error' in at) {
      files[src] = { error: at.error!.replace(`src="${src}"`, () => name) };
      continue;
    }
    try {
      // A link inside the folder may point out of it.
      if (!inside(fs.realpathSync(root), fs.realpathSync(at.full)))
        files[src] = {
          error: `${name} links outside ${root}, ${rootName}; draftably reads files inside it only.`,
        };
      else if (!fs.statSync(at.full).isFile())
        // A folder, a pipe or a device: a pipe would block the read.
        files[src] = { error: `${name} is not a regular file.` };
      else if (fs.statSync(at.full).size > MAX_BYTES)
        files[src] = { error: `${name} is over 200 KB. Point it at a smaller file.` };
      else files[src] = { text: fs.readFileSync(at.full, 'utf8') };
    } catch {
      files[src] = { error: `${name}: no such file next to the .draft.` };
    }
  }
  return files;
}

/**
 * The bytes of every file `source`'s slide `image` lines name, read from beside `draft` by the
 * rules code `src=` keeps: a relative path inside `root`, no link out of it, a regular file. A
 * file over the image limit is refused unread, and so is one that would take the deck past what
 * one export may embed. The slide layer reads each header (`readImage`).
 */
export function readImageFiles(
  source: string,
  draft: string,
  root: string,
  rootName = SERVED,
): ImageFiles {
  const files: ImageFiles = {};
  let paths: string[];
  try {
    paths = imagePaths(source);
  } catch {
    return files; // The deck parser reports the syntax error.
  }
  let total = 0;
  for (const src of paths.slice(0, IMAGE_LIMITS.count)) {
    const bad = imageSrcProblem(src),
      at = bad ? { error: bad } : srcFile(draft, root, src, rootName);
    if ('error' in at) {
      files[src] = { error: at.error!.replace(/^src=/, 'image src=') };
      continue;
    }
    try {
      const stat = fs.statSync(at.full);
      if (!inside(fs.realpathSync(root), fs.realpathSync(at.full)))
        files[src] = {
          error: `image src="${src}" links outside ${root}, ${rootName}; draftably reads files inside it only.`,
        };
      else if (!stat.isFile()) files[src] = { error: `image src="${src}" is not a regular file.` };
      else if (stat.size > IMAGE_LIMITS.bytes)
        files[src] = { error: `image src="${src}" is over ${IMAGE_MB}. Use a smaller file.` };
      else if (total + stat.size > IMAGE_LIMITS.deckBytes)
        files[src] = {
          error: `image src="${src}" takes the deck's images past ${DECK_IMAGE_MB}, what one export may embed. Use smaller files.`,
        };
      else {
        total += stat.size;
        files[src] = { bytes: new Uint8Array(fs.readFileSync(at.full)) };
      }
    } catch {
      files[src] = { error: `image src="${src}": no such file next to the .draft.` };
    }
  }
  return files;
}

/** The folders holding the code and image files `source` names, to watch for changes. */
export function srcFolders(source: string, draft: string, root: string): string[] {
  try {
    return [
      ...new Set(
        [...srcPaths(source), ...imagePaths(source)].flatMap(src => {
          const at = srcFile(draft, root, src);
          return 'full' in at && at.full ? [path.dirname(at.full)] : [];
        }),
      ),
    ];
  } catch {
    return [];
  }
}
