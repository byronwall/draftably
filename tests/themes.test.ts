import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderSvg } from '../src/cli/svg';
import { checkSource, compile } from '../src/dsl/compile';
import { sceneConflicts } from '../src/dsl/conflicts';
import { canonicalGeometry, projectScene } from '../src/dsl/project';
import { parseModel, printSource, readSource } from '../src/dsl/syntax';
import { translateEdit } from '../src/dsl/translate';
import {
  BUILT_IN_FAMILIES,
  contrast,
  CONTRAST,
  forScheme,
  linkInk,
  luminance,
  panelSwatch,
  PRESETS,
  resolveAppearance,
  SHADES,
  swatchFor,
  THEME_IDS,
} from '../src/model/appearance';
import { drawnSwatch } from '../src/model/colors';
import { normalize } from '../src/model/document';
import { groupHeaderFor, groupTitleAt, wordsRect } from '../src/model/labels';
import { FACES, measureText, wrapLines } from '../src/model/fonts';
import { setEdge } from '../src/model/edits';
import { clone } from '../src/model/geometry';
import { visibleRects } from '../src/dsl/project';
import { computeRoutes } from '../src/model/routes';
import type { Diagram } from '../src/model/types';

const proof = readFileSync(path.join(__dirname, '../examples/theme-proof.draft'), 'utf8');
const withTheme = (source: string, line: string) => source.replace(/^theme .*$/m, line);

function edit(source: string, fn: (d: Diagram) => void, label = 'Edit', selection: string[] = []) {
  const scene = checkSource(source),
    before = projectScene(scene),
    after = clone(before);
  fn(after);
  const result = translateEdit({
    source: readSource(source),
    scene,
    before,
    after,
    label,
    selection,
  });
  return printSource(result.source);
}

describe('type metrics', () => {
  it('measures and wraps from the stored font tables', () => {
    const serif = resolveAppearance({ theme: 'fieldnotes', overrides: {}, colors: [] }).title;
    expect(measureText('Covered', serif)).toBeGreaterThan(40);
    expect(wrapLines('Triage the request and check the service contract', 164, serif)).toEqual([
      'Triage the request and',
      'check the service',
      'contract',
    ]);
    // A word longer than the line breaks by character.
    const parts = wrapLines('Maintenanceverificationreport', 128, serif);
    expect(parts.length).toBe(2);
    expect(parts.every(p => measureText(p, serif) <= 128)).toBe(true);
  });

  it('sizes nodes from the theme padding and title type', () => {
    const height = (theme: string, id = 'quote') =>
      checkSource(withTheme(proof, `theme ${theme}`)).byId.get(id)!.h;
    // Drafting keeps the original 56px single-line node: 16px line + 2 × 20px padding.
    expect(height('drafting')).toBe(56);
    expect(height('fieldnotes')).toBe(19 + 2 * 22);
    expect(height('ink')).toBeGreaterThan(height('fieldnotes'));
    // Wider serif titles wrap sooner: two lines here.
    expect(height('fieldnotes', 'request')).toBe(2 * 19 + 2 * 22);
  });

  it('reserves group header room for the theme title', () => {
    const scene = checkSource(proof),
      field = scene.byId.get('field')!,
      dispatch = scene.byId.get('dispatch')!;
    expect(scene.look.groupHeader).toBe(19 + 32);
    expect(dispatch.y - field.y).toBeGreaterThanOrEqual(scene.look.groupHeader);
  });

  it('keeps an explicit size exact and reports a title that overflows it', () => {
    const scene = checkSource(
      proof.replace('size triage width=200 height=104', 'size triage width=160 height=56'),
    );
    const triage = scene.byId.get('triage')!;
    expect([triage.w, triage.h]).toEqual([160, 56]);
    expect(scene.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'text-overflow', ids: ['triage'], line: 35 }),
    );
    expect(checkSource(proof).diagnostics.some(d => d.code === 'text-overflow')).toBe(false);
  });

  it('raises an auto height to min-height for boxes, diamonds and cells, with height=auto only', () => {
    const h = (source: string) => checkSource(source).byId.get('a')!.h;
    expect(h('node a "Build"\nsize a width=140 height=auto min-height=90')).toBe(90);
    expect(h('node a "Build"\nsize a width=140 height=auto min-height=24')).toBe(
      h('node a "Build"\nsize a width=140 height=auto'),
    );
    expect(h('node a "Ok?" shape=diamond\nsize a width=90 height=auto min-height=150')).toBe(150);
    expect(
      h(
        'group g "G"\nlayout g cells\nnode a "A" in=g\nnode b "B" in=g\nsize a width=140 height=auto min-height=90',
      ),
    ).toBe(90);
    expect(() => checkSource('node a "Build"\nsize a width=140 height=60 min-height=90')).toThrow(
      /min-height/,
    );
  });

  it('compiles the same geometry every time', () => {
    const a = canonicalGeometry(projectScene(checkSource(proof))),
      b = canonicalGeometry(projectScene(checkSource(proof)));
    expect(a).toEqual(b);
  });
});

