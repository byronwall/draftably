/**
 * `draftably set`, `rm` and `mv`: change a file's declarations by id, so an agent never edits
 * `.draft` text with string replacement. Each returns the new source, printed by the formatter;
 * comments and unrelated lines are kept.
 */
import {
  settleTimelines,
  bare,
  declaration,
  edgeStatement,
  getAttr,
  isEdge,
  quoted,
  removeEdge,
  removeReferences,
  removeWhere,
  setAttr,
  statements,
} from '../dsl/source-edits';
import { DslError, parseModel, printSource, readSource, type Statement } from '../dsl/syntax';
import { hasSlides, parseDeck } from '../dsl/slides';

const ID = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** The declaration `target` names: `node.id`, `group.id`, `edge.id`, `action.id`, or a bare id. */
function find(source: string, target: string) {
  const doc = readSource(source),
    kind = /^(node|group|edge|action)\./.exec(target)?.[1],
    id = kind ? target.slice(kind.length + 1) : target;
  const s =
    kind === 'edge' || kind === 'action'
      ? edgeStatement(doc, id)
      : (declaration(doc, id) ?? (kind ? undefined : (edgeStatement(doc, id) ?? block(doc, id))));
  if (!s || (kind && s.command !== kind))
    throw new DslError(`No ${kind ?? 'node, group, edge or action'} ${id}.`);
  return { doc, s, id };
}

/** A `slide`, or a `text` block with its id written. */
const block = (doc: ReturnType<typeof readSource>, id: string) =>
  statements(doc).find(
    s =>
      (s.command === 'slide' || s.command === 'text') &&
      s.args[0] &&
      !s.args[0].quoted &&
      s.args[0].value === id,
  );

/** Where a statement keeps its label among its arguments. */
const labelAt = (s: Statement) => (s.command === 'edge' ? 4 : s.command === 'action' ? 2 : 1);

/**
 * Set fields on one declaration: `label="…"` replaces its label, `key=value` sets an attribute,
 * and `key=` removes it.
 */
export function setFields(source: string, target: string, fields: string[]) {
  const { doc, s } = find(source, target);
  if (!fields.length) throw new DslError('Give at least one field, such as label="New label".');
  for (const field of fields) {
    const at = field.indexOf('=');
    if (at < 1) throw new DslError(`Fields are key=value; got ${field}.`);
    const key = field.slice(0, at),
      value = field.slice(at + 1).replace(/^"(.*)"$/, '$1');
    if (key === 'label') {
      const i = labelAt(s);
      while (s.args.length < i) s.args.push(quoted(''));
      s.args[i] = quoted(value);
    } else {
      // `answers=` alone made a reply, so the line keeps that word when its target goes.
      if (key === 'answers' && value === '' && getAttr(s, 'answers') && !getAttr(s, 'message'))
        setAttr(s, 'message', bare('reply'));
      setAttr(
        s,
        key,
        value === '' ? undefined : /^[\w.-]+$/.test(value) ? bare(value) : quoted(value),
      );
    }
  }
  return check(printSource(settled(doc)));
}

/** Every CLI edit keeps the timeline rule, as editor edits do (`settleTimelines`). */
const settled = <T extends Parameters<typeof settleTimelines>[0]>(doc: T) => (
  settleTimelines(doc),
  doc
);

/**
 * Remove nodes, groups or edges by id. A node takes its edges, refinements and `phase` and `state`
 * mentions with it; a group's members move up to the group's own container.
 */
export function removeIds(source: string, ids: string[]) {
  if (!ids.length) throw new DslError('Name the ids to remove.');
  let next = source;
  for (const target of ids) {
    const { doc, s, id } = find(next, target);
    if (isEdge(s)) removeEdge(doc, id);
    else if (s.command === 'slide')
      throw new DslError(
        `${id} is a slide: its lines run to the next slide line. Remove them in the source.`,
        s.line,
      );
    else if (s.body && s.command === 'group')
      throw new DslError(
        `${id} is a table: its rows live in its body. Remove its group line and body in the source.`,
        s.line,
      );
    else {
      const parent = getAttr(s, 'in');
      for (const member of statements(doc))
        if (getAttr(member, 'in')?.value === id) setAttr(member, 'in', parent);
      removeWhere(doc, x => x === s);
      removeReferences(doc, id);
    }
    next = printSource(settled(doc));
  }
  return check(next);
}

/** Rename an id everywhere it is used: declarations, edges, `in=`, refinements and states. */
export function renameId(source: string, from: string, to: string) {
  if (!ID.test(to)) throw new DslError(`${to} is not a valid id.`);
  const { doc, s: own } = find(source, from);
  // A table's rows and every `->` to them spell its id inside a body, which this rename can't reach.
  const objects = hasSlides(doc)
    ? parseDeck(doc).slides.flatMap(x =>
        x.blocks.flatMap(b => (b.kind === 'diagram' ? b.model.objects : [])),
      )
    : parseModel(source).objects;
  if (
    (own.command === 'group' && own.body) ||
    objects.some(o => o.row?.ref === from || o.row?.ref?.startsWith(from + '.'))
  )
    throw new DslError(
      `${from} is a table or a row a table's -> names. Rename it in the source, with its body and every -> to it.`,
      own.line,
    );
  if (declaration(doc, to) || edgeStatement(doc, to) || block(doc, to))
    throw new DslError(`${to} is already used.`);
  // A slide's blocks are named after it: `why.diagram`, `why.text1`.
  const slide = own.command === 'slide';
  for (const s of statements(doc)) {
    // Labels and other text are quoted; ids never are.
    s.args = s.args.map(w =>
      w.quoted
        ? w
        : w.value === from
          ? bare(to)
          : slide && w.value.startsWith(from + '.')
            ? bare(to + w.value.slice(from.length))
            : w,
    );
    for (const key of ['in', 'root', 'answers', 'near'])
      if (getAttr(s, key)?.value === from) setAttr(s, key, bare(to));
  }
  return check(printSource(settled(doc)));
}

/** The edited source, refused if it no longer parses. */
function check(source: string) {
  const doc = readSource(source);
  if (hasSlides(doc)) parseDeck(doc);
  else parseModel(doc);
  return source;
}
