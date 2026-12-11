import { parseDeck, isSection } from './slides';
import { bare, printSource, printStatement, readSource, type Statement } from './syntax';
import { statements } from './source-edits';
import { UnsupportedEdit } from './translate';
import type { CodeFiles } from '../model/code-src';

/** Lines a deck shares with every slide; a new one goes above the first slide. */
const SHARED = ['theme', 'theme-color', 'config'];

/**
 * One slide's diagram as a source of its own, so every editor tool works on it as on a diagram file.
 * `text` holds the statements its model is read from (`Slide.parts`): the deck's shared lines, the
 * lines its `show` lines draw, and its own lines. `splice` writes an edited `text` back into the
 * deck: a kept statement stays where it is, a changed one is rewritten in place, a removed one goes,
 * and a new one goes after the slide statement before it, or at the end of the slide. A shared
 * line goes above the first slide. The lines a `show` draws belong to the model, so an edit that
 * changes one is refused.
 */
export interface SlideSource {
  text: string;
  /** The file line of each statement in `text`, in order; 0 for a line a `show` draws. */
  lines: number[];
  splice(next: string): string;
}

type Origin = { s: Statement; kind: 'shared' | 'shown' | 'own'; at: number };

export function slideSource(file: string, id: string, files?: CodeFiles): SlideSource | null {
  const doc = readSource(file),
    slide = parseDeck(doc, files).slides.find(s => s.id === id);
  if (!slide) return null;
  // A statement's place in the file, by the line it was read from.
  const index = new Map<number, number>();
  doc.lines.forEach((l, i) => l.kind === 'statement' && index.set(l.line, i));
  const { shared, shown, own } = slide.parts,
    origins: Origin[] = [
      ...shared.map(s => ({ s, kind: 'shared' as const, at: index.get(s.line)! })),
      ...shown.map(s => ({ s, kind: 'shown' as const, at: -1 })),
      ...own.map(s => ({ s, kind: 'own' as const, at: index.get(s.line)! })),
    ];
  const text = printSource({ lines: origins.map(o => o.s) });
  const head = index.get(slide.line)!,
    heads = doc.lines.flatMap((l, i) =>
      l.kind === 'statement' && isSection(l.command) ? [i] : [],
    ),
    next = heads.find(i => i > head) ?? doc.lines.length;
  let end = next - 1;
  while (end > head && doc.lines[end].kind !== 'statement') end--;

  function splice(edited: string): string {
    const now = statements(readSource(edited)),
      pairs = match(
        origins.map(o => printStatement(o.s)),
        now.map(printStatement),
      );
    const out = doc.lines.slice(),
      drop = new Set<number>(),
      after = new Map<number, Statement[]>();
    const insert = (at: number, s: Statement) => after.set(at, [...(after.get(at) ?? []), s]);
    const refuse = (s: Statement): never => {
      throw new UnsupportedEdit(
        `${s.args[0]?.value === 'root' ? `The ${s.command} line` : (s.args[0]?.value ?? s.command)} comes from the model this slide shows. Change it above the first slide.`,
      );
    };
    let anchor = -1,
      i0 = 0,
      j0 = 0;
    for (const [i, j] of [...pairs, [origins.length, now.length] as [number, number]]) {
      // Between two kept statements: a changed statement is an old one with the same command and
      // first word; the other old ones were removed and the other new ones added.
      const gone = origins.slice(i0, i);
      for (const s of now.slice(j0, j)) {
        const k = gone.findIndex(g => g.s.command === s.command && same(g.s, s)),
          was = k >= 0 ? gone.splice(k, 1)[0] : undefined;
        if (was?.kind === 'shown') refuse(was.s);
        const line = written(s, id, was && (doc.lines[was.at] as Statement));
        if (was) {
          out[was.at] = line;
          if (was.kind === 'own') anchor = was.at;
        } else if (SHARED.includes(s.command))
          insert(shared.length ? index.get(shared.at(-1)!.line)! : heads[0] - 1, line);
        else insert(anchor >= 0 ? anchor : end, line);
      }
      for (const g of gone) {
        if (g.kind === 'shown') refuse(g.s);
        drop.add(g.at);
      }
      if (origins[i]?.kind === 'own') anchor = origins[i].at;
      i0 = i + 1;
      j0 = j + 1;
    }
    const lines = out.flatMap((l, i) => [...(drop.has(i) ? [] : [l]), ...(after.get(i) ?? [])]);
    return printSource({ lines: [...(after.get(-1) ?? []), ...lines] });
  }
  return { text, lines: origins.map(o => (o.kind === 'shown' ? 0 : o.s.line)), splice };
}

const same = (a: Statement, b: Statement) => (a.args[0]?.value ?? '') === (b.args[0]?.value ?? '');

/** The statement as the deck writes it: its root layout named for the slide, `config fit=` kept. */
function written(s: Statement, id: string, was?: Statement): Statement {
  if ((s.command === 'layout' || s.command === 'order') && s.args[0]?.value === 'root')
    return { ...s, args: [bare(`${id}.diagram`), ...s.args.slice(1)] };
  const fit = s.command === 'config' && was?.attrs.find(([k]) => k === 'fit');
  if (fit && !s.attrs.some(([k]) => k === 'fit')) return { ...s, attrs: [...s.attrs, fit] };
  return s;
}

/** Pairs of equal entries `[i, j]`, in order: a longest common subsequence. */
function match(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length,
    m = b.length,
    t = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < n && j < m;)
    if (a[i] === b[j]) out.push([i++, j++]);
    else if (t[i + 1][j] >= t[i][j + 1]) i++;
    else j++;
  return out;
}
