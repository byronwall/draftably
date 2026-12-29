/**
 * draftably command line: check, format and inspect `.draft` files, or edit them in the viewer.
 * Built with `vite build --ssr` so it shares the editor's model code; run it with `pnpm draftably`.
 */
import { tryLayouts } from './fit';
import { readability } from './readability';
import { pageReport } from './page-report';
import { directionNotes } from './direction-note';
import { penaltyNotes } from './penalty-note';
import fs from 'node:fs';
import path from 'node:path';
import { isMainThread, workerData } from 'node:worker_threads';
import { compile, type Diagnostic } from '../dsl/compile';
import { compareDetailed } from '../dsl/compare';
import { checkNotes, hintMoves } from '../dsl/conflicts';
import { staleLines } from '../dsl/stale';
import { statusLabel, usedStatuses, withState } from '../model/status';
import type { Diagram } from '../model/types';
import { canonicalGeometry, projectScene } from '../dsl/project';
import { DslError, formatSource, readSource } from '../dsl/syntax';
import { deckConflicts } from '../dsl/conflicts';
import {
  hasSlides,
  layoutDeck,
  parseDeck,
  pickLayout,
  type Deck,
  type DeckLayout,
  type SlideLayout,
} from '../dsl/slides';
import { viewSummary } from '../dsl/views';
import { embedSvgSource, isImageName, readImageSource } from '../model/embed';
import { inlineSources } from '../dsl/inline-sources';
import { cliRootName, readCodeFiles, readImageFiles } from '../server/code-files';
import type { CodeFiles } from '../model/code-src';
import type { PdfInput } from './pdf';
import { gitRoot } from '../server/file-session';
import { deckSheetSvg, renderSlideSvg, renderSvg } from './svg';
import { draw, FITS, type Fit, type Metrics } from './variants';
import { addsNote, cliVersion, staleSkills } from './skill';
import { svgSize } from './png';
import { linkNotes, schemeNote, schemeNotes, svgHref } from './links';
import { budgetNotes, deckImages, exportHref, slideImages } from './slide-images';
import { updateNotice } from './update';
import { printIcons, useInstalledIconSets } from './icon-sets';

const USAGE = `Usage: draftably <command> <file.draft> [options]

Any <file> may also be a PNG, SVG or PDF that draftably exported: its embedded source is read.
A PDF holds several; name one as diagrams.pdf#name.draft, or check reads them all.

Commands:
  import <file> [--output <new.draft>] [--from dot|mermaid|d2] [--accept-lossy]
                            Convert a text diagram to a new .draft file, or print native source.
                            Warnings require --accept-lossy. The input stays unchanged.
  migrate <file|folder|glob>…
       [--write]            Rewrite \`\`\`mermaid fences that hold a flowchart, sequence, gantt or
       [--accept-lossy]     timeline in Markdown files as \`\`\`draft fences. Other Mermaid charts stay. Prints
                            each file's fences and the importer's warnings without changing
                            anything; --write rewrites the files. A fence with warnings stays
                            Mermaid unless --accept-lossy. A folder searches its .md and .mdx files.
  check <file>…             Report source errors, layout diagnostics and drawing conflicts
       [--hints]            (a line through a box, overlapping boxes or labels). Exits 1 on
       [--quiet]            errors. Several files or a folder check each .draft in turn.
       [--metrics]          --metrics also measures the drawing as vary does (size, aspect,
       [--fit <shape>]      crossings, bends, line length) and warns on crossings, detours,
                            stranded nodes and an extreme aspect, or one far from --fit.
                            --hints adds how far each refinement moved its target; --quiet
                            leaves out info notes.
  format <file> [--write]   Print the formatted source, or rewrite the file in place.
       [--drop-stale]       Also remove refinements that no longer hold: ones check warns gave
                            way, and stays the arrangement outgrew. Lists them on stderr.
  inspect <file> [--json]   Print canonical node and route geometry. --json prints it on one
       [--hints]            line; with --hints it adds the unrefined position (raw) of every
       [--metrics]          node a refinement moved. --metrics adds a metrics object with
                            what vary measures: size, crossings, bends, length, warnings.
  inspect <file> --svg      Print a plain SVG drawing of the compiled diagram.
       [--state <id>]       Draw it in one emphasis state (also with --png).
       [--states]           Draw every emphasis state as its own aligned panel.
  inspect <file> --png <out.png> [--scale 2] [--max-width <px>]
                            Save the drawing as a PNG. --max-width lowers the scale so the
                            image is at most that many pixels wide.
                            PNG and SVG output embed the source; --no-source leaves it out.
                            A PNG also draws the source as a faint strip of pixels below the
                            drawing, read back after a site strips the metadata (if it does
                            not resize the image); --no-source-strip leaves the strip out.
                            --for-posting draws that strip larger, so a picture saved from
                            X or a chat app still opens; it adds a visible band.
  inspect <deck.draft#slide[@step]> [--png <out.png>|--svg]
                            Draw one slide of a deck at its page size: #why, a continued
                            slide's part #why~2, or build step 2 as #why@2. With no #slide,
                            the first slide; --json prints its geometry. A poster or document
                            draws a page (#p2, or #<panel> for the page that holds it) at
                            --dpi (150 by default, at most 60 million pixels).
  inspect <deck.draft#slide> --at-width <px> [--min-text <px>] [--json]
                            Measure the smallest exported text by block and role.
  inspect <single-slide.draft> --try-layouts [--at-width <px> --min-text <px>] [--json]
                            Try automatic, row and column arrangements without editing the file.
  inspect <document.draft> --max-pages <n> [--json]
                            Show all PDF page locations and the first block past page n.
  inspect <deck.draft> --sheet <out.png>
                            Draw every slide of a deck on one contact sheet.
  outline <deck.draft>      Print each slide's title, subtitle and say lines, and its steps;
                            for a poster or document, each page's panels.
  inspect <file> --clipboard [--scale 2]
                            Put the drawing on the macOS clipboard: a PNG with its source, and
                            the SVG as text. --no-source-strip and --for-posting as for --png. On a deck it
                            copies one slide or page, at its size as --png draws it.
  pdf <file|folder>… -o <out.pdf>
                            Save the diagrams as one vector PDF, one per page, each with its
       [--order <how>]      heading and key; a deck prints a page per slide at its page size,
       [--page <size>]      starting on the first slide. --order: given (default; a folder's
       [--title "…"]        files by name), name or title. --page: fit (default, each page the
       [--contents]         diagram's size), letter, a4 or slide; a fixed size scales the
       [--builds]           drawing to fit. --title names the PDF. --contents adds a contents
       [--notes]            page first. --builds prints a page per build step. --notes prints
       [--states]           notes pages: each slide above its say lines (Letter, or A4 with
                            --page a4). --states prints a page per emphasis state. Each file's
                            source is attached (--no-source leaves it out). Stops on a file
                            with errors.
  pptx <deck.draft> -o <out.pptx>
                            Save a deck as a PowerPoint file that Keynote and PowerPoint edit:
                            titles and text as text boxes, each diagram, stat, quote, table and
                            image as a picture at twice the page size, say lines as notes.
  compare <before> <after>  Print one file holding both versions, with + - ~ change marks.
                            Diagrams only: not slide, deck or page files.
       [--write <file>]     Save it instead of printing it.
       [--svg]              Print it as an SVG drawing instead.
       [--png <out.png>]    Save it as a PNG instead; --scale as for inspect.
  vary <file>               Try layout variants, measure each one and rank them against the
       [--out <folder>]     file as it is. Writes contact-sheet.png, v0.png (current), v1.png …
       [--limit N]          and variants.json to <name>.vary/ beside the file (or --out), and
       [--json]             prints a table; --json prints variants.json instead. Keeps the
                            best 4 that differ unless --limit is given (1 to 12). The
                            warnings column counts what check --metrics prints, with --fit.
                            Diagrams only: not slide, deck or page files.
       [--try key=a,b]      Try exactly these values, in order; a second --try makes a grid
                            (12 at most). --try key alone uses the viewer Compare's steps.
                            Keys: engine, direction, layout engine and routing settings.
       [--grid]             Try layered, compound-flow, flow (and tree) reading right, down.
       [--scope <group>]    Vary that group's layout line instead of the root's.
       [--fit <shape>]      Aim for a shape: wide, slide, square, page or tall. Changes what
                            is tried and what ranks first.
       [--prefer <goal>]    Break ties toward fewer-crossings (default), compact or stable
                            (least movement from the current drawing).
       [--from <id>]        Search around a variant of the last run: its other direction,
                            ordering, folding, gap steps and router settings.
       [--budget <time>]    Stop trying new variants after this long (60s, 2m) and rank the
                            ones found. Each variant prints a line to stderr as it finishes.
                            A lanes root stays as v0; --grid and --try engine try engines.
  vary <file> --apply <id>  Write variant <id> from the last run (or best) into the file,
                            print the lines it changed, then check the file.
  set <file> <id> key=value…  Change a declaration: label="…" replaces its label, color=teal
                            sets an attribute, color= removes it. <id> may be node.x,
                            group.x or edge.x when a bare id is ambiguous.
  rm <file> <id>…           Remove nodes, groups or edges, with their edges, refinements and
                            state mentions; a group's members move to its container.
  mv <file> <old> <new>     Rename an id everywhere it is used.
                            set, rm and mv rewrite the file through the formatter, then check it.
  url <file[#page]> [--png] Print an image URL that draws the file on the hosted render
       [--base <url>]       service: SVG, or PNG with --png. The URL holds the source.
                            --base points it at another server, such as a local one.
  extract <image>           Print the .draft source embedded in a PNG, SVG or PDF export.
       [--write <file>]     Save it instead of printing it.
  report <file>             Hide the words and open the file on draftably.dev/report, to mark
       [--no-open]          what is drawn badly and send it. The hidden copy travels after
                            the # of the link, which reaches no server. --no-open prints
                            only the link on stdout (the sentence goes to stderr).
       [--mark <id>]        Box a node, edge or group, named by your own id, in the report.
                            Repeat it for more. An id the file does not draw exits 2.
       [--keep-ids]         Send your ids as written. Off by default: ids can hold private
                            words, and some bugs need the real ids to show.
  report <file> --dry       Print the file with its words hidden, as a report would send it,
       [--write <file>]     on stdout; whether hiding them changed the layout, and the layout
       [--json]             it was checked with, go to stderr. --write saves the copy to a
                            file. --json prints one object: { source, layout: { state, moved,
                            checkedWith, path }, ids, marks, drawn }. ids maps each of your
                            ids to the one it became; it is printed here and never sent.
                            report exits 2 on an option it does not know.
                            Guide: https://draftably.dev/docs/report-a-diagram
  report <file> --send      Hide the words and send the file to draftably as a bad drawing.
       [-m "<note>"]        -m adds a note. If hiding the words changed the layout, the CLI
       [--as-is]            asks what to send; off a terminal it cancels unless --as-is sends
       [--original]         the hidden copy or --original sends your own text. It prints
       [--json]             Sent: <id>, the report's ID (--json prints { "id": … }).
                            DRAFTABLY_API sets the server (default https://draftably.dev).
  reports list              Triage diagram reports as an admin, with no MCP connection: each
       [--state <s>]        subcommand calls the report tool of the same name on the server
       [--cause <id>]       over HTTP with an admin API key (dft_…) from DRAFTABLY_API_KEY
       [--limit N]          or --key. DRAFTABLY_API or --api sets the server (default
       [--json]             https://draftably.dev). list prints the newest reports (50 unless
                            --limit) with their causes; --json prints the tool's JSON.
  reports show <id>         Print one report as JSON: causes, source, marks, note, the app that
       [--png <file>]       made it, and the ids drawn elsewhere. --png saves the picture.
  reports group <id>…       Add a cause to reports: --title "…" makes a new cause, --cause <id>
       --title "…"          uses one. A report keeps its causes and may be in several.
       | --cause <id>
  reports link <cause> <url>  Record a cause's GitHub issue (an https URL).
  reports state <id> <state>  Set a report new, grouped, fixed or wontfix; --cause <id> <state>
       [--cause <id>]       sets a cause and its reports. A report is fixed only when all its
                            causes are.
  open [file|folder]        Edit diagrams in the viewer; saves go back to the file.
       [--port N]           Without a file, start on a picker for the folder's diagrams,
                            a new diagram, or an example. --no-open skips the browser.
                            Uses the first free port from 5180 unless --port is given;
                            --port 0 picks any free port. The Viewer line has the URL.
       [--replace]          Without --port, a viewer already serving the folder is reused;
       [--status]           --replace stops it and starts this version. --status lists the
                            running viewers: URL, folder, version and pid. A viewer stops
                            after 2 hours with no open tab, or when its folder is deleted.
  docs [topic]              Print the language guide (DSL.md) for this version: its contents,
                            the sections whose heading matches topic (docs legend, docs
                            count), or all of it with docs all.
  icons <word> [--limit N]  Print icon names for icon= that match word, best first: Lucide
                            names (bare) and names from any installed @iconify-json/<set>
                            package (prefix:name). N defaults to 30.
  skill install             Install the agent skill for writing .draft files into
       [--global]           ./.claude/skills/draftably, or ~/.claude/skills with --global.
       [--dir <folder>]     --dir picks another skills folder (e.g. .agents/skills);
       [--force]            --force replaces an existing copy.
  skill print               Print the skill's SKILL.md.
  --version                 Print the installed version.

Any command with --help prints its own part of this text. Once a day the CLI checks npm for a
newer version and notes it on stderr; set DRAFTABLY_NO_UPDATE_CHECK=1 to skip that.
`;

