/**
 * `draftably set`, `rm` and `mv`: change a file's declarations by id, so an agent never edits
 * `.draft` text with string replacement. Each returns the new source, printed by the formatter;
 * comments and unrelated lines are kept.
 */
import { retargetRefs } from '../model/rich-text';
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
import {
  DslError,
  parseModel,
  printSource,
  readSource,
  type SourceDoc,
  type Statement,
} from '../dsl/syntax';
import { hasSlides, isSection, parseDeck } from '../dsl/slides';

const ID = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/**
 * The declaration `target` names: `node.id`, `group.id`, `edge.id`, `action.id`, or a bare id.
 *
 * In a deck, ids are local to their slide, so an edit reaches only the slide that holds the
 * target. `why.e1` names `e1` on slide `why`; a bare `e1` is fine when one slide has it, and
 * refused when several do. A bare id names an object before a slide, so `slide.orders` names the
 * slide when it holds a node `orders` too. `doc` is then that slide's lines alone; `done()` puts
 * them back into the whole file.
 *
 * An object of the model (the lines above the first slide) is one object on every slide that
 * shows it, so its edit reaches the whole file: `doc` is the whole file and `model` is set.
 */
function find(source: string, target: string) {
  const whole = readSource(source),
    kind = /^(node|group|edge|action|slide|panel)\./.exec(target)?.[1]?.replace('panel', 'slide'),
    id = kind ? target.slice(kind.length + 1) : target;
  if (!hasSlides(whole)) {
    const s = kind === 'slide' ? undefined : findIn(whole, id, kind);
    if (!s) throw new DslError(`No ${kind ?? 'node, group, edge or action'} ${id}.`);
    return { doc: whole, s, id, slide: undefined, model: false, done: () => whole };
  }
  const parts = sections(whole),
    hits: Array<{ part: (typeof parts)[number]; s: Statement; id: string }> = [];
  if (kind !== 'slide') {
    const top = { ...whole, lines: whole.lines.slice(0, parts[0]?.from ?? whole.lines.length) },
      s = findIn(top, id, kind);
    if (s) return { doc: whole, s, id, slide: undefined, model: true, done: () => whole };
  }
  for (const part of parts) {
    if (kind === 'slide') continue;
    // `why.e1` on slide why; a slide's own `why.text1` and `why.diagram` keep their prefix.
    const local = id.startsWith(part.id + '.') ? id.slice(part.id.length + 1) : undefined;
    for (const name of [id, ...(local ? [local] : [])]) {
      const s = findIn(part.doc, name, kind, part.id);
      if (s) {
        hits.push({ part, s, id: name });
        break;
      }
    }
  }
  if (hits.length > 1)
    throw new DslError(
      `${id} is on slides ${hits.map(h => h.part.id).join(', ')}. Name one: ${hits.map(h => `${h.part.id}.${h.id}`).join(' or ')}.`,
    );
  const hit =
    hits[0] ??
    (() => {
      const part = !kind || kind === 'slide' ? parts.find(p => p.id === id) : undefined;
      return part ? { part, s: part.head, id } : undefined;
    })();
  if (!hit) throw new DslError(`No ${kind ?? 'node, group, edge, action, text or slide'} ${id}.`);
  const { part } = hit;
  return {
    doc: part.doc,
    s: hit.s,
    id: hit.id,
    slide: part.id,
    model: false,
    done: () => {
      whole.lines = [
        ...whole.lines.slice(0, part.from),
        ...part.doc.lines,
        ...whole.lines.slice(part.to),
      ];
      return whole;
    },
  };
}

/** A deck's slides: each `slide` line and the lines up to the next one, as a doc of its own. */
function sections(doc: SourceDoc) {
  const heads = doc.lines.flatMap((line, i) =>
    line.kind === 'statement' && isSection(line.command) ? [i] : [],
  );
  return heads.map((from, k) => {
    const to = heads[k + 1] ?? doc.lines.length,
      head = doc.lines[from] as Statement;
    return {
      id: head.args[0]?.value ?? '',
      head,
      from,
      to,
      doc: { ...doc, lines: doc.lines.slice(from, to) },
    };
  });
}

/** The statement `id` names in `doc`; `slide` makes `<slide>.text<N>` name its N-th text block. */
function findIn(doc: SourceDoc, id: string, kind: string | undefined, slide?: string) {
  const s =
    kind === 'edge' || kind === 'action'
      ? edgeStatement(doc, id)
      : (declaration(doc, id) ??
        (kind ? undefined : (edgeStatement(doc, id) ?? block(doc, id, slide))));
  return s && (!kind || s.command === kind) ? s : undefined;
}

