/**
 * Canvas text that is not a shape, container or connection: the title and subtitle, notes, legend
 * rows and sequence phase labels. Each has a text id (`@title`, `@note:0`, `@legend:1`,
 * `@phase:review`) that the canvas, the Inspector and the inline editor share. The id is never a
 * valid object id, so it never enters the object selection.
 */
import { createSignal, batch } from 'solid-js';
import type { LegendLine, Shade } from '../../model/appearance';
import type { Diagram } from '../../model/types';

export type TextKind = 'title' | 'subtitle' | 'note' | 'footnote' | 'legend' | 'phase';

export const textId = (kind: TextKind, key: string | number = '') =>
  key === '' ? `@${kind}` : `@${kind}:${key}`;

/** The kind and key of a text id; undefined for an object id. */
export function parseTextId(id: string | null | undefined) {
  const m = id?.match(/^@(title|subtitle|note|footnote|legend|phase)(?::(.+))?$/);
  return m ? { kind: m[1] as TextKind, key: m[2] ?? '' } : undefined;
}

/** What the Inspector, undo steps and the editor call each kind. */
export const TEXT_NAMES: Record<TextKind, string> = {
  title: 'title',
  subtitle: 'subtitle',
  note: 'note',
  footnote: 'footnote',
  legend: 'legend row',
  phase: 'phase label',
};

/** The text's current words, or undefined when the id names nothing in `d`. */
export function textValue(d: Diagram, id: string): string | undefined {
  const t = parseTextId(id);
  if (!t) return;
  if (t.kind === 'title' || t.kind === 'subtitle') return d.appearance.heading?.[t.kind] ?? '';
  if (t.kind === 'note') return d.appearance.notes?.[Number(t.key)]?.text;
  if (t.kind === 'footnote') return d.appearance.footnotes?.[Number(t.key)]?.text;
  if (t.kind === 'legend') return d.appearance.legend?.[Number(t.key)]?.label;
  return d.layout.sequence?.phases.find(p => p.id === t.key)?.label;
}

/**
 * Where a note, footnote or legend row stands in its list: the rows above it, the row, the count,
 * and whether the next row is the same in every field. The id is an index, so a save checks with
 * `rowMoved` that it still names this row.
 */
export function textRows(d: Diagram, id: string): string | undefined {
  const t = parseTextId(id);
  if (!t || !['note', 'footnote', 'legend'].includes(t.kind)) return;
  const list =
      (t.kind === 'note'
        ? d.appearance.notes
        : t.kind === 'footnote'
          ? d.appearance.footnotes
          : d.appearance.legend) ?? [],
    i = Number(t.key),
    // The label is left out: the save compares it with the value the edit started from.
    { label: _label, text: _text, ...rest } = (list[i] ?? {}) as { label?: string; text?: string };
  return JSON.stringify({
    above: JSON.stringify(list.slice(0, i)),
    row: JSON.stringify(rest),
    count: list.length,
    twin: i + 1 < list.length && JSON.stringify(list[i + 1]) === JSON.stringify(list[i]),
  });
}

/**
 * Whether the row a text id named at `opened` may be another row now: a row above it or the row
 * itself changed, or the count changed while the next row was its exact twin, then or now (a row
 * removed or copied next to its twin reads the same as its twin).
 */
export function rowMoved(opened: string | undefined, now: string | undefined) {
  if (opened === now) return false;
  if (!opened || !now) return true;
  const a = JSON.parse(opened),
    b = JSON.parse(now);
  return a.above !== b.above || a.row !== b.row || (a.count !== b.count && (a.twin || b.twin));
}

/**
 * Write `value` to the text `id` names. An empty note or legend row is removed; a phase keeps its
 * old label, since a phase needs one.
 */
export function setTextValue(d: Diagram, id: string, value: string) {
  const t = parseTextId(id);
  if (!t) return;
  if (t.kind === 'title' || t.kind === 'subtitle') {
    const heading = (d.appearance.heading ??= {});
    if (value) heading[t.kind] = value;
    else delete heading[t.kind];
    if (t.kind === 'title') d.title = value;
  } else if (t.kind !== 'phase') {
    const list =
        t.kind === 'note'
          ? d.appearance.notes
          : t.kind === 'footnote'
            ? d.appearance.footnotes
            : d.appearance.legend,
      i = Number(t.key);
    if (!list?.[i]) return;
    if (!value) list.splice(i, 1);
    else if (t.kind === 'legend') d.appearance.legend![i].label = value;
    else (list[i] as { text: string }).text = value;
  } else if (value) {
    const phase = d.layout.sequence?.phases.find(p => p.id === t.key);
    if (phase) phase.label = value;
  }
}

/** Remove the text: a note, footnote or legend row goes, a title or subtitle empties; a phase stays. */
export function removeText(d: Diagram, id: string) {
  if (parseTextId(id)?.kind !== 'phase') setTextValue(d, id, '');
}

/** Add a note, beside `near` when given, and return its text id. */
export function addNote(d: Diagram, near?: string) {
  const notes = (d.appearance.notes ??= []);
  notes.push({ text: 'Note', ...(near ? { near } : {}) });
  return textId('note', notes.length - 1);
}

export function addFootnote(d: Diagram) {
  const notes = (d.appearance.footnotes ??= []);
  notes.push({ text: 'Footnote' });
  return textId('footnote', notes.length - 1);
}

/** Add a legend row for a color family or a line style, and return its text id. */
export function addLegendRow(
  d: Diagram,
  row:
    | { family: string }
    | { line: LegendLine; color?: string; shade?: Shade }
    | { icon: string; color?: string; shade?: Shade }
    | { image: string },
) {
  const legend = (d.appearance.legend ??= []);
  legend.push({ ...row, label: 'Meaning' });
  return textId('legend', legend.length - 1);
}

export function createCanvasText() {
  const [selectedText, setText] = createSignal<string | null>(null);
  /** A block picked on the canvas (`blockPick`), or `slide:<id>` for a slide's or panel's settings. */
  const [slideBlock, setSlideBlock] = createSignal<string | null>(null);
  /** Saves in flight that keep the picked block: their redraw is not the author's selection. */
  let holds = 0;
  return {
    selectedText,
    /** Every change of the canvas selection passes here, so it also drops a picked slide block. */
    setSelectedText: (id: string | null) =>
      batch(() => {
        setText(id);
        if (!holds) setSlideBlock(null);
      }),
    slideBlock,
    setSlideBlock,
    /** Keep the picked block while `run` saves and redraws, so its fields stay open and focused. */
    async holdSlideBlock<T>(run: () => Promise<T>): Promise<T> {
      holds++;
      try {
        return await run();
      } finally {
        holds--;
      }
    },
  };
}

export type CanvasTextPart = ReturnType<typeof createCanvasText>;
