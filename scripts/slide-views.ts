/**
 * The product-scope proof of milestone 3 of the slides plan (docs/intent/slides): can every
 * example diagram be shown on 16:9 slides at readable type, as one slide or as views of a model?
 *
 * For each `examples/*.draft` it writes a deck to `tmp/slide-views/`: the diagram as the model and
 * one `show all` slide, and runs `draftably check` on it. A file that does not fit (`crowded-view`
 * or `overflow`) is shown as views instead: an overview with every top-level group collapsed,
 * then one slide per top-level group with `context=1`. A slide that is still crowded is split
 * again: a group slide with groups inside the same way, one level down; any other slide as its
 * `crowded-view` line says (`show it on N slides: \`show ...\` then \`show ...\``). A timeline or
 * lanes model draws whole, so it counts as "whole only", not as a view that fails. It prints a
 * Markdown table: how many slides each file takes, and what still fails and why.
 *
 *   node scripts/slide-views.ts                   the table at the shipped label floor
 *   node scripts/slide-views.ts --floor 18        the table with diagram labels down to 18 px
 *   node scripts/slide-views.ts --floors 24,20,18,16   one summary row per floor
 *
 * The floor is passed to the CLI as `DRAFTABLY_LABEL_FLOOR`, a measurement knob, not language.
 * The CLI takes an integer floor from 16 to 24 and ignores any other value.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'tmp/slide-views');
fs.mkdirSync(out, { recursive: true });

interface Obj {
  id: string;
  type: 'node' | 'group';
  parent: string;
}
type Source = ReturnType<typeof asModel>;

/** The example as a deck's head and model: `diagram` becomes `deck`; a subtitle goes. */
function asModel(source: string) {
  let title = 'Untitled';
  const head = ['page 16:9'],
    model: string[] = [],
    objects: Obj[] = [];
  for (const line of source.split('\n')) {
    const words = /^\s*[-+~.]?(\w[\w-]*)\s+([A-Za-z_][\w.-]*)?/.exec(line);
    const command = words?.[1];
    if (command === 'diagram') {
      title = /"([^"]*)"/.exec(line)?.[1] ?? title;
      head.unshift(`deck "${title}"`);
    } else if (command === 'subtitle') continue;
    else {
      if ((command === 'node' || command === 'group' || command === 'milestone') && words?.[2])
        objects.push({
          id: words[2],
          type: command === 'group' ? 'group' : 'node',
          parent: / in=([\w.-]+)/.exec(line)?.[1] ?? 'root',
        });
      model.push(line);
    }
  }
  return { title, head: head.join('\n'), model: model.join('\n'), objects };
}

interface Slide {
  id: string;
  title: string;
  show: string;
  /** The group it shows, to split again when it is crowded. */
  group?: string;
  depth: number;
}

/** `check` on a deck: the slides that are crowded, with the message, and any error. */
async function check(file: string, floor?: number) {
  let text: string;
  try {
    const r = await run('node', ['scripts/draftably.mjs', 'check', file, '--quiet'], {
      cwd: root,
      env: { ...process.env, ...(floor ? { DRAFTABLY_LABEL_FLOOR: String(floor) } : {}) },
    });
    text = r.stdout + r.stderr;
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    text = `${err.stdout ?? ''}${err.stderr ?? ''}`;
  }
  const crowded = new Map<string, string>(),
    errors: string[] = [];
  for (const line of text.split('\n')) {
    const slide = /Slide ([\w.-]+?)(?:~\d+)?:/.exec(line)?.[1];
    if (/\[(crowded-view|overflow)\]/.test(line) && slide && !crowded.has(slide))
      crowded.set(slide, line.replace(/^warning\s+(line \d+: )?/, ''));
    else if (/^error|Error:/.test(line)) errors.push(line.replace(/^error\s+/, '').trim());
  }
  // A check killed before its result line (out of memory, say) must not count as a fit.
  if (!/^(OK|Warnings|Problems): /m.test(text))
    errors.push(`check printed no result: ${text.trim().slice(-200)}`);
  return { crowded, errors };
}

function deck(m: Source, slides: Slide[]) {
  return `${m.head}\n\n${m.model}\n\n${slides
    .map(x => `slide ${x.id} "${x.title.replace(/"/g, "'")}"\nshow ${x.show}`)
    .join('\n\n')}\n`;
}

const groupsIn = (m: Source, parent: string) =>
  m.objects.filter(o => o.type === 'group' && o.parent === parent);
const slideId = (id: string) => `v_${id}`.replace(/[^\w-]/g, '_');

/** A crowded slide cut again: a group's inner groups, or the parts its `crowded-view` names. */
function split(m: Source, s: Slide, note: string): Slide[] | undefined {
  if (s.depth >= 5) return undefined;
  const inner = s.group ? groupsIn(m, s.group) : [];
  if (inner.length)
    return [
      {
        ...s,
        show: `${s.group} collapse=${inner.map(g => g.id).join(',')} context=1`,
        group: undefined,
      },
      ...inner.map(g => ({
        id: slideId(g.id),
        title: g.id,
        show: `${g.id} context=1`,
        group: g.id,
        depth: s.depth + 1,
      })),
    ];
  if (/drop context=/.test(note) && / context=\d/.test(s.show))
    return [{ ...s, show: s.show.replace(/ context=\d/, ''), depth: s.depth + 1 }];
  const parts = [...note.matchAll(/`show ([^`]+)`/g)].map(x => x[1]);
  if (!/show it on \d+ slides/.test(note) || parts.length < 2) return undefined;
  return parts.map((show, i) => ({
    id: `${s.id}_${i + 1}`,
    title: `${s.title} (${i + 1} of ${parts.length})`,
    show,
    depth: s.depth + 1,
  }));
}

