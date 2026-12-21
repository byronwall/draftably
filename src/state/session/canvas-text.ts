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

/** A note, footnote or legend row has only an index. Keep its neighbours to check it on save. */
export function textRows(d: Diagram, id: string) {
  const t = parseTextId(id);
  if (!t || !['note', 'footnote', 'legend'].includes(t.kind)) return;
  const list =
      (t.kind === 'note'
        ? d.appearance.notes
        : t.kind === 'footnote'
          ? d.appearance.footnotes
          : d.appearance.legend) ?? [],
    i = Number(t.key),
    entry = list[i];
  if (!entry) return;
  // The save checks the label separately. Only a match in every field counts as a copy.
  const { label: _label, text: _text, ...rest } = entry as { label?: string; text?: string },
    row = JSON.stringify(entry);
  return {
    above: JSON.stringify(list.slice(0, i)),
    row: JSON.stringify(rest),
    below: list.slice(i + 1).map(r => JSON.stringify(r)),
    copies: list.filter(r => JSON.stringify(r) === row).length,
  };
}

type TextRows = ReturnType<typeof textRows>;

/** Could this index name a different row now? */
export function rowMoved(opened: TextRows, now: TextRows) {
  if (!opened || !now) return opened !== now;
  if (opened.above !== now.above || opened.row !== now.row) return true;
  const before = opened.below,
    after = now.below;
  if (before.length === after.length || (opened.copies <= 1 && now.copies <= 1)) return false;
  // A pasted copy can take the edited row's index (#926). Allow one deletion below it only
  // when every copy survived and the remaining rows match in order (#1055).
  if (before.length !== after.length + 1 || opened.copies !== now.copies) return true;
  const removed = before.findIndex((row, i) => row !== after[i]);
  return after.some((row, i) => i >= removed && row !== before[i + 1]);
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
    | { family: string; shade?: Shade }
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
