import { it, expect } from 'vitest';
import { renderSvg } from '../src/runtime';
import { parseDeck } from '../src/dsl/slides';
import { parseModel } from '../src/dsl/syntax';
const train = `node seats "Seats" count=5
units seats columns=5
node a "Ticket holders" count=7 on=seats
node b "Standby" count=4 on=seats
units b shape=diamond
node q "Waiting" overflow-of=seats`;
it('draws each passenger once, including both kinds of waiting passenger', async () => {
  const result = await renderSvg(train);
  if (!result.ok) throw Error(JSON.stringify(result.diagnostics));
  const svg = result.value.svg;
  expect(svg.match(/data-unit="item"/g)).toHaveLength(11);
  expect(svg.match(/data-unit="place"/g)).toHaveLength(5);
  expect(svg).toContain('6 Waiting');
  const both = await renderSvg('compare "Before" "After"\n' + train.replace('node q ', '+node q '));
  if (!both.ok) throw Error(JSON.stringify(both.diagnostics));
  expect(both.value.svg.match(/data-unit="item"/g)).toHaveLength(22);
  expect(parseModel(train + '\norder root b a seats q').objects[1].chart?.seated).toBe(5);
  expect(svg).toContain('5 of 7');
  expect(svg).toContain('0 of 4');
  expect(() => parseModel(train + '\nunits q extent=5')).toThrow(/6 positions/);
  expect(() => parseModel(train + '\nnode duplicate "Duplicate" overflow-of=b')).toThrow(/Choose/);
});
it('shows a waiting queue alone without reallocating the passengers', () => {
  const deck = parseDeck('deck "Train"\n' + train + '\nslide wait "Waiting"\nshow q');
  const block = deck.slides[0].blocks.find(b => b.kind === 'diagram');
  if (block?.kind !== 'diagram') throw Error('Missing diagram');
  expect(block.model.objects.map(o => [o.id, o.chart?.count])).toEqual([['q', 6]]);
});
it('changes priority and capacity without stale queue counts', () => {
  for (let n = 0; n <= 50; n++) {
    const source = `compare "Old" "New"
~node pool "Pool" count=${n} was-count=50
node work "Work" count=30 on=pool
node late "Late" overflow-of=work`;
    const q = parseModel(source).objects[2];
    expect(q.chart?.count).toBe(Math.max(0, 30 - n));
    expect(q.beforeChart?.count).toBe(0);
  }
  expect(() => parseModel('node a "A" count=1')).toThrow();
  expect(() => parseModel('node a "A" count=6000\nunits a')).toThrow(/5,000/);
});