describe('appearance in the file', () => {
  it('reads the theme line and its overrides', () => {
    const m = parseModel(
      'theme signal padding-x=20 padding-y=10 radius=2 title-font=serif annotation-font=mono canvas="#fafafa"',
    );
    expect(m.appearance).toEqual({
      theme: 'signal',
      overrides: {
        paddingX: 20,
        paddingY: 10,
        radius: 2,
        titleFont: 'serif',
        annotationFont: 'mono',
        canvas: '#FAFAFA',
      },
      colors: [],
    });
    expect(parseModel('node a "A"').appearance.theme).toBe('drafting');
  });

  it('keeps every style setting through an edit, with any theme', () => {
    const line =
      'theme drafting detail-font=mono icon-style=tile title-align=left edge-labels=pill group-line=dashed group-title=border grid=dots';
    const source = `${line}\ngroup g "Edge"\nnode a "API\\nauth" in=g icon=server\nnode b "B"\nedge e a -> b "calls"\n`;
    const { diagnostics } = checkSource(source);
    expect(diagnostics.filter(d => d.level !== 'info')).toEqual([]);
    // The menu writes the theme line again: all six settings and the font must come back.
    const out = edit(source, d => (d.appearance.overrides.radius = 4));
    const words = (s: string) => s.split('\n')[0].split(' ').sort();
    expect(words(out)).toEqual(words(`${line} radius=4`));
    const svg = renderSvg(projectScene(checkSource(source)));
    for (const mark of ['page-dots', 'edge-label-pill', 'stroke-dasharray'])
      expect(svg).toContain(mark);
    expect(() => parseModel('theme cards grid=lines')).toThrow('grid=none|dots');
  });

  it('draws a light theme on a dark canvas with dark surfaces, and moves no box', () => {
    const body =
        'group g "Outer"\ngroup h "Inner" color=blue\nnode a "A" in=g\nnode b "B" in=h\nedge e a -> b "calls"',
      boxes = (s: string) => canonicalGeometry(projectScene(checkSource(s)));
    for (const theme of THEME_IDS.filter(t => !PRESETS[t].dark)) {
      const file = `theme ${theme} canvas="#0B0B0F"\n${body}`,
        doc = projectScene(checkSource(file)),
        look = resolveAppearance(doc.appearance);
      for (const [id, kind] of [
        ['a', 'node'],
        ['b', 'node'],
        ['g', 'group'],
        ['h', 'group'],
      ] as const) {
        const { fill, ink } = drawnSwatch(doc, look, id, kind);
        expect(luminance(fill), `${theme} ${id}`).toBeLessThan(0.1);
        expect(contrast(ink, fill), `${theme} ${id}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(boxes(file)).toEqual(boxes(`theme ${theme}\n${body}`));
    }
  });

  it('draws only words, chips and colored boxes in bare, each at the same size', () => {
    const file = (color = '') =>
        `theme bare\nnode a "API" icon=server\nnode b "Orders\\nchecks stock"${color}\nnode c "Paid?" shape=pill\nedge e1 a -> b\nedge e2 b -> c head=arrow\nedge e3 a -> c color=blue`,
      draw = (s: string) => {
        const doc = projectScene(checkSource(s));
        return { doc, svg: renderSvg(doc) };
      },
      shapes = (svg: string) => svg.match(/class="shape"/g)?.length,
      plain = draw(file()),
      colored = draw(file(' color=blue'));
    expect(shapes(plain.svg)).toBe(1);
    expect(shapes(colored.svg)).toBe(2);
    expect(colored.doc.layout.nodes).toEqual(plain.doc.layout.nodes);
    // The plain line has no head; the written and the colored one do.
    expect(plain.svg.match(/marker-end/g)).toHaveLength(2);
    // The box is no wider than its words need.
    const look = resolveAppearance(plain.doc.appearance);
    expect(plain.doc.layout.nodes.b.w).toBeLessThan(
      measureText('checks stock', look.detail) + 2 * look.paddingX + 3,
    );
  });

  it('keeps the participants of a sequence in boxes in bare', () => {
    const shapes = (theme: string) =>
      renderSvg(
        projectScene(
          checkSource(
            `theme ${theme}\nlayout root sequence\nnode a "A"\nnode b "B"\nedge e a -> b "x"`,
          ),
        ),
      ).match(/class="shape"/g)?.length;
    expect(shapes('bare')).toBe(shapes('drafting'));
  });

  it('runs a line on to the words of a bare node that grew for its lines', () => {
    const doc = projectScene(
        checkSource(
          'theme bare\nnode hub "Hub" icon=server\nnode top "Top"\n' +
            [1, 2, 3, 4, 5].map(i => `node n${i} "Box ${i}"\nedge e${i} hub -> n${i}`).join('\n') +
            '\nedge t top -> hub from=bottom to=top\nlayout root flow direction=right',
        ),
      ),
      hub = doc.layout.nodes.hub,
      words = wordsRect(doc, 'hub', 'Hub', hub),
      { vg, rects } = visibleRects(doc),
      { routes } = computeRoutes(doc, vg, rects),
      end = routes.find(r => r.id === 't')!.points.at(-1)!,
      rights = routes.map(r => r.points).filter(([a, b]) => a.y === b.y && a.x < b.x),
      starts = rights.map(p => p[0]),
      faces = (y: number) => y >= words.y && y <= words.y + words.h;
    expect(hub.h).toBeGreaterThan(words.h + 20);
    expect(end.y).toBeCloseTo(words.y);
    // A line above or below the words has none to run on to, so it stops at the node's edge.
    expect(new Set(starts.map(p => faces(p.y))).size).toBe(2);
    for (const p of starts) expect(p.x).toBeCloseTo(faces(p.y) ? words.x + words.w : hub.x + hub.w);
  });

  it('moves no box when one node takes a color, for every node of every file', async () => {
    const dir = (d: string) => {
        const at = path.join(__dirname, d);
        return readdirSync(at).flatMap(f => (f.endsWith('.draft') ? [path.join(at, f)] : []));
      },
      moved: string[] = [];
    let count = 0;
    for (const f of [...dir('fixtures'), ...dir('../examples')]) {
      const file = readFileSync(f, 'utf8');
      if (/^(slide|panel) /m.test(file)) continue;
      const src = `theme bare\n${file.replace(/^theme .*$/m, '').replace(/ (color|shade)=\S+/g, '')}`,
        boxes = async (s: string) =>
          JSON.stringify((await compile(s)).objects.map(o => [o.id, o.x, o.y, o.w, o.h])),
        was = await boxes(src);
      for (const [line, id] of src.matchAll(/^node (\S+) ".*$/gm)) {
        if (line.includes('<<')) continue;
        count++;
        if ((await boxes(src.replace(line, `${line} color=blue`))) !== was)
          moved.push(`${path.basename(f)}: ${id}`);
      }
    }
    expect(moved).toEqual([]);
    expect(count).toBeGreaterThan(300);
  }, 60_000);

  it('draws a group as a panel with no line, except where the line sets it apart', () => {
    const svg = renderSvg(
        projectScene(
          checkSource(
            'theme shelves\ngroup g "Outer"\ngroup h "Inner" in=g\n+group k "New"\nnode a "A" in=h\nnode b "B" in=k',
          ),
        ),
      ),
      line = (id: string) =>
        new RegExp(`<g data-id="${id}"[^>]*>\\s*<rect class="shape"[^>]*stroke="([^"]+)"`).exec(
          svg,
        )![1];
    expect(line('g')).toBe('none');
    expect(line('h')).not.toBe('none');
    expect(line('k')).not.toBe('none');
  });

  it('closes up the default gaps with tight spacing and keeps a written gap', () => {
    const gap = (spacing: string, layout = '') => {
      const { byId } = checkSource(
          `${layout}\ntheme drafting spacing=${spacing}\ngroup g "G"\nnode a "A" in=g\nnode b "B" in=g`,
        ),
        [g, a, b] = ['g', 'a', 'b'].map(id => byId.get(id)!);
      return { between: b.y - a.y - a.h, side: a.x - g.x };
    };
    expect(gap('normal')).toEqual({ between: 24, side: 24 });
    expect(gap('tight')).toEqual({ between: 12, side: 14 });
    expect(gap('tight', 'layout g column').between).toBe(16);
    expect(gap('tight', 'layout g column gap=40').between).toBe(40);
  });

  it('follows a dark page in bare as in the default theme, and moves nothing', () => {
    const doc = projectScene(checkSource('theme bare\nnode a "A"\nnode b "B"\nedge e a -> b "to"')),
      dark = { ...doc, appearance: forScheme(doc.appearance, true) },
      boxes = (svg: string) => svg.replace(/#[0-9A-F]{6}/gi, '').replace(/data-theme="[^"]*"/, '');
    expect(resolveAppearance(dark.appearance).dark).toBe(true);
    expect(boxes(renderSvg(dark))).toBe(boxes(renderSvg(doc)));
  });

  it('writes the arrow out when bare would leave it off', () => {
    const source = 'theme bare\nnode a "A"\nnode b "B"\nedge e a -> b',
      arrow = edit(source, d => setEdge(d, 'e', { head: 'arrow' }));
    expect(arrow).toContain('edge e a -> b head=arrow');
    expect(edit(arrow, d => (d.graph.nodes[0].title = 'Z'))).toContain('head=arrow');
    // The default theme draws the arrow anyway, so nothing is written.
    const plain = source.replace('theme bare', 'theme ink');
    expect(edit(plain, d => setEdge(d, 'e', { head: 'arrow' }))).not.toContain('head=');
  });

  it('keeps a title on the frame line readable outside a dark or a pale group', () => {
    const svg = renderSvg(
      projectScene(
        checkSource(
          'theme cards\ngroup g "Outer" color=blue shade=900\ngroup h "Inner" in=g color=blue shade=100\nnode a "A" in=h',
        ),
      ),
    );
    const ink = (title: string) => new RegExp(`fill="(#\\w+)">${title}<`).exec(svg)![1];
    const look = resolveAppearance({ theme: 'cards', overrides: {}, colors: [] });
    expect(contrast(ink('Outer'), look.canvas)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink('Inner'), swatchFor(look, 'blue', 900).fill)).toBeGreaterThanOrEqual(4.5);
  });

  it('ends a line on a group beside the title on its frame, not on the words', () => {
    const scene = checkSource(
      'theme cards\nnode user "User"\ngroup g "Payments platform"\nnode api "API" in=g\nedge e user -> g "uses"\nlayout root column',
    );
    expect(sceneConflicts(scene).map(d => d.code)).not.toContain('edge-through-title');
  });

  it('checks a cells band the same way with either group title setting', () => {
    const codes = (place: string, title = 'Input fields', theme = 'blueprint') =>
      sceneConflicts(
        checkSource(
          `theme ${theme} group-title=${place}\nnode user "User"\ngroup g "${title}"\nnode a "ID" in=g\nnode b "Age" in=g\nnode c "Zip" in=g\nnode d "23" in=g\nnode e "32" in=g\nnode f "123" in=g\nedge e1 user -> b\nlayout g cells columns=3\nlayout root column`,
        ),
      ).map(d => d.code);
    expect(codes('inside')).toContain('edge-through-title');
    expect(codes('border')).toEqual(codes('inside'));
    // A line that passes beside the words is not on them.
    for (const place of ['inside', 'border'])
      expect(codes(place, 'Customers', 'cards')).not.toContain('edge-through-title');
  });

  it('dashes plain and removed groups, and leaves an added or a changed one solid', () => {
    const dashed = (mark: string, line = 'dashed') =>
      renderSvg(
        projectScene(
          checkSource(`theme cards group-line=${line}\n${mark}group g "G"\nnode a "A" in=g`),
        ),
      )
        .split('class="legend"')[0]
        .includes('stroke-dasharray="');
    expect([dashed(''), dashed('-')]).toEqual([true, true]);
    expect([dashed('', 'solid'), dashed('+'), dashed('~')]).toEqual([false, false, false]);
  });

  it('keeps nested titles on their frames apart in the large type of a slide', () => {
    const look = resolveAppearance({ theme: 'cards', overrides: {}, colors: [] }),
      large = resolveAppearance({ theme: 'cards', overrides: { scale: 3 }, colors: [] }),
      tab = (r: typeof look) => groupTitleAt({ title: 'Cloud' }, 400, r).tab!.h;
    for (const r of [look, large]) expect(groupHeaderFor(r)).toBeGreaterThanOrEqual(tab(r));
  });

  it('reports invalid appearance with its line', () => {
    expect(() => parseModel('node a "A"\ntheme parchment')).toThrow(
      /Line 2: Unknown theme parchment/,
    );
    expect(() => parseModel('theme signal padding-x=200')).toThrow(/padding-x from 4 to 48/);
    expect(() => parseModel('theme signal\ntheme blueprint')).toThrow(
      /Line 2: Duplicate declaration/,
    );
    expect(() => parseModel('theme-color brand fill=#123456')).toThrow(/double quotes/);
    expect(() => parseModel('node a "A" color=blue shade=550')).toThrow(/Expected shade=50\|100/);
    expect(() =>
      parseModel(
        'theme-color blue shade=100 fill="#eeeeee"\ntheme-color blue shade=100 ink="#000000"',
      ),
    ).toThrow(/Line 2: Duplicate declaration: theme-color:blue:100/);
  });

  it('defines custom families by shade and checks references', () => {
    const brand =
      'theme-color brand shade=100 fill="#EAF1ED" stroke="#9AB4A4" ink="#244431"\n' +
      'theme-color brand shade=800 fill="#244431" stroke="#244431" ink="#FFFFFF"\n';
    const m = parseModel(
      brand +
        'node context "Context" color=brand shade=100\nnode focus "Main step" color=brand shade=800',
    );
    expect(m.objects.map(o => [o.color, o.shade])).toEqual([
      ['brand', 100],
      ['brand', 800],
    ]);
    // An omitted shade means 500, which brand does not define.
    expect(() => parseModel(brand + 'node x "X" color=brand')).toThrow(
      /Line 3: brand has no shade 500 \(the default\); it defines 100, 800/,
    );
    expect(() => parseModel('node x "X" color=ocean')).toThrow(/Unknown color ocean/);
    expect(() => parseModel('theme-color ocean shade=100 fill="#ffffff"')).toThrow(
      /needs fill, stroke and ink/,
    );
    // Built-in shades accept partial overrides.
    const look = resolveAppearance(
      parseModel('theme-color blue fill="#405D48"\nnode a "A" color=blue').appearance,
    );
    expect(swatchFor(look, 'blue', undefined).fill).toBe('#405D48');
    expect(swatchFor(look, 'blue', 500).ink).toBe(swatchFor(resolveAppearance(), 'blue', 500).ink);
  });

  it('accepts the former Meld aliases as real families', () => {
    expect(
      parseModel('node a "A" color=teal\nnode b "B" color=orange').objects.map(o => o.color),
    ).toEqual(['teal', 'orange']);
  });

  it('projects appearance and shades, and survives JSON normalization', () => {
    const doc = projectScene(
      checkSource(
        'theme blueprint radius=2\ntheme-color brand shade=300 fill="#111111" stroke="#222222" ink="#FFFFFF"\nnode a "A" color=brand shade=300\nnode b "B" color=blue',
      ),
    );
    expect(doc.appearance.theme).toBe('blueprint');
    expect(doc.styles.a).toMatchObject({ color: 'brand', shade: 300 });
    expect(doc.styles.b.shade).toBeUndefined();
    const again = normalize(JSON.parse(JSON.stringify(doc)));
    expect(again.appearance).toEqual(doc.appearance);
    expect(again.styles.a.shade).toBe(300);
    expect(normalize({ graph: { nodes: [], edges: [] } }).appearance.theme).toBe('drafting');
    const bad = JSON.parse(JSON.stringify(doc));
    bad.styles.a.color = 'ocean';
    expect(() => normalize(bad)).toThrow(/unknown color/);
    bad.styles.a.color = 'blue';
    bad.styles.a.shade = 450;
    expect(() => normalize(bad)).toThrow(/unknown shade/);
  });
});