/** The usage lines for `command`, or all of them. */
export function usage(command?: string) {
  const blocks = USAGE.split(/\n(?= {2}[a-z])/).filter(b => b.startsWith(`  ${command} `));
  return blocks.length ? `Usage:\n${blocks.join('\n')}` : USAGE;
}

const describe = (d: Diagnostic) =>
  `${d.level.padEnd(7)} ${d.line ? `line ${d.line}: ` : ''}${d.message}${d.level === 'warning' ? ` [${d.code}]` : ''}`;

/** `check --hints`: one row per refinement target, then objects pushed by them. */
function hintTable({ rows, pushed }: Awaited<ReturnType<typeof hintMoves>>) {
  if (!rows.length) return 'No refinements.';
  const xy = (p: { x: number; y: number }) => `${Math.round(p.x)},${Math.round(p.y)}`;
  const table = [
    ['id', 'refinement', 'raw x,y', 'final x,y', 'delta'],
    ...rows.map(r => [r.id, `${r.hint} line ${r.line}`, xy(r.raw), xy(r.final), `${r.delta}px`]),
  ];
  const widths = table[0].map((_, i) => Math.max(...table.map(row => row[i].length)));
  const lines = table.map(row =>
    row
      .map((c, i) => c.padEnd(widths[i]))
      .join('  ')
      .trimEnd(),
  );
  if (pushed.length)
    lines.push(`Also moved by refinements: ${pushed.map(p => `${p.id} ${p.delta}px`).join(', ')}.`);
  return lines.join('\n');
}

