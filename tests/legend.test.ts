import path from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LayoutLab } from '../src/engines/layout-engine';
import { renderSvg } from '../src/cli/svg';
import { compareSources } from '../src/dsl/compare';
import { checkSource } from '../src/dsl/compile';
import { layoutSlide, parseDeck, slideSvg } from '../src/dsl/slides';
import { legendNotes } from '../src/dsl/legend-notes';
import { projectScene } from '../src/dsl/project';
import { DslError, formatSource, parseModel } from '../src/dsl/syntax';
import { contrast, lineInk, resolveAppearance } from '../src/model/appearance';
import { normalize } from '../src/model/document';
import { withState, haloInk } from '../src/model/status';
import { drawnSwatch } from '../src/model/colors';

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

  it('carries an edge color through timelines, slides and compare (#751)', async () => {
    const example = (name: string) => readFileSync(`examples/${name}.draft`, 'utf8'),
      colored = (src: string, id: string) =>
        src.replace(new RegExp(`^(edge ${id} .*)$`, 'm'), '$1 color=rose shade=700'),
      before = (src: string, line: string) => src.replace(/^slide /m, `${line}\nslide `),
      inks = (svg: string, id: string) => [
        ...new Set(
          [...svg.matchAll(new RegExp(`data-id="${id}"`, 'g'))].flatMap(
            m => svg.slice(m.index, svg.indexOf('</g>', m.index)).match(/#[0-9A-F]{6}/g) ?? [],
          ),
        ),
      ],
      slide = async (src: string, id: string) => {
        const deck = parseDeck(src);
        return slideSvg(
          await layoutSlide(
            deck,
            deck.slides.find(s => s.id === id)!,
          ),
        );
      };
    // A timeline draws its links itself; a colored one takes the line ink, and the key counts it.
    const roadmap = colored(example('roadmap'), 'e1'),
      rose = lineInk(resolveAppearance(projectScene(checkSource(roadmap)).appearance), 'rose', 700);
    expect(
      inks(renderSvg(projectScene(checkSource(roadmap + 'legend blue "Build"\n'))), 'e1'),
    ).toContain(rose);
    expect(checkSource(roadmap + 'legend blue "Build"\n').diagnostics.map(d => d.code)).toContain(
      'legend-missing',
    );
    // …the same ink inside a colored group, and the quiet ink when a state fades it.
    const inGroup = roadmap.replace(/^(group plan .*)$/m, '$1 color=blue shade=500');
    expect(inGroup).not.toBe(roadmap);
    expect(inks(renderSvg(projectScene(checkSource(inGroup))), 'e1')).toContain(rose);
    const faded = projectScene(checkSource(roadmap + 'state focus "Focus" rest=dim flags\n'));
    expect(inks(renderSvg(withState(faded, 'focus')), 'e1')).not.toContain(rose);
    // A slide keeps a swatch that only a drawn line wears.
    expect(
      await slide(
        before(colored(example('slides/tour'), 'e3'), 'legend rose "Write path"'),
        'plat',
      ),
    ).toContain('Write path');
    // …and drops it on a slide that hides that line.
    expect(
      await slide(before(colored(example('slides/tour'), 'e3'), 'legend rose "Write path"'), 'all'),
    ).not.toContain('Write path');
    // A collapse that merges a colored and a plain edge draws it plain, whichever comes first.
    const cluster = colored(example('slides/cluster'), 'e4'),
      swapped = cluster.replace(/^(edge e3 .*)\n(edge e4 .*)$/m, '$2\n$1');
    expect(swapped).not.toBe(cluster);
    expect((await slide(cluster, 'overview')).match(/#70364B/g)).toBeNull();
    expect((await slide(swapped, 'overview')).match(/#70364B/g)).toBeNull();
    // …and drops a key only that color filled; `shade=500` spelled out is the default.
    expect(
      await slide(
        before(colored(example('slides/cluster'), 'e3'), 'legend rose "Failure path"'),
        'overview',
      ),
    ).not.toContain('Failure path');
    const both = colored(colored(example('slides/cluster'), 'e3'), 'e4').replace(
      /^(edge e4 .*) shade=700$/m,
      '$1 shade=500',
    );
    expect(both).toMatch(/^edge e3 .* shade=700$/m);
    expect(
      (await slide(both.replace(/^(edge e3 .*) shade=700$/m, '$1'), 'overview')).match(/#994F6A/g),
    ).not.toBeNull();
    // compare drops a removed line's color when the newer file no longer defines it.
    const basil = 'theme-color basil shade=600 fill="#4F7A34" stroke="#3B5E25" ink="#FFFFFF"\n',
      merged = compareSources(
        `node a "A"\nnode b "B"\n${basil}edge e a -> b color=basil shade=600\n`,
        'node a "A"\nnode b "B"\n',
      );
    expect(merged).toMatch(/^-edge e a -> b$/m);
    // A color the newer file still defines, or a built-in one, stays.
    expect(
      compareSources(
        `${basil}node a "A"\nnode b "B"\nedge e a -> b color=basil shade=600\n`,
        `${basil}node a "A"\nnode b "B"\n`,
      ),
    ).toMatch(/^-edge e a -> b color=basil shade=600$/m);
    expect(
      compareSources(
        'node a "A"\nnode b "B"\nedge e a -> b color=rose\n',
        'node a "A"\nnode b "B"\n',
      ),
    ).toMatch(/^-edge e a -> b color=rose$/m);
    expect(() => checkSource(merged)).not.toThrow();
  });

  // The paint a line draws in and the key that explains it come from one decision (#751, round 3).
  const example = (name: string) => readFileSync(`examples/${name}.draft`, 'utf8'),
    paintLine = (src: string, id: string, paint = 'color=rose shade=700') => {
      const out = src.replace(new RegExp(`^(edge ${id} .*)$`, 'm'), `$1 ${paint}`);
      expect(out).not.toBe(src);
      return out;
    },
    keyed = (src: string) => src.replace(/^slide /m, 'legend rose "Failure path"\nslide '),
    inksOf = (svg: string, id: string) =>
      [...svg.matchAll(new RegExp(`data-id="${id}"`, 'g'))].flatMap(
        m => svg.slice(m.index, svg.indexOf('</g>', m.index)).match(/#[0-9A-F]{6}/g) ?? [],
      ),
    /** The casing stroke under a line, or none. */
    casingOf = (svg: string, id: string) => {
      const at = svg.indexOf(`data-id="${id}"`);
      return (
        /class="edge-casing"[^>]*stroke="(#[0-9A-F]{6})"/.exec(
          svg.slice(at, svg.indexOf('</g>', at)),
        )?.[1] ?? '#000000'
      );
    },
    slideOf = async (src: string, id: string) => {
      const deck = parseDeck(src);
      return slideSvg(
        await layoutSlide(
          deck,
          deck.slides.find(s => s.id === id)!,
        ),
      );
    },
    show = (src: string, from: string, to: string) => {
      expect(src).toContain(from);
      return src.replace(from, to);
    };

  it('keeps symbol keys in shared slide views without treating them as color keys', async () => {
    const src = `node a "Data" icon=database color=blue
legend icon database "Storage key"
legend image "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAL0lEQVR4nGNgQALdViz/QZgBGwBJ/F8vC8YYipAlMRRhk0RRRFABQSuIciQ+bwIAN09fcfBZr5EAAAAASUVORK5CYII=" "Review marker"
`;
    const svg = await slideOf(
      `deck "Keys"
${src}slide first "One"
show all
`,
      'first',
    );
    expect.soft(svg.includes('Storage key')).toBe(true);
    expect.soft(svg.includes('Review marker')).toBe(true);
    expect.soft(checkSource(src).diagnostics.map(d => d.code)).not.toContain('legend-missing');
  });

  it('keeps a colored timeline link visible on a group of the same color (X12)', () => {
    const src = paintLine(
      example('roadmap').replace(/^(group plan .*)$/m, '$1 color=rose shade=700'),
      'e1',
    );
    const doc = projectScene(checkSource(src)),
      look = resolveAppearance(doc.appearance),
      fill = drawnSwatch(doc, look, 'plan', 'group').fill,
      inks = inksOf(renderSvg(doc), 'e1');
    expect(inks).toContain(lineInk(look, 'rose', 700));
    expect(inks.some(c => contrast(c, fill) >= 3)).toBe(true);
  });

  it('drops the key of a line that slide focus= fades (X13)', async () => {
    const src = show(
      keyed(paintLine(paintLine(example('slides/cluster'), 'e3'), 'e4')),
      'show users lb cluster bucket collapse=ns_shop,ns_data,ns_ops',
      'show users lb cluster bucket collapse=ns_shop,ns_data,ns_ops focus=users,lb',
    );
    expect(await slideOf(src, 'overview')).not.toContain('Failure path');
  });

  it('keeps the key of a line that slide focus= draws in color (X13)', async () => {
    const src = show(
      keyed(paintLine(example('slides/tour'), 'e1')),
      'show platform context=1 map=on',
      'show platform context=1 map=on focus=api,web',
    );
    const svg = await slideOf(src, 'plat');
    expect(svg).toMatch(/#70364B/);
    expect(svg).toContain('Failure path');
  });

  it('keeps a routed colored line visible in a group of the same color (R1)', () => {
    const src = [
      'group g "Payments" color=rose shade=700',
      'node a "Charge" in=g',
      'node b "Retry" in=g',
      'edge e1 a -> b "fails" color=rose shade=700 tail=diamond',
      '',
    ].join('\n');
    const doc = projectScene(checkSource(src)),
      look = resolveAppearance(doc.appearance),
      fill = drawnSwatch(doc, look, 'g', 'group').fill,
      svg = renderSvg(doc);
    expect(contrast(lineInk(look, 'rose', 700), fill)).toBeLessThan(3);
    expect(inksOf(svg, 'e1')).toContain(lineInk(look, 'rose', 700));
    expect(contrast(casingOf(svg, 'e1'), fill)).toBeGreaterThanOrEqual(3);
    // Each casing end mark is defined, faces the way the mark on top of it does, and is wider,
    // so it rims that mark. The label sits on the casing too.
    const mark = (cls: string, end: string, attr: string) => {
      const ref = new RegExp(`class="${cls}"[^>]*${end}="url\\(#([^)]+)\\)"`).exec(svg)?.[1];
      return new RegExp(`<marker id="${ref}"[\\s\\S]*?${attr}="([^"]+)"`).exec(svg)?.[1];
    };
    for (const end of ['marker-start', 'marker-end']) {
      expect(mark('edge-casing', end, 'orient')).toBe(
        mark('edge-stroke', end, 'orient') ?? 'missing',
      );
      expect(Number(mark('edge-casing', end, 'markerWidth'))).toBeGreaterThan(
        Number(mark('edge-stroke', end, 'markerWidth')),
      );
      expect(Number(mark('edge-casing', end, 'stroke-width'))).toBeGreaterThan(
        Number(mark('edge-stroke', end, 'stroke-width')),
      );
    }
    expect(/<rect [^>]*fill="([^"]+)"/.exec(svg.slice(svg.indexOf('data-id="e1"')))?.[1]).toBe(
      casingOf(svg, 'e1'),
    );
  });

  it('keeps a plain line and its label readable in a dark group (#978)', () => {
    const src = [
      'group g "Support agents" color=rose shade=700',
      'node a "Triage" in=g',
      'node b "General queue" in=g',
      'node c "Outside"',
      'node d "Also outside"',
      'edge e1 a -> b "other"',
      'edge e2 c -> d "plain"',
      '',
    ].join('\n');
    const doc = projectScene(checkSource(src)),
      look = resolveAppearance(doc.appearance),
      fill = drawnSwatch(doc, look, 'g', 'group').fill,
      svg = renderSvg(doc);
    expect(contrast(look.connection, fill)).toBeLessThan(4.5);
    // The line inside the dark group reads on its casing, and so does its label.
    expect(contrast(look.connection, casingOf(svg, 'e1'))).toBeGreaterThanOrEqual(4.5);
    expect(/<rect [^>]*fill="([^"]+)"/.exec(svg.slice(svg.indexOf('data-id="e1"')))?.[1]).toBe(
      casingOf(svg, 'e1'),
    );
    // A plain line on the canvas keeps the theme's own line, with no casing.
    const at = svg.indexOf('data-id="e2"');
    expect(svg.slice(at, svg.indexOf('</g>', at))).not.toContain('edge-casing');
  });

  it('keeps a colored line visible where it crosses a dark group between its ends (C5)', () => {
    const src = [
      'group outer "Platform" color=rose shade=700',
      'group g1 "Left" in=outer color=slate shade=100',
      'group g2 "Right" in=outer color=slate shade=100',
      'node a "A" in=g1',
      'node b "B" in=g2',
      'edge e1 a -> b "sync" color=rose shade=700',
      '',
    ].join('\n');
    const doc = projectScene(checkSource(src)),
      look = resolveAppearance(doc.appearance),
      fill = drawnSwatch(doc, look, 'outer', 'group').fill,
      svg = renderSvg(doc);
    expect(contrast(lineInk(look, 'rose', 700), fill)).toBeLessThan(3);
    expect(inksOf(svg, 'e1')).toContain(lineInk(look, 'rose', 700));
    expect(contrast(casingOf(svg, 'e1'), fill)).toBeGreaterThanOrEqual(3);
  });

  it('keys a slide line row by the ink its lines draw, wherever the row is written (X4, X5)', async () => {
    const src = [
      'deck "Keys"',
      'node a "Alpha" color=rose',
      'node b "Beta"',
      'node c "Gamma"',
      'node d "Delta"',
      'edge e1 a -> b',
      'edge e2 b -> c "retry" color=rose shade=700',
      'edge e3 c -> d "other" color=rose shade=500',
      'legend line solid "Retry path" color=rose shade=700',
      'slide node "A rose node"',
      'show a b',
      'slide shade "Only rose 500"',
      'show c d',
      'slide drawn "The retry line"',
      'show b c',
      'slide local "A row on the slide, the line faded"',
      'show b c d focus=c,d',
      'legend line solid "Other path" color=rose shade=500',
      '',
    ].join('\n');
    expect(await slideOf(src, 'node')).not.toContain('Retry path');
    expect(await slideOf(src, 'shade')).not.toContain('Retry path');
    expect(await slideOf(src, 'drawn')).toContain('Retry path');
    expect(await slideOf(src, 'local')).toContain('Other path');
    expect(await slideOf(show(src, 'focus=c,d', 'focus=b'), 'local')).not.toContain('Other path');
  });

  it('drops a model swatch no drawn object wears before a slide row of its color (X8)', async () => {
    const src = [
      'deck "Store"',
      'node api "API"',
      'node db "DB"',
      'node worker "Worker" color=blue',
      'edge e1 api -> db',
      'legend blue "Background components"',
      'slide store "Store"',
      'show api db',
      'node cache "Cache" color=blue',
      'legend blue "Local cache"',
      '',
    ].join('\n');
    const svg = await slideOf(src, 'store');
    expect(svg).toContain('Local cache');
    expect(svg).not.toContain('Background components');
  });

  it('keeps a colored handoff visible across a lane that holds neither end (X9)', () => {
    const src = show(
      show(
        readFileSync(path.join(__dirname, '../examples/support-lanes.draft'), 'utf8'),
        'group agents "Support agents" color=mint',
        'group agents "Support agents" color=rose shade=700',
      ),
      'edge e10 refund -> resolved',
      'edge e10 refund -> resolved color=rose shade=700',
    );
    const doc = projectScene(checkSource(src)),
      look = resolveAppearance(doc.appearance),
      fill = drawnSwatch(doc, look, 'agents', 'group').fill,
      svg = renderSvg(doc);
    expect(contrast(lineInk(look, 'rose', 700), fill)).toBeLessThan(3);
    expect(contrast(casingOf(svg, 'e10'), fill)).toBeGreaterThanOrEqual(3);
  });

  it('rings a timeline link as it rings a routed line (X14)', () => {
    const src =
      paintLine(paintLine(example('roadmap'), 'e1'), 'e4') +
      'state pin "Critical links" rest=plain e1 e4\n';
    const doc = withState(projectScene(checkSource(src)), 'pin'),
      ring = haloInk(resolveAppearance(doc.appearance));
    expect(inksOf(renderSvg(doc), 'e4')).toContain(ring);
    expect(inksOf(renderSvg(doc), 'e1')).toContain(ring);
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
    expect(codes('+node d "D"\n' + three + 'edge e1 a -> b color=rose\n')).toContain(
      'line-color-in-diff',
    );
    expect(() => parseModel(three + 'edge e1 a -> b color=auto\n')).toThrow(/no color=auto/);
    // A theme-color an edge or a key line names must be defined, and a key line appears once.
    expect(() => parseModel(three + 'edge e1 a -> b color=brand\n')).toThrow(/Unknown color brand/);
    expect(() =>
      parseModel(three + 'legend line solid "a" color=rose\nlegend line solid "b" color=rose\n'),
    ).toThrow();
    expect(() =>
      parseModel(three + 'legend line solid "a" color=rose\nlegend line solid "b" color=blue\n'),
    ).not.toThrow();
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