describe('palettes', () => {
  it('orders every built-in ramp from light to dark in every theme', () => {
    const lum = (hex: string) => contrast(hex, '#000000');
    for (const theme of THEME_IDS) {
      const look = resolveAppearance({ theme, overrides: {}, colors: [] });
      for (const family of BUILT_IN_FAMILIES) {
        const fills = SHADES.map(s => lum(swatchFor(look, family, s).fill));
        for (let i = 1; i < fills.length; i++)
          expect(fills[i], `${theme} ${family}`).toBeLessThan(fills[i - 1]);
      }
    }
  });

  it('meets the contrast targets on every shade, surface and connection', () => {
    for (const theme of THEME_IDS) {
      const look = resolveAppearance({ theme, overrides: {}, colors: [] });
      expect(contrast(look.node.fill, look.node.ink)).toBeGreaterThanOrEqual(7);
      expect(contrast(look.group.fill, look.group.ink)).toBeGreaterThanOrEqual(7);
      expect(contrast(look.canvas, look.text)).toBeGreaterThanOrEqual(7);
      expect(contrast(look.canvas, look.connection)).toBeGreaterThanOrEqual(CONTRAST.connection);
      expect(contrast(look.canvas, look.node.stroke)).toBeGreaterThanOrEqual(CONTRAST.outline);
      expect(contrast(look.canvas, look.group.stroke)).toBeGreaterThanOrEqual(CONTRAST.frame);
      // Notes and sequence panels set the theme's text and links on the quiet panel.
      const panel = panelSwatch(look).fill;
      expect(contrast(panel, look.text)).toBeGreaterThanOrEqual(7);
      expect(contrast(panel, linkInk(look, panel))).toBeGreaterThanOrEqual(CONTRAST.connection);
      for (const family of BUILT_IN_FAMILIES)
        for (const s of SHADES) {
          const c = swatchFor(look, family, s),
            label = `${theme} ${family} ${s}`;
          // Pale shades carry dark text; the rest carry white text, except bright warm 400–500.
          expect(contrast(c.fill, c.ink), label).toBeGreaterThanOrEqual(
            s <= 300 ? CONTRAST.paleInk : CONTRAST.darkInk,
          );
          if (s >= 600 || (s >= 400 && ['blue', 'green', 'red'].includes(family)))
            expect(c.ink, label).toBe('#FFFFFF');
          if (s === 500 && family === 'amber') expect(c.ink, label).not.toBe('#FFFFFF');
          // Every shape is visible on the canvas, by its fill or by its outline.
          expect(
            Math.max(contrast(c.fill, look.canvas), contrast(c.stroke, look.canvas)),
            label,
          ).toBeGreaterThanOrEqual(CONTRAST.outline);
        }
    }
    // The targets hold on a canvas the file overrides.
    const custom = resolveAppearance({
      theme: 'drafting',
      overrides: { canvas: '#DDDDDD' },
      colors: [],
    });
    expect(contrast(custom.canvas, custom.node.stroke)).toBeGreaterThanOrEqual(CONTRAST.outline);
  });

  it('gives each preset its own identity', () => {
    const signatures = THEME_IDS.map(t => {
      const p = PRESETS[t];
      return [p.canvas, p.primary[0], p.titleFont, p.paddingX].join();
    });
    expect(new Set(signatures).size).toBe(THEME_IDS.length);
    expect(PRESETS.fieldnotes.titleFont).toBe('serif');
    expect(PRESETS.blueprint.titleFont).toBe('mono');
  });
});

