import {
  declaration,
  getAttr,
  insertAfter,
  isEdge,
  layoutStatement,
  statements,
} from './source-edits';
import { bare, printSource, printStatement, readSource, type Statement } from './syntax';

const DECLARES = ['node', 'group', 'milestone'];
const declares = (s: Statement) => DECLARES.includes(s.command);

/**
 * The drawing keeps a timeline's marks. Only the source has the dates and row fields, so a dated
 * row, or a whole timeline (its group, its layout line, everything in it and the lines between
 * those), is copied as source.
 */
export function copyTimelineRow(source: string, id: string) {
  const doc = readSource(source),
    row = declaration(doc, id);
  if (!row) return;
  if (row.command !== 'group' || layoutStatement(doc, id)?.args[1]?.value !== 'timeline')
    return printStatement({ ...row, comment: undefined });
  const all = statements(doc),
    inside = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const s of all) {
      const parent = getAttr(s, 'in')?.value;
      if (declares(s) && parent && inside.has(parent) && !inside.has(s.args[0].value)) {
        inside.add(s.args[0].value);
        grew = true;
      }
    }
  }
  return all
    .filter(s =>
      declares(s)
        ? inside.has(s.args[0]?.value)
        : s.command === 'layout'
          ? inside.has(s.args[0]?.value)
          : isEdge(s) && inside.has(s.args[1]?.value) && inside.has(s.args[3]?.value),
    )
    .map(s => printStatement({ ...s, comment: undefined }))
    .join('\n');
}

/**
 * Paste what `copyTimelineRow` copied: one dated declaration, without giving a timeline row a free
 * position, or a whole timeline under new ids. Returns the id to select.
 */
export function pasteTimelineRow(source: string, text: string) {
  const rows = statements(readSource(text)),
    row = rows[0];
  if (rows.length > 1) return pasteTimeline(source, rows);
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
    id = freeId(doc, original);
  row.args[0] = bare(id);
  const anchor = declaration(doc, original);
  insertAfter(doc, row, s => s === anchor);
  return { id, source: printSource(doc) };
}

/** An unused id for a copy of `original`. */
function freeId(doc: ReturnType<typeof readSource>, original: string, more = new Set<string>()) {
  const taken = new Set(statements(doc).map(s => s.args[0]?.value)),
    base = original + '-copy';
  let id = base;
  for (let i = 2; taken.has(id) || more.has(id); i++) id = base + '-' + i;
  return id;
}

/** A whole timeline under new ids, after the last line of the original. */
function pasteTimeline(source: string, rows: Statement[]) {
  const group = rows[0];
  if (group.command !== 'group' || !rows.some(s => s.command === 'layout'))
    throw Error('Copy one dated row or milestone, or a whole timeline.');
  const original = group.args[0].value,
    doc = readSource(source),
    ids = new Map<string, string>(),
    used = new Set<string>();
  for (const s of rows)
    if (declares(s) || isEdge(s)) {
      const id = freeId(doc, s.args[0].value, used);
      ids.set(s.args[0].value, id);
      used.add(id);
    }
  const rename = (s: Statement, i: number) => {
    const to = ids.get(s.args[i]?.value);
    if (to) s.args[i] = bare(to);
  };
  for (const s of rows) {
    rename(s, 0);
    if (isEdge(s)) [1, 3].forEach(i => rename(s, i));
    const parent = getAttr(s, 'in')?.value;
    if (parent && ids.has(parent))
      s.attrs = s.attrs.map(([k, v]) => [k, k === 'in' ? bare(ids.get(parent)!) : v]);
  }
  // The copy follows the last line of the original timeline.
  const originals = new Set(ids.keys());
  let at: Statement | undefined;
  for (const s of statements(doc))
    if (originals.has(s.args[0]?.value) && (declares(s) || isEdge(s) || s.command === 'layout'))
      at = s;
  for (const s of rows) {
    const prev = at;
    insertAfter(doc, s, x => x === prev);
    at = s;
  }
  return { id: ids.get(original)!, source: printSource(doc) };
}