/** A file's source; a PNG, SVG or PDF export gives the source embedded in it. */
async function read(file: string | undefined) {
  if (!file) throw new UsageError('A .draft file is required.');
  const pdf = /^(.*\.pdf)(?:#(.+))?$/i.exec(file);
  if (pdf) {
    const sources = await pdfSources(pdf[1]),
      picked = pdf[2] ? sources.filter(s => s.name === pdf[2]) : sources;
    if (picked.length === 1) return picked[0].source;
    throw Error(
      picked.length
        ? `${pdf[1]} holds ${sources.length} diagrams; name one as ${pdf[1]}#<name>: ${sources.map(s => s.name).join(', ')}.`
        : `${pdf[1]} has no diagram ${pdf[2]}. It holds: ${sources.map(s => s.name).join(', ')}.`,
    );
  }
  if (!isImageName(file)) return fs.readFileSync(path.resolve(file), 'utf8');
  const bytes = fs.readFileSync(path.resolve(file));
  // A host that drops PNG metadata keeps the pixels: read the strip below the drawing.
  const source = (await readImageSource(bytes)) ?? (await readStripSource(bytes));
  if (source === null)
    throw Error(
      `${file} has no embedded draftably source. It was exported with --no-source, by another tool, or resized or recompressed by a host. Export with --for-posting for a picture that opens after that.`,
    );
  return source;
}

/** The diagrams `pdf` and `pptx` print: files, folders of them, and the source in an export. */
async function printInputs(targets: string[]): Promise<PdfInput[]> {
  const { pdfInputs } = await import('./pdf'),
    inputs = targets.map(async f => {
      if (!isImageName(f) && !/\.pdf(#|$)/i.test(f)) return pdfInputs([f]);
      // The source is attached to the new file, so it takes a .draft name.
      const name = f.replace(/^.*\.pdf#/i, '').replace(/(\.draft)?\.\w+$/i, '') + '.draft';
      return { name, source: await read(f) };
    });
  return (await Promise.all(inputs)).flat();
}

/** The source in an image's pixel strip, or null when it has none or is not an image this reads. */
async function readStripSource(bytes: Uint8Array) {
  const { readImagePixels } = await import('./image-pixels');
  const { decodeStrip } = await import('../model/strip');
  const pixels = await readImagePixels(bytes);
  return pixels ? (await decodeStrip(pixels)).source : null;
}

class UsageError extends Error {}
/** An option the command does not have: exits 2, with the closest known one named. */
class UnknownOption extends UsageError {}

/** Refuse any option in `args` that is not in `known`. Options in `valued` take the next word. */
function rejectUnknown(args: string[], known: string[], valued: string[]) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (valued.includes(a)) i++;
    else if (a.startsWith('-') && !known.includes(a)) {
      const near = (x: string) => editDistance(a, x),
        best = known.reduce((m, x) => (near(x) < near(m) ? x : m));
      throw new UnknownOption(
        `Unknown option ${a}.${near(best) <= Math.max(2, a.length / 3) ? ` Did you mean ${best}?` : ''}`,
      );
    }
  }
}

function editDistance(a: string, b: string) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/**
 * Refuse a command that rewrites its input when the input is an export. `read` gives the source
 * inside a PNG, SVG or PDF, and writing that text back would destroy the file.
 */
function refuseExport(command: string, file: string) {
  if (/\.pdf(#|$)/i.test(file) || isImageName(file))
    throw new UsageError(
      `${command} rewrites a .draft file, and ${file} is an export. Run draftably extract ${file} --write <name>.draft, then edit that.`,
    );
}

/**
 * Whether `file` is a `.draft` file on disk, the only input whose `src=` lines read files. The
 * test is on the path `read` opens and its kind, not on the label: a PDF's source is named
 * `x.pdf#name.draft`, and that label ends in `.draft` too.
 */
function draftOnDisk(file: string) {
  if (/\.pdf(#|$)/i.test(file) || isImageName(file) || !/\.draft$/i.test(file)) return false;
  return !!fs.statSync(path.resolve(file), { throwIfNoEntry: false })?.isFile();
}

/**
 * The files `source`'s `src=` code nodes name, read from beside `file`. They must stay inside the
 * file's git root, or its folder outside a repository, as the viewer requires. Only a `.draft`
 * file reads them: a source embedded in a PNG, SVG or PDF may come from anyone, and an export
 * already carries its code inline.
 */
function codeFiles(file: string, source: string) {
  if (!draftOnDisk(file)) return undefined;
  const draft = path.resolve(file);
  const root = gitRoot(path.dirname(draft));
  return readCodeFiles(source, draft, root, cliRootName(root));
}

/**
 * The files `source`'s slide `image` lines name, by the same rule: only a `.draft` file reads
 * them, never a source embedded in an exported image.
 */
function imageFiles(file: string, source: string) {
  if (!draftOnDisk(file)) return undefined;
  const draft = path.resolve(file);
  const root = gitRoot(path.dirname(draft));
  return readImageFiles(source, draft, root, cliRootName(root));
}

/** The sources attached to a PDF export; throws when it has none. */
async function pdfSources(file: string) {
  const { readPdfSources } = await import('./pdf');
  const sources = await readPdfSources(fs.readFileSync(path.resolve(file)));
  if (!sources.length)
    throw Error(
      `${file} has no embedded draftably source. It was exported with --no-source or by another tool.`,
    );
  return sources;
}

/** Every value given for a repeatable option, such as `--try a --try b`. */
function options(args: string[], name: string) {
  return args.flatMap((a, i) => {
    if (a !== name) return [];
    const value = args[i + 1];
    if (!value || value.startsWith('--')) throw new UsageError(`${name} needs a value.`);
    return [value];
  });
}

/** The value after `name` in `args`, if the option is given. */
function option(args: string[], name: string) {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (!value || value.startsWith('--')) throw new UsageError(`${name} needs a value.`);
  return value;
}

/** `--budget 90s`, `2m` or `5000ms` in milliseconds; a bare number is seconds. */
function parseBudget(value: string | undefined) {
  if (value === undefined) return undefined;
  const m = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(value);
  if (!m) throw new UsageError('--budget must be a time such as 60s, 2m or 5000ms.');
  return Number(m[1]) * { ms: 1, s: 1000, m: 60_000 }[m[2] ?? 's']!;
}

/** `--fit <shape>`, checked. */
function fitOption(args: string[]) {
  const fit = option(args, '--fit');
  if (fit !== undefined && !(fit in FITS))
    throw new UsageError(`--fit must be ${Object.keys(FITS).join(', ')}.`);
  return fit as Fit | undefined;
}

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What `vary` reads besides the source: the same `src=` code and link notes as `check`. */
async function checkContext(file: string, source: string) {
  const files = codeFiles(file, source);
  return { files, fileNotes: linkNotes(await compile(source, files), file) };
}

/** One line of what `vary` measures: size and aspect, crossings, bends, line length, warnings. */
const metricsLine = (m: Omit<Metrics, 'moved'>) =>
  `Metrics: ${m.width}×${m.height} (aspect ${(m.width / m.height).toFixed(2)}), ${counted(m.crossings, 'crossing')}, ${counted(m.bends, 'bend')}, ${m.length}px of lines, ${counted(m.warnings, 'warning')}.`;

/** The document in emphasis state `id`, or as it is without one. */
function drawnState(doc: Diagram, id: string | undefined) {
  if (id === undefined) return doc;
  const ids = doc.appearance.states?.map(s => s.id) ?? [];
  if (!ids.includes(id))
    throw new UsageError(
      ids.length ? `No state ${id}. States: ${ids.join(', ')}.` : 'The file has no state lines.',
    );
  return withState(doc, id);
}

/**
 * Save `svg` as a PNG when `--png` is given, with `source` in it; true if it was. A slide draws
 * at its page size and without the pixel strip, which would change the page's height.
 */
async function maybePng(
  svg: () => string | Promise<string>,
  args: string[],
  source?: string,
  slide = false,
  /** A print page: the PNG's resolution is `--dpi`, 150 unless set. */
  print?: { w: number; h: number },
) {
  const out = option(args, '--png');
  if (!out) return false;
  const drawing = await svg(),
    scale = pngScale(args, drawing, slide, print);
  const { writePng } = await import('./png');
  const strip = stripFor(args, slide, source);
  const { w, h } = await writePng(drawing, out, scale, source, strip);
  console.log(`Wrote ${out} (${w}×${h}).`);
  return true;
}

/** The source strip `args` ask for: none, the faint one, or `posting`, the one hosts leave readable. */
function stripFor(args: string[], slide: boolean, source: string | undefined) {
  const off = args.includes('--no-source-strip');
  if (!args.includes('--for-posting')) return !slide && !off;
  if (slide)
    throw new UsageError(
      '--for-posting adds a band below a diagram; a slide or page keeps its own size.',
    );
  if (off || source === undefined)
    throw new UsageError(
      '--for-posting carries the source in the picture. Leave out --no-source and --no-source-strip.',
    );
  return 'posting';
}

/**
 * The PNG scale `args` ask for: `--scale` (2, or 1 on a slide), or `--dpi` on a print page,
 * lowered so the image is at most `--max-width` pixels wide.
 */
function pngScale(
  args: string[],
  drawing: string,
  slide: boolean,
  print?: { w: number; h: number },
) {
  const dpi = option(args, '--dpi');
  if (dpi !== undefined && !print)
    throw new UsageError(
      '--dpi sets the resolution of a print page (page a1, page a4); this page is in pixels, so use --scale.',
    );
  let scale = print
    ? printScale(Number(dpi ?? 150), print)
    : Number(option(args, '--scale') ?? (slide ? 1 : 2));
  if (!print && !(scale > 0 && scale <= 8)) throw new UsageError('--scale must be from 0 to 8.');
  const maxWidth = option(args, '--max-width');
  if (maxWidth !== undefined && !(Number(maxWidth) >= 1))
    throw new UsageError('--max-width must be a number of pixels.');
  if (maxWidth !== undefined) scale = Math.min(scale, Number(maxWidth) / svgSize(drawing).w);
  return scale;
}

/** Refuse a slide, deck or page file for a command that reads one diagram. */
function diagramOnly(command: string, file: string, source: string) {
  if (hasSlides(readSource(source)))
    throw new UsageError(
      `${command} reads diagram files, and ${file} has slides or pages. Draw a slide with draftably inspect ${file}#<slide> --png.`,
    );
}

/** Most pixels a print page's PNG may hold: an A0 poster at 150 dpi is 35 million. */
const MAX_PRINT_PIXELS = 60_000_000;

/** The PNG scale of a print page `w` by `h` mm at `dpi`, refused past `MAX_PRINT_PIXELS`. */
function printScale(dpi: number, page: { w: number; h: number }) {
  if (!(dpi >= 36 && dpi <= 1200)) throw new UsageError('--dpi must be from 36 to 1200.');
  const px = (mm: number) => Math.ceil((mm / 25.4) * dpi),
    pixels = px(page.w) * px(page.h);
  if (pixels > MAX_PRINT_PIXELS) {
    const most = Math.floor(Math.sqrt(MAX_PRINT_PIXELS / ((page.w / 25.4) * (page.h / 25.4))));
    throw new UsageError(
      `--dpi ${dpi} on a ${Math.round(page.w)}×${Math.round(page.h)} mm page makes ${px(page.w)}×${px(page.h)} px (${(pixels / 1e6).toFixed(1)} million); the limit is ${MAX_PRINT_PIXELS / 1e6} million. Use --dpi ${most} or less, or print the PDF.`,
    );
  }
  return dpi / 96;
}

/** Check one file and print its notes, each prefixed by `tag`; 1 if it has errors. */
/** `check --metrics`: what to measure, and the image shape to hold it to. */
interface MetricsOption {
  fit?: Fit;
}

async function checkFile(
  file: string,
  tag: string,
  hints: boolean,
  quiet: boolean,
  metrics?: MetricsOption,
) {
  const source = await read(file);
  // Decided from the source, so a slide exported as SVG or PNG reads back as a deck.
  if (hasSlides(readSource(source))) return checkDeck(file, source, tag, quiet);
  const files = codeFiles(file, source),
    scene = await compile(source, files),
    context = { files, fileNotes: linkNotes(scene, file), fit: metrics?.fit };
  // Measure only a file that compiles cleanly; errors come first.
  const drawn =
    metrics && !scene.diagnostics.some(d => d.level === 'error')
      ? await draw(source, context)
      : undefined;
  // `vary`'s warnings column counts `drawn.notes`, so these are the same list.
  const diagnostics = drawn
    ? [
        ...drawn.notes,
        ...(await directionNotes(source, drawn, context)),
        ...(await penaltyNotes(source, drawn, context)),
      ]
    : checkNotes(scene, context.fileNotes);
  const errors = diagnostics.filter(d => d.level === 'error'),
    warnings = diagnostics.filter(d => d.level === 'warning');
  for (const d of diagnostics) if (!quiet || d.level !== 'info') console.log(tag + describe(d));
  if (hints) console.log(hintTable(await hintMoves(source, scene)));
  if (drawn) console.log(tag + metricsLine({ ...drawn.metrics, warnings: warnings.length }));
  const nodes = scene.objects.filter(o => o.type === 'node').length;
  console.log(
    `${tag}${errors.length ? 'Problems' : warnings.length ? 'Warnings' : 'OK'}: ${counted(nodes, 'node')}, ${counted(scene.objects.length - nodes, 'group')}, ${counted(scene.edges.length, 'connection')}.`,
  );
  return errors.length ? 1 : 0;
}

/**
 * `check` on a file of slides: the deck's fit, each slide's arrangement and points, and its
 * diagram's notes.
 */
async function checkDeck(file: string, source: string, tag: string, quiet: boolean) {
  const deck = parseDeck(source, codeFiles(file, source), imageFiles(file, source)),
    laid = await layoutDeck(deck),
    diagnostics = deckNotes(deck, laid);
  const errors = diagnostics.filter(d => d.level === 'error'),
    warnings = diagnostics.filter(d => d.level === 'warning');
  for (const d of diagnostics) if (!quiet || d.level !== 'info') console.log(tag + describe(d));
  console.log(
    `${tag}${errors.length ? 'Problems' : warnings.length ? 'Warnings' : 'OK'}: ${deckSize(laid.slides)}.`,
  );
  return errors.length ? 1 : 0;
}

/** Everything `check` says about a laid-out deck. */
function deckNotes(deck: Deck, laid: DeckLayout) {
  const diagnostics: Diagnostic[] = [...laid.diagnostics];
  for (const slide of deck.slides)
    for (const b of slide.blocks)
      diagnostics.push(
        ...(b.kind === 'text'
          ? b.unsafe.map(href => schemeNote(href, b.line, [slide.id, b.id]))
          : b.kind === 'diagram'
            ? schemeNotes(b.model)
            : []),
      );
  diagnostics.push(...budgetNotes(deck, laid.slides), ...deckConflicts(laid));
  return diagnostics;
}

/** The errors `check` reports on a deck, without those that are only about its other pages. */
function pageErrors(deck: Deck, laid: DeckLayout, page: SlideLayout) {
  const partsOf = (l: SlideLayout) => [l, ...(l.panels ?? []).map(p => p.layout)],
    here = new Set(partsOf(page).map(l => l.slide.id)),
    other = laid.slides.flatMap(partsOf).filter(l => !here.has(l.slide.id)),
    others = new Set(other.map(l => l.slide.id)),
    theirs = new Set(other.flatMap(l => l.diagnostics));
  return deckNotes(deck, laid).filter(
    d =>
      d.level === 'error' &&
      !theirs.has(d) &&
      (d.ids.some(id => here.has(id)) || !d.ids.some(id => others.has(id))),
  );
}

/** `10 slides, 14 pages`: slides, and pages when build steps add some. */
function deckSize(slides: SlideLayout[]) {
  const pages = slides.reduce((n, l) => n + Math.max(1, l.steps.length), 0);
  if (slides[0]?.panels)
    return `${counted(slides.length, 'page')}, ${counted(
      slides.reduce((n, l) => n + l.panels!.length, 0),
      'panel',
    )}`;
  return (
    counted(slides.length, 'slide') + (pages > slides.length ? `, ${counted(pages, 'page')}` : '')
  );
}

/** `outline`: each slide's title, subtitle and speaker notes, from the same layout as the pictures. */
function outlineText(laid: Awaited<ReturnType<typeof layoutDeck>>) {
  const { deck } = laid,
    out = [`${deck.title ?? 'Untitled deck'} · ${deckSize(laid.slides)}`, ''];
  const words = (spans: { text: string }[]) => spans.map(x => x.text).join('');
  const entry = (l: SlideLayout, head: string, pad: string) => {
    const steps = l.steps.length ? `  (${counted(l.steps.length, 'step')})` : '';
    out.push(`${head}${l.name}: ${l.slide.title}${steps}`);
    if (l.slide.subtitle) out.push(`${pad}${l.slide.subtitle}`);
    if (l.slide.view) out.push(`${pad}shows: ${viewSummary(l.slide.view)}`);
    for (const b of l.slide.blocks)
      if (b.kind === 'stat')
        out.push(`${pad}stat: ${b.value}${b.delta ? ` (${b.delta})` : ''} ${b.label}`);
      else if (b.kind === 'quote')
        out.push(`${pad}quote: “${words(b.spans)}”${b.by ? ` — ${b.by}` : ''}`);
      else if (b.kind === 'table')
        out.push(
          `${pad}table: ${b.caption ? `${b.caption}, ` : ''}${counted(b.rows.length, 'row')} × ${counted(b.head.length, 'column')}`,
        );
      else if (b.kind === 'image' && b.qr)
        out.push(`${pad}qr: ${b.alt}${b.caption ? `, “${b.caption}”` : ''}`);
      else if (b.kind === 'image')
        out.push(
          `${pad}image: ${b.src}${b.alt ? ` (${b.alt})` : ''}${b.caption ? `, “${b.caption}”` : ''}`,
        );
    for (const say of l.slide.say) out.push(`${pad}say: ${say}`);
  };
  laid.slides.forEach((l, i) => {
    const n = `${String(i + 1).padStart(2)}. `;
    if (!l.panels) return entry(l, n, '    ');
    // A print page: its panels in source order, each with the column it starts in.
    out.push(`${n}page ${i + 1}`);
    for (const p of l.panels)
      entry(
        p.layout,
        `    - ${l.panels.length > 1 && laid.deck.page.columns ? `col ${p.column + 1}${p.span > 1 ? `-${p.column + p.span}` : ''} ` : ''}`,
        '      ',
      );
  });
  return out.join('\n');
}

/** What `inspect` prints for a slide: the page, the type it chose and each block's box. */
const slideGeometry = (l: SlideLayout): Record<string, unknown> => ({
  slide: l.name,
  title: l.slide.title,
  steps: l.steps.length,
  page: l.page,
  arrangement: l.arrangement,
  type: Object.fromEntries(Object.entries(l.type).map(([k, v]) => [k, Math.round(v * 100) / 100])),
  blocks: l.blocks.map(b => ({
    id: b.id,
    kind: b.kind,
    x: Math.round(b.x),
    y: Math.round(b.y),
    w: Math.round(b.w),
    h: Math.round(b.h),
  })),
  ...(l.panels
    ? {
        panels: l.panels.map(p => ({
          ...slideGeometry(p.layout),
          box: { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.w), h: Math.round(p.h) },
          column: p.column + 1,
          span: p.span,
        })),
      }
    : {}),
});

/** `file.draft#slide`: the file and the slide it names. */
function slideTarget(file: string | undefined) {
  const m = file ? /^(.*\.draft)#([^#]+)$/i.exec(file) : null;
  return m ? { path: m[1], slide: m[2] } : { path: file, slide: undefined };
}

export async function main(argv: string[]): Promise<number> {
  const [command, file, ...rest] = argv;
  if (['--version', '-v', 'version'].includes(command)) {
    console.log(cliVersion());
    return 0;
  }
  // Before anything runs: `open --help` must not start a server, `vary --help` is not a file.
  if (argv.includes('--help') || argv.includes('-h') || command === 'help') {
    console.log(usage(command === 'help' ? file : command));
    return 0;
  }
  const flag = (name: string) => rest.includes(name);
  // Icon sets installed in the working folder, or beside the file the command names.
  useInstalledIconSets(
    file && !file.startsWith('-') ? [process.cwd(), path.dirname(path.resolve(file))] : undefined,
  );
  /**
   * The source to embed in an exported image, unless `--no-source` is given, with each `src=`
   * code node's file inlined so the image opens again on its own.
   */
  const embed = (source: string, files = codeFiles(slideTarget(file).path!, source)) =>
    flag('--no-source') ? undefined : formatSource(inlineSources(source, files));
  const withSource = (svg: string, source: string, files?: CodeFiles) => {
    const kept = embed(source, files);
    return kept === undefined ? svg : embedSvgSource(svg, kept);
  };
  try {
    switch (command) {
      case 'import': {
        if (!file || file.startsWith('--'))
          throw new UsageError('import needs a foreign diagram file.');
        for (let i = 0; i < rest.length; i++) {
          if (rest[i] === '--accept-lossy') continue;
          if (rest[i] === '--from' || rest[i] === '--output') {
            if (!rest[i + 1] || rest[i + 1].startsWith('--'))
              throw new UsageError(`${rest[i]} needs a value.`);
            i++;
          } else throw new UsageError(`Unknown import option: ${rest[i]}`);
        }
        const { importFile } = await import('./import');
        return await importFile(
          file,
          {
            from: option(rest, '--from'),
            output: option(rest, '--output'),
            acceptLossy: flag('--accept-lossy'),
          },
          new URL('./main.js', import.meta.url),
        );
      }
      case 'migrate': {
        const args = [file, ...rest].filter((a): a is string => !!a);
        const unknown = args.find(
          a => a.startsWith('--') && !['--write', '--accept-lossy'].includes(a),
        );
        if (unknown) throw new UsageError(`Unknown migrate option: ${unknown}`);
        const patterns = args.filter(a => !a.startsWith('--'));
        if (!patterns.length) throw new UsageError('migrate needs Markdown files or a folder.');
        const { migrateFiles } = await import('./migrate');
        return await migrateFiles(
          patterns,
          { write: flag('--write'), acceptLossy: flag('--accept-lossy') },
          new URL('./main.js', import.meta.url),
        );
      }
      case 'check': {
        const args = [file, ...rest],
          files = args.filter(
            (a, i): a is string => !!a && !a.startsWith('--') && args[i - 1] !== '--fit',
          );
        if (!files.length) throw new UsageError('A .draft file is required.');
        const all = files.flatMap(f =>
          fs.statSync(path.resolve(f), { throwIfNoEntry: false })?.isDirectory()
            ? fs
                .readdirSync(path.resolve(f))
                .filter(n => n.endsWith('.draft'))
                .sort()
                .map(n => path.join(f, n))
            : [f],
        );
        // A PDF export checks each diagram it holds.
        for (let i = all.length - 1; i >= 0; i--)
          if (/\.pdf$/i.test(all[i]))
            all.splice(i, 1, ...(await pdfSources(all[i])).map(s => `${all[i]}#${s.name}`));
        if (!all.length) throw new UsageError(`No .draft files in ${files.join(', ')}.`);
        let failed = 0;
        for (const f of all) {
          // With several files each line names its file, so a loop can't mistake one for all.
          const tag = all.length > 1 || files[0] !== all[0] ? `${f}: ` : '';
          try {
            failed += await checkFile(
              f,
              tag,
              flag('--hints'),
              flag('--quiet'),
              flag('--metrics') ? { fit: fitOption(rest) } : undefined,
            );
          } catch (error) {
            if (!tag) throw error;
            const message = error instanceof Error ? error.message : String(error);
            console.log(`${tag}error   ${message}`);
            failed++;
          }
        }
        // On stderr, so a script reading the results is unaffected.
        for (const stale of staleSkills(process.cwd()))
          console.error(
            `note    The draftably skill in ${stale.path} differs from this version (${cliVersion()}).${addsNote(stale.adds)} Update it: ${stale.fix}`,
          );
        if (all.length > 1)
          console.log(
            `${failed ? `${failed} of ${all.length}` : `All ${all.length}`} files ${failed ? 'have errors' : 'passed'}.`,
          );
        return failed ? 1 : 0;
      }
      case 'format': {
        let source = await read(file);
        if (flag('--drop-stale')) {
          // Refinements that gave way past the warning, and stays the arrangement outgrew.
          const lines = staleLines(await compile(source));
          const all = source.split('\n');
          for (const n of [...lines].sort((a, b) => a - b))
            console.error(`Dropped line ${n}: ${all[n - 1].trim()}`);
          if (!lines.size) console.error('No stale refinements.');
          source = all.filter((_, i) => !lines.has(i + 1)).join('\n');
        }
        const formatted = formatSource(source);
        if (flag('--write')) {
          refuseExport('format --write', file!);
          fs.writeFileSync(path.resolve(file), formatted);
          console.log(`Formatted ${file}.`);
        } else process.stdout.write(formatted);
        return 0;
      }
      case 'inspect': {
        const target = slideTarget(file);
        const limit = option(rest, '--max-pages');
        const pixels = (flag: string) => {
          const raw = option(rest, flag);
          if (raw === undefined) return undefined;
          const n = Number(raw);
          if (!Number.isFinite(n) || n <= 0)
            throw new UsageError(flag + ' needs a positive pixel size.');
          return n;
        };
        const width = pixels('--at-width'),
          minText = pixels('--min-text');
        const trying = flag('--try-layouts');
        if (width !== undefined || trying)
          rejectUnknown(
            rest,
            ['--json', '--at-width', '--min-text', '--try-layouts'],
            ['--at-width', '--min-text'],
          );
        if (minText !== undefined && width === undefined)
          throw new UsageError('--min-text requires --at-width.');
        if (limit !== undefined) {
          rejectUnknown(rest, ['--json', '--max-pages'], ['--max-pages']);
          if (
            target.slide ||
            !/^\d+$/.test(limit) ||
            !Number.isSafeInteger(Number(limit)) ||
            Number(limit) < 1
          )
            throw new UsageError('--max-pages requires a whole document and a positive integer.');
        }
        if (target.slide || (file && hasSlides(readSource(await read(file))))) {
          const source = await read(target.path),
            path = target.path!;
          if (!hasSlides(readSource(source)))
            throw new UsageError(`${path} has no slides; inspect it without #${target.slide}.`);
          const code = codeFiles(path, source),
            images = imageFiles(path, source),
            parse = (draft: string) => parseDeck(draft, code, images);
          const deck = parse(source),
            laid = await layoutDeck(deck);
          if (
            trying &&
            (deck.slides.length !== 1 ||
              laid.slides[0].panels ||
              (target.slide && target.slide !== deck.slides[0].id))
          )
            throw new UsageError('--try-layouts requires one complete slide.');
          if (limit !== undefined) {
            if (deck.page.kind !== 'document')
              throw new UsageError('--max-pages requires a document.');
            console.log(
              JSON.stringify(pageReport(laid, Number(limit)), null, flag('--json') ? 0 : 2),
            );
            return 0;
          }
          const sheet = option(rest, '--sheet');
          if (sheet) {
            if (target.slide) throw new UsageError('--sheet draws every slide; leave out #slide.');
            const href = await exportHref('png', deckImages(deck));
            const { writePng } = await import('./png'),
              svg = deckSheetSvg(laid.slides, href),
              { w, h } = await writePng(svg, sheet, 0.25, embed(source), false);
            console.log(`Wrote ${sheet} (${w}×${h}, ${deckSize(laid.slides)}).`);
            return 0;
          }
          // A slide's export draws, and so decodes, only its own images and its panels'.
          const { layout, step } = pickLayout(laid, target.slide),
            href = await exportHref(option(rest, '--png') ? 'png' : 'svg', slideImages(layout)),
            draw = () => renderSlideSvg(layout, step, href),
            errors = pageErrors(deck, laid, layout);
          // The JSON report holds them; beside a drawing they go to stderr, so stdout stays whole.
          if (flag('--svg') || flag('--png') || flag('--clipboard'))
            for (const d of errors) console.error(describe(d));
          if (await maybePng(draw, rest, embed(source), true, deck.page.print)) return 0;
          if (flag('--clipboard')) {
            // The PNG takes `--png`'s image links: resvg draws no WebP. The SVG text keeps it.
            const png = renderSlideSvg(layout, step, await exportHref('png', slideImages(layout))),
              { copyToClipboard } = await import('./png'),
              scale = pngScale(rest, png, true, deck.page.print),
              { w, h } = await copyToClipboard(
                png,
                withSource(draw(), source),
                scale,
                embed(source),
                false,
              );
            console.log(`Copied ${layout.name} as a PNG (${w}×${h}) and SVG text.`);
            return 0;
          }
          if (flag('--svg')) process.stdout.write(withSource(draw(), source));
          else {
            const geometry = slideGeometry(layout);
            if (width !== undefined)
              geometry.readability = await readability(layout, step, width, minText);
            if (trying)
              geometry.fit = await tryLayouts(source, laid, parse, width ?? layout.page.w, minText);
            if (errors.length) geometry.errors = errors;
            console.log(JSON.stringify(geometry, null, flag('--json') ? 0 : 2));
            // The report is a verdict; a drawing of a slide that does not fit is still a drawing.
            return errors.length ? 1 : 0;
          }
          return 0;
        }
        if (trying) throw new UsageError('--try-layouts requires a slide.');
        if (width !== undefined) throw new UsageError('--at-width requires a slide or page.');
        if (limit !== undefined) throw new UsageError('--max-pages requires a document.');
        const source = await read(file),
          scene = await compile(source, codeFiles(file!, source)),
          doc = drawnState(projectScene(scene), option(rest, '--state')),
          opts = { href: svgHref(scene, file), states: flag('--states') };
        if (opts.states) {
          if (!doc.appearance.states?.length) throw new UsageError('The file has no state lines.');
          if (doc.appearance.compare)
            throw new UsageError('--states draws panels, and so does compare; use one at a time.');
        }
        if (flag('--clipboard')) {
          const scale = Number(option(rest, '--scale') ?? 2);
          if (!(scale > 0 && scale <= 8)) throw new UsageError('--scale must be from 0 to 8.');
          const { copyToClipboard } = await import('./png');
          const svg = renderSvg(doc, opts),
            { w, h } = await copyToClipboard(
              svg,
              withSource(svg, source),
              scale,
              embed(source),
              stripFor(rest, false, embed(source)),
            );
          console.log(`Copied the drawing as a PNG (${w}×${h}) and SVG text.`);
          return 0;
        }
        if (await maybePng(() => renderSvg(doc, opts), rest, embed(source))) return 0;
        if (flag('--svg')) process.stdout.write(withSource(renderSvg(doc, opts), source));
        else if (flag('--json') && flag('--hints')) {
          const geometry = canonicalGeometry(doc),
            { rows, pushed } = await hintMoves(source, scene);
          const raw = new Map([...rows, ...pushed].filter(r => r.delta).map(r => [r.id, r.raw]));
          for (const n of geometry.nodes)
            if (raw.has(n.id)) Object.assign(n, { raw: raw.get(n.id) });
          console.log(JSON.stringify(geometry));
        } else {
          const geometry = flag('--metrics')
            ? {
                ...canonicalGeometry(doc),
                metrics: (await draw(source, await checkContext(file!, source))).metrics,
              }
            : canonicalGeometry(doc);
          console.log(JSON.stringify(geometry, null, flag('--json') ? 0 : 2));
        }
        return 0;
      }
      case 'outline': {
        const source = await read(file);
        if (!hasSlides(readSource(source)))
          throw new UsageError(`${file} has no slide lines; outline reads a deck.`);
        console.log(
          outlineText(
            await layoutDeck(
              parseDeck(source, codeFiles(file!, source), imageFiles(file!, source)),
            ),
          ),
        );
        return 0;
      }
      case 'compare': {
        const first = await read(file),
          second = await read(rest[0]);
        diagramOnly('compare', file!, first);
        diagramOnly('compare', rest[0], second);
        const { merged, moved, reordered, unshown } = compareDetailed(first, second);
        // The merged source holds the second file's lines, which may come from a PDF or an image
        // and name any path. Only the files the first file's own source names are read into the
        // output, and only when it is a .draft on disk.
        const mine = codeFiles(file!, first);
        const doc = projectScene(await compile(merged, mine)),
          draw = async () => renderSvg(doc);
        const out = option(rest, '--write');
        // The size of the change goes to stderr, so stdout stays a clean file or drawing.
        const sizes = usedStatuses(doc)
          .filter(s => s.status !== 'context')
          .map(statusLabel)
          .concat(reordered ? ['message order changed'] : []);
        if (sizes.length || !unshown.length)
          console.error(sizes.length ? sizes.join(', ') + '.' : 'No changes.');
        if (unshown.length)
          console.error(
            `Changes with no old version to draw: ${unshown.join(', ')}. Both panels draw the new version.`,
          );
        if (moved.length)
          console.error(
            `Groups moved to another container: ${moved.join(', ')}. Both panels draw them where they are now.`,
          );
        // A picture leaves stderr behind, so panels carry the same list beside the older label.
        if (unshown.length && doc.appearance.compare)
          doc.appearance.compare.undrawn = unshown.join(', ');
        if (await maybePng(draw, rest, embed(merged, mine))) return 0;
        if (out) {
          fs.writeFileSync(path.resolve(out), merged);
          console.log(`Wrote ${out}.`);
        } else if (flag('--svg')) process.stdout.write(withSource(await draw(), merged, mine));
        else process.stdout.write(merged);
        return 0;
      }
      case 'vary': {
        const source = await read(file),
          out = option(rest, '--out'),
          pick = option(rest, '--apply');
        diagramOnly('vary', file!, source);
        const { applyVariant, runVary, savedVariant } = await import('./vary');
        const { FITS, parseTry } = await import('./variants');
        if (pick) {
          refuseExport('vary --apply', file!);
          const done = applyVariant(file!, source, pick, out);
          console.log(done.changes.length ? `Applied ${done.id}:\n${done.text}` : done.text);
          if (!done.changes.length) return 0;
          const next = fs.readFileSync(path.resolve(file!), 'utf8'),
            scene = await compile(next, codeFiles(file!, next)),
            notes = checkNotes(scene, linkNotes(scene, file!));
          for (const d of notes)
            if (!flag('--quiet') || d.level !== 'info') console.log(describe(d));
          const errors = notes.filter(d => d.level === 'error').length,
            warnings = notes.filter(d => d.level === 'warning').length;
          console.log(`Check: ${errors ? 'Problems' : warnings ? 'Warnings' : 'OK'}.`);
          return errors ? 1 : 0;
        }
        const limit = option(rest, '--limit'),
          axes = options(rest, '--try').map(parseTry);
        const fit = option(rest, '--fit'),
          prefer = option(rest, '--prefer'),
          from = option(rest, '--from');
        if ([axes.length > 0, flag('--grid'), !!from].filter(Boolean).length > 1)
          throw new UsageError('Use one of --try, --grid and --from.');
        if (fit !== undefined && !(fit in FITS))
          throw new UsageError(`--fit must be ${Object.keys(FITS).join(', ')}.`);
        if (prefer !== undefined && !['fewer-crossings', 'compact', 'stable'].includes(prefer))
          throw new UsageError('--prefer must be fewer-crossings, compact or stable.');
        if (
          limit !== undefined &&
          !(Number.isInteger(Number(limit)) && +limit >= 1 && +limit <= 12)
        )
          throw new UsageError('--limit must be a whole number from 1 to 12.');
        await runVary(file!, source, {
          check: await checkContext(file!, source),
          out,
          limit: limit === undefined ? undefined : Number(limit),
          json: flag('--json'),
          noSource: flag('--no-source'),
          axes,
          grid: flag('--grid'),
          scope: option(rest, '--scope'),
          fit: fit as keyof typeof FITS | undefined,
          budget: parseBudget(option(rest, '--budget')),
          prefer: prefer as 'fewer-crossings' | 'compact' | 'stable' | undefined,
          ...(from ? { from: savedVariant(file!, source, from, out) } : {}),
        });
        return 0;
      }
      case 'set':
      case 'rm':
      case 'mv': {
        if (!file) throw new UsageError(`${command} rewrites a .draft file.`);
        refuseExport(command, file);
        const { removeIds, renameId, setFields, slidesShowing } = await import('./edit');
        const source = await read(file),
          args = rest.filter(a => !a.startsWith('--'));
        // A model object leaves every slide that showed it: say which.
        const showed =
          command === 'rm' ? [...new Set(args.flatMap(id => slidesShowing(source, id)))] : [];
        let next: string;
        if (command === 'set') next = setFields(source, args[0] ?? '', args.slice(1));
        else if (command === 'rm') next = removeIds(source, args);
        else {
          if (args.length !== 2) throw new UsageError('mv takes the old id and the new one.');
          next = renameId(source, args[0], args[1]);
        }
        fs.writeFileSync(path.resolve(file), next);
        console.log(
          command === 'set'
            ? `Set ${args.slice(1).join(' ')} on ${args[0]}.`
            : command === 'rm'
              ? `Removed ${args.join(', ')} and every line that used ${args.length > 1 ? 'them' : 'it'}.${showed.length ? ` Slide${showed.length > 1 ? 's' : ''} ${showed.join(', ')} showed ${args.length > 1 ? 'them' : 'it'}.` : ''}`
              : `Renamed ${args[0]} to ${args[1]}.`,
        );
        return checkFile(file, '', false, flag('--quiet'));
      }
      case 'pdf': {
        const args = [file, ...rest].filter((a): a is string => !!a),
          out = option(args, '-o') ?? option(args, '--out'),
          order = option(args, '--order') ?? 'given',
          page = option(args, '--page') ?? 'fit';
        const { buildPdf, PDF_ORDERS, PDF_PAGES } = await import('./pdf');
        if (!out) throw new UsageError('pdf needs -o <out.pdf>.');
        if (!PDF_ORDERS.includes(order as never))
          throw new UsageError(`--order must be ${PDF_ORDERS.join(', ')}.`);
        if (!PDF_PAGES.includes(page as never))
          throw new UsageError(`--page must be ${PDF_PAGES.join(', ')}.`);
        const valued = new Set(['-o', '--out', '--order', '--page', '--title']),
          targets = args.filter((a, i) => !a.startsWith('-') && !valued.has(args[i - 1] ?? ''));
        if (!targets.length) throw new UsageError('pdf needs .draft files or a folder.');
        const inputs = await printInputs(targets);
        if (!inputs.length) throw new UsageError(`No .draft files in ${targets.join(', ')}.`);
        const { bytes, pages, held } = await buildPdf(inputs, {
          order: order as 'given',
          page: page as 'fit',
          title: option(args, '--title'),
          contents: args.includes('--contents'),
          builds: args.includes('--builds'),
          notes: args.includes('--notes'),
          states: args.includes('--states'),
          source: !args.includes('--no-source'),
        });
        fs.writeFileSync(path.resolve(out), bytes);
        console.log(
          `Wrote ${out} (${[`${pages} page${pages === 1 ? '' : 's'}`, ...held].join(', ')}).`,
        );
        return 0;
      }
      case 'pptx': {
        const out = option(rest, '-o') ?? option(rest, '--out');
        if (!file || !out) throw new UsageError('pptx needs a deck and -o <out.pptx>.');
        const { buildPptx } = await import('./pptx'),
          [input] = await printInputs([file]);
        if (!hasSlides(readSource(input.source)))
          throw new UsageError(`${file} has no slide lines; pptx reads a deck.`);
        const { bytes, slides } = await buildPptx(input);
        fs.writeFileSync(path.resolve(out), bytes);
        console.log(`Wrote ${out} (${slides} slide${slides === 1 ? '' : 's'}).`);
        return 0;
      }
      case 'url': {
        const { imageUrl, SERVICE_URL } = await import('../lib/render-url');
        const target = slideTarget(file),
          source = await read(target.path);
        if (target.slide && !hasSlides(readSource(source)))
          throw new UsageError(`${target.path} has no slides; give it without #${target.slide}.`);
        console.log(
          await imageUrl(
            source,
            flag('--png') ? 'png' : 'svg',
            option(rest, '--base') ?? SERVICE_URL,
            target.slide,
          ),
        );
        return 0;
      }
      case 'report': {
        rejectUnknown(
          argv.slice(1),
          [
            '--dry',
            '--send',
            '-m',
            '--message',
            '--as-is',
            '--original',
            '--no-open',
            '--json',
            '--write',
            '--keep-ids',
            '--mark',
          ],
          ['-m', '--message', '--write', '--mark'],
        );
        if (flag('--write') && !flag('--dry')) throw new UsageError('--write goes with --dry.');
        if (flag('--json') && !flag('--dry') && !flag('--send'))
          throw new UsageError('--json goes with --dry or --send.');
        if (!flag('--send') && (flag('-m') || flag('--message')))
          throw new UsageError('A note goes with --send. Without it, type the note on the page.');
        // Reports hold draftably source only; another tool's file goes through `import` first.
        if (/\.(mmd|mermaid|dot|gv|d2)$/i.test(file ?? ''))
          throw new UsageError(
            `${file} is not a draftably file. Run draftably import ${file} first, then report the .draft file.`,
          );
        const { report, reportIO } = await import('./report');
        const target = slideTarget(file),
          path = target.path!,
          source = await read(path);
        return await report(
          inlineSources(source, codeFiles(path, source)),
          {
            slide: target.slide,
            dry: flag('--dry'),
            send: flag('--send'),
            note: option(rest, '-m') ?? option(rest, '--message'),
            asIs: flag('--as-is'),
            original: flag('--original'),
            images: imageFiles(path, source),
            noOpen: flag('--no-open'),
            json: flag('--json'),
            write: option(rest, '--write'),
            keepIds: flag('--keep-ids'),
            mark: options(rest, '--mark'),
          },
          reportIO(),
        );
      }
      case 'reports': {
        const { parseReports, reports, REPORTS_VALUED } = await import('./reports');
        const { reportIO } = await import('./report');
        rejectUnknown(argv.slice(1), ['--json', ...REPORTS_VALUED], REPORTS_VALUED);
        const call = parseReports(argv.slice(1), name => option(argv.slice(1), name));
        if (typeof call === 'string') throw new UsageError(call);
        return await reports(call, reportIO());
      }
      case 'extract': {
        if (!file || !(isImageName(file) || /\.pdf(#|$)/i.test(file)))
          throw new UsageError('extract needs a .png, .jpg, .webp, .svg or .pdf file.');
        const source = await read(file),
          out = option(rest, '--write');
        if (out) {
          fs.writeFileSync(path.resolve(out), source);
          console.log(`Wrote ${out}.`);
        } else process.stdout.write(source);
        return 0;
      }
      case 'open': {
        const { openSession, runningViewers, servedAt, stopViewer, viewerUrl } =
          await import('./open');
        const args = [file, ...rest].filter((a): a is string => !!a);
        if (args.includes('--status')) {
          const viewers = runningViewers();
          if (!viewers.length) console.log('No viewers running.');
          for (const v of viewers)
            console.log(`${viewerUrl(v)}  ${v.root}  draftably ${v.version}  pid ${v.pid}`);
          return 0;
        }
        const at = args.indexOf('--port');
        const port = at >= 0 ? Number(args[at + 1]) : 5180;
        if (!Number.isInteger(port) || port < 0 || port > 65535)
          throw new UsageError('--port must be an integer from 0 to 65535.');
        let target = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port');
        // A PDF opens as a folder of its diagrams beside it, named after the PDF.
        if (target && /\.pdf$/i.test(target)) {
          const folder = target.replace(/\.pdf$/i, '');
          fs.mkdirSync(folder, { recursive: true });
          for (const { name, source } of await pdfSources(target)) {
            const draft = path.join(folder, name);
            if (fs.existsSync(draft) && fs.readFileSync(draft, 'utf8') !== source)
              throw Error(`${draft} already exists with other content. Move it, then open again.`);
            if (!fs.existsSync(draft)) fs.writeFileSync(draft, source);
          }
          console.log(`Wrote the diagrams in ${target} to ${folder}/.`);
          target = folder;
        }
        // An image opens through a .draft beside it, since the viewer saves edits to a file.
        if (target && isImageName(target)) {
          const source = await read(target),
            draft = target.replace(/\.\w+$/, '.draft');
          if (!fs.existsSync(draft)) {
            fs.writeFileSync(draft, source);
            console.log(`Wrote ${draft} from the source in ${target}.`);
          } else if (fs.readFileSync(draft, 'utf8') !== source)
            throw Error(
              `${draft} already exists with other content. Use extract --write to pick a new name.`,
            );
          target = draft;
        }
        // Reuse a viewer that already serves this folder; replace it only when asked.
        // An explicit --port asks for a new viewer there, so only an open without one reuses.
        const served = servedAt(path.resolve(target ?? '.')),
          same = at < 0 ? runningViewers().find(v => v.root === served.root) : undefined;
        if (same && args.includes('--replace')) {
          await stopViewer(same);
          console.log(`Stopped the viewer from draftably ${same.version} (pid ${same.pid}).`);
        } else if (same) {
          const url = viewerUrl(same, served.file);
          console.log(
            same.version === cliVersion()
              ? `A viewer already serves ${same.root}.\nViewer: ${url}`
              : `A viewer from draftably ${same.version} serves ${same.root}; this is ${cliVersion()}. Run open --replace to restart it.\nViewer: ${url}`,
          );
          if (!args.includes('--no-open') && process.platform === 'darwin') {
            const { spawn } = await import('node:child_process');
            spawn('open', [url], { stdio: 'ignore' });
          }
          return 0;
        }
        await openSession(path.resolve(target ?? '.'), {
          port,
          portGiven: at >= 0,
          launch: !args.includes('--no-open'),
        });
        return -1;
      }
      case 'icons': {
        if (!file || file.startsWith('--'))
          throw new UsageError('icons needs a word: icons database.');
        const at = rest.indexOf('--limit'),
          limit = at >= 0 ? Number(rest[at + 1]) : 30;
        if (!Number.isInteger(limit) || limit < 1)
          throw new UsageError('--limit needs a whole number above 0.');
        return await printIcons(file, limit);
      }
      case 'docs': {
        const { docs } = await import('./docs');
        console.log(docs(file).trimEnd());
        return 0;
      }
      case 'skill': {
        const { installSkill, skillSource } = await import('./skill');
        if (file === 'print') {
          process.stdout.write(fs.readFileSync(path.join(skillSource(), 'SKILL.md'), 'utf8'));
          return 0;
        }
        if (file !== 'install') throw new UsageError('Use skill install or skill print.');
        const at = rest.indexOf('--dir');
        const dir = at >= 0 ? rest[at + 1] : undefined;
        if (at >= 0 && (!dir || dir.startsWith('--')))
          throw new UsageError('--dir needs a folder.');
        const target = installSkill({
          cwd: process.cwd(),
          dir,
          global: flag('--global'),
          force: flag('--force'),
        });
        console.log(`Installed the draftably skill to ${target}.`);
        return 0;
      }
      default:
        console.log(USAGE);
        return command && command !== 'help' && command !== '--help' ? 2 : 0;
    }
  } catch (error) {
    if (error instanceof DslError) console.error(`error   ${error.message}`);
    else if (error instanceof UnknownOption) {
      console.error(error.message);
      return 2;
    } else if (error instanceof UsageError) console.error(error.message + '\n\n' + USAGE);
    else console.error(error instanceof Error ? error.message : error);
    return 1;
  }
}

// Tests import `main` and call it themselves.
if (!isMainThread && workerData?.kind === 'foreign-import') {
  void import('./import-worker').then(module => module.runImportWorker());
} else if (!process.env.VITEST) {
  updateNotice();
  void main(process.argv.slice(2)).then(code => {
    if (code >= 0) process.exitCode = code;
  });
}