describe('appearance edits', () => {
  it('saves a shade as a repaint that moves nothing', () => {
    const text = edit(proof, d => (d.styles.dispatch.shade = 800));
    expect(text).toContain('node dispatch "Dispatch technician" in=field shade=800');
    const geometry = (s: string) => canonicalGeometry(projectScene(checkSource(s)));
    expect(geometry(text)).toEqual(geometry(proof));
    // Back to the default writes no attribute.
    expect(edit(text, d => delete d.styles.dispatch.shade)).toContain(
      'node dispatch "Dispatch technician" in=field\n',
    );
  });

  it('switches themes, keeping custom families and clearing built-in overrides', () => {
    const source =
      'diagram "D" version=1\ntheme fieldnotes padding-x=24\n# palette\ntheme-color blue shade=100 fill="#EEEEEE"\ntheme-color brand fill="#123456" stroke="#000000" ink="#FFFFFF"\nnode a "A" color=brand\n';
    const text = edit(source, d => {
      d.appearance = {
        theme: 'blueprint',
        overrides: {},
        colors: d.appearance.colors.filter(c => c.family === 'brand'),
      };
    });
    expect(text).toBe(
      'diagram "D" version=1\ntheme blueprint\n# palette\ntheme-color brand fill="#123456" stroke="#000000" ink="#FFFFFF"\nnode a "A" color=brand\n',
    );
  });

  it('adds a theme line and padding to a file without one', () => {
    const text = edit('diagram "D" version=1\nnode a "A"\n', d => {
      d.appearance.overrides.paddingY = 14;
    });
    expect(text).toBe('diagram "D" version=1\ntheme drafting padding-y=14\nnode a "A"\n');
    expect(checkSource(text).byId.get('a')!.h).toBe(16 + 28);
  });
});