/** The slide blocks an id can name: `text`, `stat`, `quote`, `image`, `table` and `qr` lines. */
const BLOCKS = new Set(['text', 'stat', 'quote', 'image', 'table', 'qr']);

/**
 * A slide block by its written id, or by the id the slide gives it (`why.text2`, `why.stat1`):
 * the N-th block of that word on the slide.
 */
function block(doc: SourceDoc, id: string, slide?: string) {
  const all = statements(doc).filter(s => BLOCKS.has(s.command)),
    auto =
      slide && id.startsWith(slide + '.')
        ? /^([a-z]+)(\d+)$/.exec(id.slice(slide.length + 1))
        : null,
    same = auto ? all.filter(s => s.command === auto[1]) : [],
    nth = auto ? same[Number(auto[2]) - 1] : undefined;
  return (
    all.find(s => s.args[0] && !s.args[0].quoted && s.args[0].value === id) ??
    (nth && !written(nth) ? nth : undefined)
  );
}

/** Whether a slide block's id is written on its line. */
const written = (s: Statement) => !!s.args[0] && !s.args[0].quoted;

/**
 * Where a statement keeps its label among its arguments. A text block's label is its heading, a
 * stat's is the words under its value, a quote's is its text, and a table's or image's is its
 * caption.
 */
const labelAt = (s: Statement) =>
  s.command === 'edge'
    ? 4
    : s.command === 'action'
      ? 2
      : BLOCKS.has(s.command)
        ? (written(s) ? 1 : 0) + (s.command === 'stat' ? 1 : 0)
        : 1;

/** Blocks whose label is optional: `label=` adds one before what follows. */
const OPTIONAL_LABEL = new Set(['text', 'table', 'image', 'qr']);

/**
 * Set fields on one declaration: `label="…"` replaces its label, `key=value` sets an attribute,
 * and `key=` removes it.
 */
