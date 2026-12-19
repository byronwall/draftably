import { declaration, getAttr, insertAfter, statements } from './source-edits';
import { bare, printSource, printStatement, readSource } from './syntax';

/** The drawing keeps a timeline's marks. Only its declaration has the dates and row fields. */
export function copyTimelineRow(source: string, id: string) {
  const row = declaration(readSource(source), id);
  if (row) return printStatement({ ...row, comment: undefined });
}

/** Paste one dated declaration, without giving a timeline row a free position. */
export function pasteTimelineRow(source: string, text: string) {
  const rows = statements(readSource(text)),
    row = rows[0];
  if (
    rows.length !== 1 ||
    (row.command !== 'node' && row.command !== 'milestone') ||
    !row.args[0] ||
    row.body ||
    !(getAttr(row, 'at') || getAttr(row, 'from'))
  )
    throw Error('Copy one dated row or milestone.');

  const doc = readSource(source),
    original = row.args[0].value,
    base = original + '-copy',
    taken = new Set(statements(doc).map(s => s.args[0]?.value));
  let id = base;
  for (let i = 2; taken.has(id); i++) id = base + '-' + i;
  row.args[0] = bare(id);
  const anchor = declaration(doc, original);
  insertAfter(doc, row, s => s === anchor);
  return { id, source: printSource(doc) };
}