describe('CLI SVG', () => {
  it('draws with the theme and embeds the fonts it uses', () => {
    const svg = renderSvg(projectScene(checkSource(proof)));
    expect(svg).toContain(`fill="${PRESETS.fieldnotes.canvas}"`);
    expect(svg).toContain(`@font-face{font-family:'${FACES['serif-600'].family}'`);
    expect(svg).toContain('<path d="M'); // the diamond
    expect(svg).toContain('<tspan');
    expect(svg).toContain('>portal</text>');
    expect(svg).not.toContain(`font-family:'${FACES['mono-500'].family}'`);
  });
});

describe('levels', () => {
  const doc = (src: string) => projectScene(checkSource(src)),
    at = (src: string) => Object.fromEntries(visibleRects(doc(src)).rects);
  it('sizes a node by its level and draws count= as dots', () => {
    const src =
        'theme bare\nnode a "Same" icon=user size=large\nnode b "Same" icon=user\nnode c "Same" icon=user size=small\nnode d "" shape=dot count=9',
      n = at(src);
    expect(n.a.w).toBeGreaterThan(n.b.w);
    expect(n.b.w).toBeGreaterThan(n.c.w);
    expect(renderSvg(doc(src)).match(/<circle /g)!.length).toBeGreaterThanOrEqual(9);
  });
  it.each([
    ['node a "A" shape=dot count=N', /number from 2 to 99/],
    ['node a "A" shape=dot count=100', /number from 2 to 99/],
    ['node a "A" shape=dot icon=user', /icon/],
    ['group g "G"\nlayout g cells\nnode a "A" in=g shape=marker size=large', /Remove it from/],
    ['node a "A" shape=code size=large <<T\nx\nT', /Remove it from/],
    ['node a "A"\nnode b "B"\nedge e a -> b icon=lock', /Add a label/],
    ['layout root sequence\nnode a "A"\nnode b "B"\nedge e a -> b "x" icon=lock', /no icon/],
    [
      'layout root timeline\ngroup g "G"\nnode a "A" at=2025-01-01 in=g\nnode b "B" at=2025-01-20 in=g\nedge e a -> b "x" icon=lock',
      /no icon/,
    ],
  ])('refuses %j', (src, why) => expect(() => checkSource(src)).toThrow(why));

  it.each([
    ['node a "A" size=large', []],
    ['layout root sequence\nnode a "A" size=large', ['size-ignored']],
    ['layout root sequence\ngroup g "G"\nnode a "A" size=large in=g', ['size-ignored']],
    ['group g "G"\nlayout g cells\nnode a "A" size=large in=g', ['size-ignored']],
    [
      'group t "T"\nlayout t timeline\ngroup g "G" in=t\nnode a "A" at=2025-01-01 size=large in=g',
      ['size-ignored'],
    ],
    ['layout root engine=tree root=a stagger=on\nnode a "A"', []],
    ['layout root engine=layered stagger=on\nnode a "A"', ['layout-attribute']],
    ['layout root engine=layered stagger=off\nnode a "A"', []],
  ])('warns when size= or stagger= does nothing: %j', (src, codes) =>
    expect(
      parseModel(src).warnings.flatMap(w =>
        w.code === 'size-ignored' || w.code === 'layout-attribute' ? [w.code] : [],
      ),
    ).toEqual(codes),
  );

  it('draws a dot with its words inside its own room, and no badge or stack', () => {
    const d = doc('node a "Nine sites" shape=dot count=9\nnode b "Next"'),
      svg = renderSvg(d),
      box = d.layout.nodes.a,
      words = wordsRect(d, 'a', 'Nine sites', box);
    expect(words.x).toBeGreaterThanOrEqual(box.x);
    expect(words.x + words.w).toBeLessThanOrEqual(box.x + box.w);
    expect(svg).not.toMatch(/[×x]9</);
    // Only the other node has a frame.
    expect(svg.match(/class="shape"/g)).toHaveLength(1);
  });

  it('writes the words beside a colored dot in the text ink, not the ink for a filled box', () => {
    const d = doc('node a "Nine sites" shape=dot count=9 color=blue shade=800');
    expect(renderSvg(d)).toMatch(
      new RegExp(`<text [^>]*fill="${resolveAppearance(d.appearance).text}"[^>]*><tspan[^>]*>Nine`),
    );
  });

  it('staggers a wide family into two rows with nothing overlapping', async () => {
    const kids = Array.from(
        { length: 7 },
        (_, i) => `node k${i} "Child ${i}"\nedge e${i} r -> k${i}`,
      ),
      tree = (s: string) =>
        `layout root engine=tree root=r direction=down stagger=${s}\nnode r "Root"\n${kids.join('\n')}`,
      wide = (n: ReturnType<typeof at>) =>
        Math.max(...Object.values(n).map(b => b.x + b.w)) -
        Math.min(...Object.values(n).map(b => b.x)),
      laid = async (s: string) =>
        Object.fromEntries(visibleRects(projectScene(await compile(tree(s)))).rects),
      on = await laid('on'),
      all = Object.values(on);
    expect(wide(on)).toBeLessThan(wide(await laid('off')) * 0.75);
    expect(new Set(all.map(b => b.y)).size).toBe(3);
    for (const a of all)
      for (const b of all)
        if (a !== b)
          expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(
            true,
          );
  });
});