interface Row {
  file: string;
  boxes: number;
  one: 'fits' | 'crowded' | 'error';
  /** A timeline or lanes model: it draws whole, so it has no views. */
  whole?: boolean;
  slides?: number;
  failing: string[];
}

async function sweepFile(f: string, floor?: number): Promise<Row> {
  const m = asModel(fs.readFileSync(path.join(root, 'examples', f), 'utf8')),
    name = `${f.replace(/\.draft$/, '')}${floor ? `@${floor}` : ''}`,
    boxes = m.objects.filter(o => o.type === 'node').length,
    file = path.join(out, `${name}.draft`);
  fs.writeFileSync(file, deck(m, [{ id: 'all', title: m.title, show: 'all', depth: 0 }]));
  const one = await check(file, floor);
  if (one.errors.length) return { file: f, boxes, one: 'error', failing: [one.errors[0]] };
  if (!one.crowded.size) return { file: f, boxes, one: 'fits', slides: 1, failing: [] };
  const top = groupsIn(m, 'root');
  let slides: Slide[] = top.length
    ? [
        {
          id: 'overview',
          title: `${m.title}: overview`,
          show: `all collapse=${top.map(g => g.id).join(',')}`,
          depth: 0,
        },
        ...top.map(g => ({
          id: slideId(g.id),
          title: g.id,
          show: `${g.id} context=1`,
          group: g.id,
          depth: 1,
        })),
      ]
    : (split(m, { id: 'all', title: m.title, show: 'all', depth: 0 }, one.crowded.get('all')!) ??
      []);
  if (!slides.length)
    return { file: f, boxes, one: 'crowded', failing: [`no split: ${one.crowded.get('all')}`] };
  const viewsFile = path.join(out, `${name}.views.draft`);
  let result = { crowded: new Map<string, string>(), errors: [] as string[] };
  for (let round = 0; round < 6; round++) {
    fs.writeFileSync(viewsFile, deck(m, slides));
    result = await check(viewsFile, floor);
    if (result.errors.length || !result.crowded.size) break;
    let changed = false;
    slides = slides.flatMap(s => {
      const note = result.crowded.get(s.id),
        parts = note ? split(m, s, note) : undefined;
      if (parts) changed = true;
      return parts ?? [s];
    });
    if (!changed) break;
  }
  if (result.errors.some(e => /draws whole/.test(e)))
    return { file: f, boxes, one: 'crowded', whole: true, failing: [] };
  return {
    file: f,
    boxes,
    one: 'crowded',
    slides: slides.length,
    failing: result.errors.length ? [result.errors[0]] : [...result.crowded.values()],
  };
}

async function sweep(floor?: number) {
  const files = fs
    .readdirSync(path.join(root, 'examples'))
    .filter(f => f.endsWith('.draft'))
    .sort();
  // A few files at a time: each check is its own process.
  const rows: Row[] = new Array(files.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < files.length) {
        const i = next++;
        rows[i] = await sweepFile(files[i], floor);
      }
    }),
  );
  return rows;
}

const counts = (rows: Row[]) => ({
  fit: rows.filter(r => r.one === 'fits'),
  views: rows.filter(r => r.one === 'crowded' && !r.whole && !r.failing.length),
  whole: rows.filter(r => r.whole),
  still: rows.filter(r => r.failing.length),
});
const bare = (r: Row) => r.file.replace(/\.draft$/, '');

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
/** A floor the CLI takes: an integer from 16 to 24. The CLI ignores any other, so refuse it here. */
const floorOf = (v: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 16 || n > 24)
    throw new Error(`A label floor is an integer from 16 to 24; got ${v}.`);
  return n;
};
const floors = arg('--floors');
if (floors) {
  console.log('| Label floor | Fit as one slide | As views | Whole only | Still fail |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const floor of floors.split(',').map(floorOf)) {
    const c = counts(await sweep(floor));
    console.log(
      `| ${floor} px | ${c.fit.length} | ${c.views.length} | ${c.whole.length} | ${c.still.length}: ${c.still.map(bare).join(', ') || '—'} |`,
    );
  }
} else {
  const floor = arg('--floor') ? floorOf(arg('--floor')!) : undefined,
    rows = await sweep(floor),
    c = counts(rows);
  console.log('| Example | Nodes | One `show all` slide | Slides as views | Still fails |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const r of rows)
    console.log(
      `| ${r.file} | ${r.boxes} | ${r.one} | ${r.whole ? 'whole only' : r.one === 'fits' ? 1 : (r.slides ?? '—')} | ${r.failing.map(x => x.replace(/\|/g, '\\|')).join('<br>') || '—'} |`,
    );
  console.log(
    `\n${rows.length} examples${floor ? ` at a ${floor} px label floor` : ''}: ${c.fit.length} fit on one slide, ${c.views.length} pass as views, ${c.whole.length} draw whole only, ${c.still.length} still fail.`,
  );
  if (c.views.length)
    console.log(`Views: ${c.views.map(r => `${bare(r)} ${r.slides}`).join(', ')}.`);
  if (c.whole.length) console.log(`Whole only: ${c.whole.map(bare).join(', ')}.`);
}
