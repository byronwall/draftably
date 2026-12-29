import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { garble } from '../src/dsl/garble';
import { readSource, type Statement } from '../src/dsl/syntax';

const statements = (source: string) =>
  readSource(source).lines.filter((l): l is Statement => l.kind === 'statement');
const words = (s: string) => new Set((s.match(/[A-Za-z]{4,}/g) ?? []).map(w => w.toLowerCase()));
const compiles = async (source: string) =>
  (await compile(source)).diagnostics.filter(d => d.level === 'error');

describe('garble', () => {
  it('hides a bare count= word, keeps a number, and the copy compiles', async () => {
    const g = await garble('diagram "t"\nnode a "Alpha" count=Zebra\nnode b "Beta" count=42\n');
    expect(g.source).not.toMatch(/zebra/i);
    expect(g.source).toContain('count=42');
    expect(await compiles(g.source)).toEqual([]);
  });

  it("hides the writer's own icon files, and the copy still compiles", async () => {
    // An exported picture's source has quoted paths and the drawings themselves.
    const g = await garble(`node a "Alpha" icon="./pemberton-logo.svg"
icon "./pemberton-logo.svg" <<SVG
<svg viewBox="0 0 24 24"><path fill="red" d="M1 1h9v9z"/></svg>
SVG
`);
    expect(g.source).not.toMatch(/pemberton|red/);
    expect((await compile(g.source)).diagnostics.filter(d => d.level === 'error')).toEqual([]);
  });

  it('keeps code keywords and punctuation, and renames identifiers in their case', async () => {
    const g = await garble(`diagram "Charges" version=1
node pay "Payment worker" shape=code lang=ts <<TS
  async function chargeCard(userId: string) {
    return await billing.select(userId);
  }
TS
`);
    const body = g.source.split('\n').slice(2, 5).join('\n');
    expect(body).toMatch(
      /^ {2}async function [a-z]{6}[A-Z][a-z]{3}\([a-z]{4}[A-Z][a-z]: string\) \{$/m,
    );
    expect(body).toMatch(/^ {4}return await [a-z]{7}\.select\([a-z]{4}[A-Z][a-z]\);$/m);
    for (const w of ['charge', 'card', 'user', 'billing', 'payment', 'worker'])
      expect(g.source.toLowerCase()).not.toContain(w);
  });

  it('keeps table key marks and follows a row reference to the renamed table', async () => {
    const g = await garble(`diagram "Schema" version=1
layout root flow direction=right
group orgs "Organizations" <<ROWS
  id  uuid  pk
  name  text  nn
ROWS
group users "Members" <<ROWS
  id  uuid  pk
  org_id  uuid  fk  -> orgs.id
ROWS
layout orgs table
layout users table
`);
    expect(await compiles(g.source)).toEqual([]);
    const users = statements(g.source).find(s => s.args[0]?.value === g.ids.users)!;
    const rows = users.body!.lines;
    expect(rows[0]).toMatch(/^ {2}[a-z]{2} {2}uuid {2}pk$/);
    expect(rows[1]).toBe(
      `  ${g.ids['users.org_id'].split('.')[1]}  uuid  fk  -> ${g.ids['orgs.id']}`,
    );
    expect(g.layout).toEqual({ state: 'same' });
  });

  it('keeps timeline dates and options, and garbles the row text', async () => {
    const g = await garble(`diagram "Launch plan" version=1
layout root timeline today=2025-03-10 scale=ordinal headers="Workstream|Owner"
group build "Build"
node api "Ship the billing API" in=build from=2025-03-01 to=2025-03-20 tag=payments progress=40
milestone beta "Public beta" at=2025-03-15
`);
    expect(await compiles(g.source)).toEqual([]);
    const [, layout, , node, milestone] = statements(g.source);
    expect(layout.attrs.map(([k, w]) => `${k}=${w.value}`).slice(0, 2)).toEqual([
      'today=2025-03-10',
      'scale=ordinal',
    ]);
    expect(Object.fromEntries(node.attrs.map(([k, w]) => [k, w.value]))).toMatchObject({
      from: '2025-03-01',
      to: '2025-03-20',
      progress: '40',
    });
    expect(milestone.attrs[0][1].value).toBe('2025-03-15');
    for (const w of ['workstream', 'owner', 'billing', 'payments', 'public', 'beta'])
      expect(g.source.toLowerCase()).not.toContain(w);
  });

  it('keeps legend styles and colors, and garbles their meaning', async () => {
    const g = await garble(`diagram "Flows" version=1
node a "Checkout"
node b "Ledger" color=blue
edge e a -> b "settles" kind=async
legend line dashed "Async settlement"
legend blue "Money records"
`);
    const [l1, l2] = statements(g.source).filter(s => s.command === 'legend');
    expect(l1.args.slice(0, 2).map(w => w.value)).toEqual(['line', 'dashed']);
    expect(l1.args[2].value).toMatch(/^[A-Z][a-z]{4} [a-z]{10}$/);
    expect(l2.args[0].value).toBe('blue');
    expect(l2.args[1].value).toMatch(/^[A-Z][a-z]{4} [a-z]{7}$/);
    expect(await compiles(g.source)).toEqual([]);
  });

  it('renames ids that are also keywords only where they are ids', async () => {
    const g = await garble(`diagram "Sides" version=1
node right "Right side"
node left "Left side"
node async "Queue"
edge e1 right -> left "back" from=left to=right
edge e2 left -> async kind=async
near left right side=right
`);
    expect(await compiles(g.source)).toEqual([]);
    const edges = statements(g.source).filter(s => s.command === 'edge');
    expect(edges[0].args.map(w => w.value)).toEqual([
      g.ids.e1,
      g.ids.right,
      '->',
      g.ids.left,
      edges[0].args[4].value,
    ]);
    expect(edges[0].attrs.map(([k, w]) => `${k}=${w.value}`)).toEqual(['from=left', 'to=right']);
    expect(edges[1].attrs[0][1].value).toBe('async');
    const near = statements(g.source).find(s => s.command === 'near')!;
    expect(near.args.map(w => w.value)).toEqual([g.ids.left, g.ids.right]);
    expect(near.attrs[0][1].value).toBe('right');
    for (const x of ['right', 'left', 'async']) expect(g.ids[x]).not.toBe(x);
  });

  it('keeps each piece of a word in length and case, and stopwords as written', async () => {
    const g = await garble(`diagram "Case" version=1
node a "HTTPServer for getUserID and Billing"
`);
    const label = statements(g.source)[1].args[1].value;
    expect(label).toMatch(
      /^[A-Z]{4}[A-Z][a-z]{5} for [a-z]{3}[A-Z][a-z]{3}[A-Z]{2} and [A-Z][a-z]{6}$/,
    );
    expect(label).not.toMatch(/HTTP|Server|User|Billing/);
  });

  it('keeps the sort order of renamed ids', async () => {
    const g = await garble(`diagram "Order" version=1
node alpha "One"
node beta "Two"
node gamma "Three"
node delta "Four"
node epsilon "Five"
node zeta "Six"
`);
    const before = Object.keys(g.ids).sort(),
      after = Object.values(g.ids).sort();
    expect(before.map(x => g.ids[x])).toEqual(after);
  });

  it('drops comments and is the same every time', async () => {
    const source = `# Secret roadmap
diagram "Roadmap" version=1 # internal
node a "Quarterly planning"
`;
    const [a, b] = [await garble(source), await garble(source)];
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    expect(a.source).not.toMatch(/#|secret|roadmap|internal|quarterly|planning/i);
  });

  it('finishes when a code body holds more identifiers than the word lists have', async () => {
    const parts = 'alpha bravo delta gamma kappa lemon mango north omega pixel'.split(' ');
    const names = parts.flatMap(a => parts.map(b => a + b));
    const started = Date.now();
    const g = await garble(`diagram "Many names" version=1
node code "Code" shape=code <<END
${names.map(n => `const ${n} = 1;`).join('\n')}
END
`);
    expect(Date.now() - started).toBeLessThan(5000);
    const renamed = g.source.match(/const ([a-z]+) =/g) ?? [];
    expect(new Set(renamed).size).toBe(100);
  });

  it('changes every digit in text and keeps the numbers that place things', async () => {
    const g = await garble(`diagram "Support line" version=1
node desk "Call 555-867-5309"
note "Ticket 4471 opened" near=desk width=201
`);
    expect(g.source).toContain('width=201');
    const runs = (s: string) => s.match(/[0-9]+/g) ?? [];
    const label = /node \S+ "([^"]*)"/.exec(g.source)![1];
    expect(label).toMatch(/^[A-Za-z]{4} [0-9]{3}-[0-9]{3}-[0-9]{4}$/);
    expect(runs(g.source).filter(r => ['555', '867', '5309', '4471'].includes(r))).toEqual([]);
    // No digit stays in place.
    expect([...label.slice(5)].some((c, i) => c === '555-867-5309'[i] && /[0-9]/.test(c))).toBe(
      false,
    );
  });

  it('keeps each number as long as it was, with a leading zero only if it had one', async () => {
    const g = await garble(`diagram "Steps" version=1
node a "Step 10 of 100"
node b "Code 007 and 3"
`);
    const out = [...g.source.matchAll(/node \S+ "([^"]*)"/g)].map(m => m[1].match(/[0-9]+/g));
    expect(out.map(r => r?.map(n => n.length))).toEqual([
      [2, 3],
      [3, 1],
    ]);
    expect(out[0]!.every(n => n[0] !== '0')).toBe(true);
  });

  it('prints a body with a neutral tag', async () => {
    const g = await garble(`diagram "Tags" version=1
node a "Notes" shape=code <<PEMBERTON
END
PEMBERTON
`);
    expect(g.source).not.toMatch(/pemberton/i);
    expect(g.source).toMatch(/<<END2\nEND\nEND2\n/);
  });

  it('renames the colors a file defines and keeps the built-in ones', async () => {
    const g = await garble(`diagram "Colors" version=1
theme-color pembertonblue shade=500 fill="#405D48" stroke="#244431" ink="#FFFFFF"
node a "Alpha" color=pembertonblue
node b "Beta" color=mint
legend pembertonblue "Customers"
`);
    expect(g.source).not.toMatch(/pemberton/i);
    expect(g.source).toMatch(/^theme-color color1 /m);
    expect(g.source).toMatch(/color=color1/);
    expect(g.source).toMatch(/color=mint/);
    expect(g.source).toMatch(/^legend color1 "/m);
    expect(g.layout.state).toBe('same');
  });

  it('sees a label that wraps to another line count in a box that keeps its size', async () => {
    const source = `diagram "Fixed boxes"\nnode n4 "Itacist hoppet"\nsize n4 width=110 height=90\n`;
    // The curated words fit this label on one line where the original takes two; the box is
    // fixed, so only the text's lines show it.
    const curated = await garble(source, { words: 'curated' });
    expect(curated.layout).toEqual({ state: 'changed', moved: ['n4'] });
    expect((await garble(source)).layout.state).toBe('same');
    // Two fixed boxes whose curated labels swap line counts (a: 1 to 2, b: 2 to 1): the drawing
    // has the same lines, but not each in the same box (break-it X16).
    const two = [
      'diagram "Workflow"',
      'node a "Check in the UI"',
      'size a width=120 height=90',
      'node b "Capture screenshot"',
      'size b width=142 height=90',
      'layout root flow direction=right',
      'edge e1 a -> b',
    ].join('\n');
    const swapped = await garble(two, { words: 'curated' });
    expect(swapped.layout).toEqual({ state: 'changed', moved: ['a', 'b'] });
    expect((await garble(two)).layout.state).toBe('same');
  });

  it('sees a print panel that moves to another page', async () => {
    const source = fs.readFileSync('examples/slides/handout.draft', 'utf8');
    // The curated words lengthen a panel past its page, so the handout takes 4 pages, not 3.
    const curated = await garble(source, { words: 'curated' });
    expect(curated.layout.state === 'changed' && curated.layout.moved).toContain('(pages)');
    expect((await garble(source)).layout.state).toBe('same');
  });

  it('keeps the layout of the checkout example', async () => {
    const source = fs.readFileSync('examples/checkout.draft', 'utf8'),
      g = await garble(source);
    expect(g.layout).toEqual({ state: 'same' });
    const leaked = [...words(g.source)].filter(w => words(source).has(w));
    // Only the language's own words survive (diagram, node, edge, layout, …).
    for (const w of leaked) expect(g.source).toMatch(new RegExp(`(^|\\s|=)${w}(\\s|=|$)`, 'im'));
  });
});