describe('staggered trees', () => {
  /** A tree of 8 to 30 nodes with uneven families, words and sizes. */
  const tree = (seed: number, direction: string, stagger: string) => {
    let k = seed + 1;
    const pick = (n: number) => (k = (k * 48271) % 2147483647) % n,
      n = 8 + pick(23),
      words = ['A', 'Linux box', 'Payments and orders', 'Search ranking\\noffline for everyone'],
      extras = ['', ' size=small', ' size=large', ' icon=user', ' shape=dot count=12'],
      lines = ['node n0 "Root"'];
    for (let i = 1; i < n; i++)
      lines.push(
        `node n${i} "${words[pick(4)]}"${extras[pick(5)]}`,
        `edge e${i} n${pick(Math.ceil(i / 3))} -> n${i}`,
      );
    return `theme ${pick(2) ? 'bare' : 'shelves'}\nlayout root engine=tree root=n0 direction=${direction} stagger=${stagger}\n${lines.join('\n')}`;
  };

  it.each([
    ['down', 'x', 'w'],
    ['right', 'y', 'h'],
  ] as const)(
    'keep nodes apart, in two rows a level at most, and take no more room across, reading %s',
    async (direction, at, size) => {
      const bad: string[] = [];
      let narrower = 0;
      for (let seed = 0; seed < 30; seed++) {
        const [on, off] = await Promise.all(
            ['on', 'off'].map(async s => (await compile(tree(seed, direction, s))).objects),
          ),
          across = (n: typeof on) =>
            Math.max(...n.map(b => b[at] + b[size])) - Math.min(...n.map(b => b[at]));
        on.forEach((a, i) => {
          for (const b of on.slice(i + 1))
            if (a.x + a.w > b.x && b.x + b.w > a.x && a.y + a.h > b.y && b.y + b.h > a.y)
              bad.push(`seed ${seed}: ${a.id} is on ${b.id}`);
        });
        // Layout pushes nodes that meet apart, out of their rows, so an overlap shows as a third row.
        const depth = new Map([['n0', 0]]),
          rows = new Map<number, number[]>();
        for (const [, a, b] of tree(seed, direction, 'on').matchAll(/ (n\d+) -> (n\d+)/g))
          depth.set(b, depth.get(a)! + 1);
        for (const n of on) {
          const mid = direction === 'down' ? n.y + n.h / 2 : n.x + n.w / 2,
            at = rows.get(depth.get(n.id)!) ?? [];
          rows.set(depth.get(n.id)!, at);
          // Positions are whole pixels, so one row's middles can differ by a half.
          if (!at.some(y => Math.abs(y - mid) <= 1)) at.push(mid);
        }
        for (const [d, at] of rows)
          if (at.length > 2) bad.push(`seed ${seed}: level ${d} has ${at.length} rows`);
        if (across(on) > across(off) + 1) bad.push(`seed ${seed}: wider`);
        if (across(on) < across(off) - 1) narrower++;
      }
      expect(bad).toEqual([]);
      expect(narrower).toBeGreaterThan(10);
    },
    30_000,
  );
});

