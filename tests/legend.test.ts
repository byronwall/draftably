import { describe, expect, it } from 'vitest';
import { LayoutLab } from '../src/engines/layout-engine';
import { renderSvg } from '../src/cli/svg';
import { checkSource } from '../src/dsl/compile';
import { legendNotes } from '../src/dsl/legend-notes';
import { projectScene } from '../src/dsl/project';
import { DslError, formatSource, parseModel } from '../src/dsl/syntax';
import { resolveAppearance } from '../src/model/appearance';
import { normalize } from '../src/model/document';
import { lineInk } from '../src/model/status';

const SOURCE = `diagram "Keyed" version=1
theme-color brand shade=500 fill="#405D48" stroke="#2F4535" ink="#FFFFFF"
node api "API" color=blue
node db "Postgres" color=brand
legend blue "Public entry points"
legend brand "Data stores"
legend red "Failure path" shade=600
`;

describe('legend', () => {
  it('warns when a swatch shade matches no node of its family', () => {
    const notes = legendNotes(
      parseModel(`diagram "K" version=1
node drop "Dropped" color=rose shade=200
node api "API" color=blue
legend rose "Dropped when nobody waits"
legend blue "Entry points"
legend violet "Unused family"
`),
    );
    expect(notes.map(n => [n.line, n.message])).toEqual([
      [4, 'legend rose is shade 500; rose nodes use 200. Add `shade=200`.'],
    ]);
  });

  it('warns on heading prose: a long subtitle and a note with no near=', () => {
    const notes = legendNotes(
      parseModel(`diagram "K" version=1
subtitle "${'word '.repeat(40)}"
note "Context the drawing should say"
note "Beside the API" near=api
node api "API"
`),
    );
    expect(notes.map(n => [n.code, n.line])).toEqual([
      ['heading-prose', undefined],
      ['heading-prose', 3],
    ]);
  });

  it('reads entries in file order, with optional shades', () => {
    expect(parseModel(SOURCE).appearance.legend).toEqual([
      { family: 'blue', label: 'Public entry points' },
      { family: 'brand', label: 'Data stores' },
      { family: 'red', label: 'Failure path', shade: 600 },
    ]);
  });

  it('reports bad entries on their line', () => {
    const line = (source: string) => {
      try {
        parseModel(source);
      } catch (error) {
        return (error as DslError).line;
      }
      return 0;
    };
    expect(line('node a "A"\nlegend teal-ish "x"\n')).toBe(2);
    expect(line('node a "A"\nlegend blue\n')).toBe(2);
    expect(line('legend blue "A"\nlegend blue "B"\n')).toBe(2);
    expect(line('node a "A"\nlegend auto "x"\n')).toBe(2);
  });

  it('keeps line entries through normalize and an editor relayout', async () => {
    const doc = projectScene(
      checkSource(`diagram "K" version=1
node a "A"
node b "B"
edge e1 a -> b kind=async color=rose shade=700
legend line dashed "Today's signal" color=rose shade=700
`),
    );
    const line = { line: 'dashed', label: "Today's signal", color: 'rose', shade: 700 };
    expect(normalize(JSON.parse(JSON.stringify(doc))).appearance.legend).toEqual([line]);
    // The editor normalizes each engine result; this threw before line entries were accepted.
    const { document: after } = await LayoutLab.compute(doc, { mode: 'rebuild' });
    expect(normalize(after).appearance.legend).toEqual([line]);
    expect(normalize(after).graph.edges[0]).toMatchObject({ color: 'rose', shade: 700 });
  });

  it('draws an edge color= on its line, ends and label, and in its key row (#751)', () => {
    const source = `diagram "K" version=1
node a "A"
node b "B"
node c "C"
edge e1 a -> b "fails" color=rose
edge e2 b -> c "ok"
legend line solid "Failure path" color=rose
`;
    const svg = renderSvg(projectScene(checkSource(source))),
      look = resolveAppearance(projectScene(checkSource(source)).appearance),
      rose = lineInk(look, 'rose');
    expect(rose).not.toBe(look.connection);
    const group = svg.slice(
      svg.indexOf('data-id="e1"'),
      svg.indexOf('</g>', svg.indexOf('data-id="e1"')),
    );
    expect(group).toContain(`stroke="${rose}"`);
    expect(group).toMatch(new RegExp(`<text[^>]*fill="${rose}"[^>]*>fails<`));
    const marker = group.match(/marker-end="url\(#([^)]+)\)"/)![1];
    expect(svg).toMatch(new RegExp(`<marker id="${marker}"[^>]*>[^]*?stroke="${rose}"`));
    // The key's line takes the same ink, and the plain line keeps the theme's.
    expect(svg.match(new RegExp(`<line[^>]*stroke="${rose}"`, 'g'))?.length).toBeGreaterThan(0);
    expect(svg).toContain(`stroke="${look.connection}"`);
  });

  it('keys, counts and drops edge colors as it does node colors (#751)', () => {
    const codes = (source: string) => checkSource(source).diagnostics.map(d => d.code);
    const three = 'node a "A"\nnode b "B"\nnode c "C"\n';
    // An edge color with no row is missing from a key that names other colors.
    expect(codes(three + 'edge e1 a -> b color=rose\nlegend amber "Waits"\n')).toContain(
      'legend-missing',
    );
    expect(
      codes(three + 'edge e1 a -> b color=rose\nlegend line solid "Fails" color=rose\n'),
    ).not.toContain('legend-missing');
    // Edge colors count with node colors toward too many.
    expect(
      codes(
        three +
          'node d "D" color=amber\nnode f "F" color=teal\nnode g "G" color=violet\nedge e1 a -> b color=rose\n',
      ),
    ).not.toContain('many-colors');
    expect(
      codes(
        three +
          'node d "D" color=amber\nnode f "F" color=teal\nnode g "G" color=violet\nedge e1 a -> b color=rose\nedge e2 b -> c color=blue\n',
      ),
    ).toContain('many-colors');
    // A diff draws change colors only, so it says the line color is dropped.
    expect(codes(three + '+edge e1 a -> b\nedge e2 b -> c color=rose\n')).toContain(
      'line-color-in-diff',
    );
    expect(codes('compare "main" "PR"\n' + three + 'edge e1 a -> b color=rose\n')).toContain(
      'line-color-in-diff',
    );
    expect(() => parseModel(three + 'edge e1 a -> b color=auto\n')).toThrow(/no color=auto/);
    expect(() => parseModel(three + 'edge e1 a -> b shade=700\n')).toThrow(
      /shade= sets the shade of color=/,
    );
  });

  it('survives projection, JSON and formatting, and draws under the SVG', () => {
    const doc = projectScene(checkSource(SOURCE));
    expect(normalize(JSON.parse(JSON.stringify(doc))).appearance.legend).toHaveLength(3);
    expect(formatSource(SOURCE)).toContain('legend red "Failure path" shade=600');
    const svg = renderSvg(doc);
    expect(svg).toContain('Public entry points');
    expect(svg).toContain('Failure path');
  });

  it('never moves anything', () => {
    const plain = SOURCE.split('\n')
      .filter(l => !l.startsWith('legend'))
      .join('\n');
    const at = (s: string) => checkSource(s).objects.map(o => [o.id, o.x, o.y]);
    expect(at(SOURCE)).toEqual(at(plain));
  });
});