export function setFields(source: string, target: string, fields: string[]) {
  const { doc, s, done } = find(source, target);
  if (!fields.length) throw new DslError('Give at least one field, such as label="New label".');
  for (const field of fields) {
    const at = field.indexOf('=');
    if (at < 1) throw new DslError(`Fields are key=value; got ${field}.`);
    const key = field.slice(0, at),
      value = field.slice(at + 1).replace(/^"(.*)"$/, '$1');
    if (key === 'label') {
      const i = labelAt(s);
      while (s.args.length < i) s.args.push(quoted(''));
      // A text block with no heading, or a table or image with no caption, takes one; its id,
      // written or not, stays.
      if (OPTIONAL_LABEL.has(s.command) && (!s.args[i] || !s.args[i].quoted))
        s.args.splice(i, 0, quoted(value));
      else s.args[i] = quoted(value);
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
  settled(doc);
  return check(printSource(done()));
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
    const { doc, s, id, model, done } = find(next, target);
    if (isEdge(s)) removeEdge(doc, id);
    else if (isSection(s.command))
      throw new DslError(
        `${id} is a ${s.command}: its lines run to the next ${s.command} line. Remove them in the source.`,
        s.line,
      );
    else if (s.body && s.command === 'group')
      throw new DslError(
        `${id} is a table: its rows live in its body. Remove its group line and body in the source.`,
        s.line,
      );
    else {
      const parent = getAttr(s, 'in'),
        members: string[] = [];
      for (const member of statements(doc))
        if (getAttr(member, 'in')?.value === id) {
          setAttr(member, 'in', parent);
          members.push(member.args[0].value);
        }
      if (model) dropFromViews(doc, id, members);
      removeWhere(doc, x => x === s);
      removeReferences(doc, id);
      retargetProse(doc, id);
    }
    settled(doc);
    next = printSource(done());
  }
  return check(next);
}

/**
 * Take a removed model object out of every slide's `show` lines. A shown group's members, which
 * move up to its container, take its place in the list; `collapse=` and `focus=` drop it, and a
 * show line left with no ids goes.
 */
function dropFromViews(doc: SourceDoc, id: string, members: string[]) {
  for (const s of statements(doc)) {
    if (s.command !== 'show') continue;
    s.args = s.args.flatMap(w => (w.value === id && !w.quoted ? members.map(m => bare(m)) : [w]));
    for (const key of ['collapse', 'focus']) {
      const list = getAttr(s, key)?.value.split(',');
      if (list) {
        const left = list.filter(x => x !== id);
        setAttr(s, key, left.length ? bare(left.join(',')) : undefined);
      }
    }
  }
  removeWhere(doc, s => s.command === 'show' && !s.args.length);
}

/** Point each `[x](@from)` in a text block at `to`, or, with no `to`, keep only its label. */
function retargetProse(doc: SourceDoc, from: string, to?: string) {
  for (const s of statements(doc))
    if (s.command === 'text' && s.body)
      s.body.lines = s.body.lines.map(l => retargetRefs(l, from, to));
}

/** The slides whose `show` lines draw model object `id`, for `rm` to say what it took away. */
export function slidesShowing(source: string, id: string) {
  const doc = readSource(source);
  if (!hasSlides(doc)) return [];
  return parseDeck(doc)
    .slides.filter(x => x.view?.covers.has(id))
    .map(x => x.id);
}

/** Rename an id everywhere it is used: declarations, edges, `in=`, refinements and states. */
export function renameId(source: string, target: string, to: string) {
  let from = target;
  if (!ID.test(to)) throw new DslError(`${to} is not a valid id.`);
  const found = find(source, from),
    { doc, s: own, slide: where, done } = found;
  from = found.id;
  // A table's rows and every `->` to them spell its id inside a body, which this rename can't reach.
  const objects = where
    ? parseDeck(source)
        .slides.filter(x => x.id === where)
        .flatMap(x => x.blocks.flatMap(b => (b.kind === 'diagram' ? b.model.objects : [])))
    : found.model
      ? (parseDeck(source).model?.model.objects ?? [])
      : parseModel(source).objects;
  if (
    (own.command === 'group' && own.body) ||
    objects.some(o => o.row?.ref === from || o.row?.ref?.startsWith(from + '.'))
  )
    throw new DslError(
      `${from} is a table or a row a table's -> names. Rename it in the source, with its body and every -> to it.`,
      own.line,
    );
  const slide = isSection(own.command);
  if (
    declaration(doc, to) ||
    edgeStatement(doc, to) ||
    block(doc, to, where) ||
    (slide && sections(readSource(source)).some(p => p.id === to))
  )
    throw new DslError(`${to} is already used.`);
  // A slide block whose id the slide gave it gets `to` written on its line.
  if (BLOCKS.has(own.command) && !written(own)) own.args.unshift(bare(to));
  // A slide's blocks are named after it: `why.diagram`, `why.text1`. Its `slide` line and its
  // `layout why` and `order why` lines name the slide, never an object that shares its id.
  const head = where ? statements(doc)[0] : undefined,
    names = (s: Statement, i: number) =>
      s === head
        ? i === 0
        : (s.command === 'layout' || s.command === 'order') &&
          i === 0 &&
          s.args[0]?.value === where;
  for (const s of statements(doc)) {
    // Labels and other text are quoted; ids never are.
    s.args = s.args.map((w, i) =>
      w.quoted
        ? w
        : slide
          ? names(s, i)
            ? bare(to)
            : w.value.startsWith(from + '.')
              ? bare(to + w.value.slice(from.length))
              : w
          : !names(s, i) && w.value === from
            ? bare(to)
            : w,
    );
    if (!slide) {
      for (const key of ['in', 'root', 'answers', 'near', 'on', 'overflow-of', 'free-of'])
        if (getAttr(s, key)?.value === from) setAttr(s, key, bare(to));
      // A view's lists of model ids.
      for (const key of ['collapse', 'focus']) {
        const list = s.command === 'show' ? getAttr(s, key)?.value.split(',') : undefined;
        if (list?.includes(from))
          setAttr(s, key, bare(list.map(x => (x === from ? to : x)).join(',')));
      }
    }
  }
  if (!slide) retargetProse(doc, from, to);
  settled(doc);
  const out = done();
  // `like=` names a slide from another slide's show line.
  if (slide)
    for (const s of statements(out))
      if (s.command === 'show' && getAttr(s, 'like')?.value === from) setAttr(s, 'like', bare(to));
  return check(printSource(out));
}

/** The edited source, refused if it no longer parses. */
function check(source: string) {
  const doc = readSource(source);
  if (hasSlides(doc)) parseDeck(doc);
  else parseModel(doc);
  return source;
}