describe('curved lines', () => {
  type P = { x: number; y: number };
  /** A drawn path as short straight pieces. */
  const flat = (d: string) => {
    const out: P[] = [];
    for (const [, op, nums] of d.matchAll(/([MLQ])([^MLQ]+)/g)) {
      const [x, y, u, v] = nums.trim().split(/[ ,]+/).map(Number),
        a = out.at(-1)!;
      if (op !== 'Q') out.push({ x, y });
      else
        for (let i = 1; i <= 16; i++) {
          const t = i / 16,
            s = 1 - t;
          out.push({
            x: s * s * a.x + 2 * s * t * x + t * t * u,
            y: s * s * a.y + 2 * s * t * y + t * t * v,
          });
        }
    }
    return out;
  };
  const length = (p: P[]) =>
    p.slice(1).reduce((n, b, i) => n + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0);
  const side = (a: P, b: P, c: P) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const apart = (p: P[], q: P[], k: 'x' | 'y') =>
    Math.max(...p.map(a => a[k])) < Math.min(...q.map(a => a[k]));
  const crossings = (p: P[], q: P[]) => {
    let n = 0;
    if (apart(p, q, 'x') || apart(q, p, 'x') || apart(p, q, 'y') || apart(q, p, 'y')) return 0;
    for (let i = 1; i < p.length; i++)
      for (let j = 1; j < q.length; j++)
        if (
          side(p[i - 1], p[i], q[j - 1]) * side(p[i - 1], p[i], q[j]) < 0 &&
          side(q[j - 1], q[j], p[i - 1]) * side(q[j - 1], q[j], p[i]) < 0
        )
          n++;
    return n;
  };
  const dir = path.join(__dirname, '../examples'),
    examples = readdirSync(dir)
      .filter(f => f.endsWith('.draft'))
      .map(f => [f, readFileSync(path.join(dir, f), 'utf8')])
      .filter(([, src]) => !/^(slide|panel) /m.test(src));
  /** Boxes with twice as many lines, so lines turn close to boxes and to each other. */
  const dense = Array.from({ length: 8 }, (_, seed) => {
    let k = seed + 1;
    const pick = (n: number) => (k = (k * 48271) % 2147483647) % n,
      n = 10 + pick(10),
      lines = Array.from({ length: n }, (_, i) => `node n${i} "Box ${i}"`);
    for (let i = 0; i < 2 * n; i++) {
      const a = pick(n),
        b = pick(n);
      if (a !== b) lines.push(`edge e${i} n${a} -> n${b}${pick(3) ? '' : ' "label"'}`);
    }
    return [`dense ${seed}`, lines.join('\n')];
  });

  it('cross no line and enter no box that the square lines did not, in every example and in dense graphs', () => {
    const bad: string[] = [];
    let lines = 0,
      wider = 0;
    for (const [f, src] of [...examples, ...dense]) {
      const square = projectScene(checkSource(src)),
        curved = clone(square);
      curved.appearance.overrides.lines = 'curved';
      const [a, b] = [square, curved].map(d => {
          const { vg, rects } = visibleRects(d);
          return computeRoutes(d, vg, rects).routes;
        }),
        rects = [...visibleRects(square).rects].filter(([id]) =>
          square.graph.nodes.some(n => n.id === id),
        ),
        inside = (p: P[]) =>
          rects.flatMap(([id, r]) =>
            p.some(
              q => q.x > r.x + 1 && q.x < r.x + r.w - 1 && q.y > r.y + 1 && q.y < r.y + r.h - 1,
            )
              ? [id]
              : [],
          );
      const was = new Map(a.map(r => [r.id, flat(r.path)])),
        now = new Map(b.map(r => [r.id, flat(r.path)]));
      expect(b.map(r => [r.id, r.points, r.label && [r.label.x, r.label.y]])).toEqual(
        a.map(r => [r.id, r.points, r.label && [r.label.x, r.label.y]]),
      );
      const ids = [...was.keys()];
      lines += ids.length;
      ids.forEach((id, i) => {
        // A wider curve cuts its corner, so a changed line is shorter.
        if (JSON.stringify(was.get(id)) !== JSON.stringify(now.get(id))) wider++;
        if (length(now.get(id)!) > length(was.get(id)!) + 0.01) bad.push(`${f}: ${id} is longer`);
        const extra = inside(now.get(id)!).filter(n => !inside(was.get(id)!).includes(n));
        if (extra.length) bad.push(`${f}: ${id} enters ${extra}`);
        for (const o of ids.slice(i + 1)) {
          const n = crossings(now.get(id)!, now.get(o)!),
            m = n && crossings(was.get(id)!, was.get(o)!);
          if (n > m) bad.push(`${f}: ${id} x ${o} ${m} -> ${n}`);
        }
      });
    }
    expect(bad).toEqual([]);
    expect(wider).toBeGreaterThan(lines / 4);
  }, 30_000);
});
