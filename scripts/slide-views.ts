/**
 * The product-scope proof of milestone 3 of the slides plan (docs/intent/slides): can every
 * example diagram be shown on 16:9 slides at readable type, as one slide or as views of a model?
 *
 * For each `examples/*.draft` it writes a deck to `tmp/slide-views/`: the diagram as the model and
 * one `show all` slide, and runs `draftably check` on it. A file that does not fit (`crowded-view`
 * or `overflow`) is shown as views instead: an overview with every top-level group collapsed,
 * then one slide per top-level group with `context=1`. A group slide that is still crowded and has
 * groups inside is split the same way, one level down, to at most five levels. It prints a
 * Markdown table: how many slides each file takes, and what still fails and why.
 *
 *   node scripts/slide-views.ts
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'tmp/slide-views');
fs.mkdirSync(out, { recursive: true });

interface Obj {
  id: string;
  type: 'node' | 'group';
  parent: string;
}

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
function check(file: string) {
  let text: string;
  try {
    text = execFileSync('node', ['scripts/draftably.mjs', 'check', file, '--quiet'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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
    else if (/^error|Error:/.test(line)) errors.push(line.trim());
  }
  return { crowded, errors };
}

function deck(m: ReturnType<typeof asModel>, slides: Slide[]) {
  return `${m.head}\n\n${m.model}\n\n${slides
    .map(x => `slide ${x.id} "${x.title.replace(/"/g, "'")}"\nshow ${x.show}`)
    .join('\n\n')}\n`;
}

const groupsIn = (m: ReturnType<typeof asModel>, parent: string) =>
  m.objects.filter(o => o.type === 'group' && o.parent === parent);

/** A group's slide split one level down: its inner groups collapsed, then one slide each. */
function split(m: ReturnType<typeof asModel>, s: Slide): Slide[] | undefined {
  const inner = groupsIn(m, s.group!);
  if (!inner.length || s.depth >= 5) return undefined;
  return [
    {
      ...s,
      show: `${s.group} collapse=${inner.map(g => g.id).join(',')} context=1`,
      group: undefined,
    },
    ...inner.map(g => ({
      id: `v_${g.id}`.replace(/[^\w-]/g, '_'),
      title: g.id,
      show: `${g.id} context=1`,
      group: g.id,
      depth: s.depth + 1,
    })),
  ];
}

interface Row {
  file: string;
  boxes: number;
  one: 'fits' | 'crowded' | 'error';
  slides?: number;
  failing: string[];
}

const rows: Row[] = [];
const files = fs
  .readdirSync(path.join(root, 'examples'))
  .filter(f => f.endsWith('.draft'))
  .sort();
for (const f of files) {
  const m = asModel(fs.readFileSync(path.join(root, 'examples', f), 'utf8')),
    name = f.replace(/\.draft$/, ''),
    boxes = m.objects.filter(o => o.type === 'node').length,
    file = path.join(out, `${name}.draft`);
  fs.writeFileSync(file, deck(m, [{ id: 'all', title: m.title, show: 'all', depth: 0 }]));
  const one = check(file);
  if (one.errors.length) {
    rows.push({ file: f, boxes, one: 'error', failing: [one.errors[0]] });
    continue;
  }
  if (!one.crowded.size) {
    rows.push({ file: f, boxes, one: 'fits', slides: 1, failing: [] });
    continue;
  }
  const top = groupsIn(m, 'root');
  if (!top.length) {
    rows.push({
      file: f,
      boxes,
      one: 'crowded',
      failing: [`no groups to split by: ${one.crowded.get('all')}`],
    });
    continue;
  }
  let slides: Slide[] = [
    {
      id: 'overview',
      title: `${m.title}: overview`,
      show: `all collapse=${top.map(g => g.id).join(',')}`,
      depth: 0,
    },
    ...top.map(g => ({
      id: `v_${g.id}`.replace(/[^\w-]/g, '_'),
      title: g.id,
      show: `${g.id} context=1`,
      group: g.id,
      depth: 1,
    })),
  ];
  const viewsFile = path.join(out, `${name}.views.draft`);
  let result = { crowded: new Map<string, string>(), errors: [] as string[] };
  for (let round = 0; round < 6; round++) {
    fs.writeFileSync(viewsFile, deck(m, slides));
    result = check(viewsFile);
    if (result.errors.length || !result.crowded.size) break;
    let changed = false;
    slides = slides.flatMap(s => {
      const parts = result.crowded.has(s.id) && s.group ? split(m, s) : undefined;
      if (parts) changed = true;
      return parts ?? [s];
    });
    if (!changed) break;
  }
  rows.push({
    file: f,
    boxes,
    one: 'crowded',
    slides: slides.length,
    failing: result.errors.length ? [result.errors[0]] : [...result.crowded.values()],
  });
}

const fit = rows.filter(r => r.one === 'fits'),
  views = rows.filter(r => r.one === 'crowded' && !r.failing.length),
  still = rows.filter(r => r.failing.length);
console.log('| Example | Nodes | One `show all` slide | Slides as views | Still fails |');
console.log('| --- | --- | --- | --- | --- |');
for (const r of rows)
  console.log(
    `| ${r.file} | ${r.boxes} | ${r.one} | ${r.one === 'fits' ? 1 : (r.slides ?? '—')} | ${r.failing.map(x => x.replace(/\|/g, '\\|')).join('<br>') || '—'} |`,
  );
console.log(
  `\n${rows.length} examples: ${fit.length} fit on one slide, ${views.length} pass as views, ${still.length} still fail.`,
);
if (views.length)
  console.log(
    `Views: ${views.map(r => `${r.file.replace(/\.draft$/, '')} ${r.slides}`).join(', ')}.`,
  );
