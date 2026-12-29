import { describe, expect, it } from 'vitest';
import { renderSvg } from '../src/cli/svg';
import { compile } from '../src/dsl/compile';
import { canonicalGeometry, projectScene } from '../src/dsl/project';
import { DslError, formatSource, parseModel } from '../src/dsl/syntax';
import { normalizeAppearance } from '../src/model/document';
import { PRESETS, THEME_IDS } from '../src/model/appearance';
import { inlineSources } from '../src/dsl/inline-sources';
import { nodeLabel, ICON_TILE_ROOM } from '../src/model/labels';
import { iconFromSvg } from '../src/model/icon-svg';
import { setIconSource } from '../src/model/iconify';

const FILE = `group aws "AWS" color=slate icon=cloud
node api "Orders API" in=aws icon=zap
node db "Orders DB" in=aws icon=database icon-pos=top
node plain "Orders DB"
legend violet "Data stores" icon=database
`;

describe('icons', () => {
  it('keeps standalone keys through formatting, document reload and SVG export', async () => {
    const image =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAL0lEQVR4nGNgQALdViz/QZgBGwBJ/F8vC8YYipAlMRRhk0RRRFABQSuIciQ+bwIAN09fcfBZr5EAAAAASUVORK5CYII=';
    const source =
      FILE +
      `legend icon user "Ticket holder" color=blue shade=700
legend image "${image}" "Review & retry"
`;
    const doc = projectScene(await compile(formatSource(source)));
    const saved = normalizeAppearance(doc.appearance);
    expect(saved.legend).toEqual(doc.appearance.legend);
    const svg = renderSvg({ ...doc, appearance: saved });
    expect(svg.match(/<g class="icon"/g)).toHaveLength(5);
    expect(svg).toContain('href="' + image + '"');
    expect(svg).toContain('Review &amp; retry');
    const hidden = await (await import('../src/dsl/garble')).garble(source);
    expect(hidden.source).not.toContain('data:image');
    expect(parseModel(hidden.source).appearance.legend?.map(e => e.icon)).toEqual([
      'database',
      'user',
    ]);
    expect(hidden.source).not.toContain('Ticket holder');
    const brand =
      await compile(`theme-color brand shade=600 fill="#006600" stroke="#004400" ink="#FFFFFF"
node a "Passed" count=2
units a icon=check color=brand
legend icon check "Pass" color=brand
`);
    expect(renderSvg(projectScene(brand)).split('#006600').length).toBeGreaterThan(3);
    for (const bad of [
      'https://example.com/x.png',
      'data:image/svg+xml;base64,AAAA',
      'data:image/webp;base64,AAAA',
      'data:image/gif;base64,AAAA',
    ]) {
      expect(() => parseModel(`legend image "${bad}" "Invalid"`)).toThrow(DslError);
      expect(() => normalizeAppearance({ legend: [{ image: bad, label: 'Invalid' }] })).toThrow();
    }
  });
  it('reads icon= on nodes, groups and legend rows, and prints prefixed names bare', () => {
    const m = parseModel(FILE);
    expect(m.objects.map(o => [o.id, o.icon, o.iconPos])).toEqual([
      ['aws', 'cloud', undefined],
      ['api', 'zap', undefined],
      ['db', 'database', 'top'],
      ['plain', undefined, undefined],
    ]);
    expect(m.appearance.legend?.[0].icon).toBe('database');
    expect(formatSource('node a "A" icon=logos:aws-lambda\n')).toBe(
      'node a "A" icon=logos:aws-lambda\n',
    );
    for (const bad of [
      'node a "A" shape=diamond icon=zap',
      'node a "A" icon-pos=top',
      'node a "A" icon=Database',
      'group g "G" icon=zap icon-pos=top',
    ])
      expect(() => parseModel(bad), bad).toThrow(DslError);
  });

  it('embeds only the icons the file uses, and suggests a name for an unknown one', async () => {
    const scene = await compile(FILE + 'node q "Queue" icon=postgres\n');
    expect(Object.keys(scene.icons ?? {}).sort()).toEqual(['cloud', 'database', 'zap']);
    const warning = scene.diagnostics.find(d => d.code === 'unknown-icon');
    expect(warning?.message).toContain('`database`');
    const svg = renderSvg(projectScene(scene));
    // Lucide icons draw in the box's ink, and the unknown one draws a dashed square.
    expect(svg.match(/<g class="icon"/g)).toHaveLength(4);
    expect(svg).not.toContain('currentColor');
    expect(svg).toContain('class="icon missing"');
  });

  it('gives an icon one size per icon style and adds the tile room to the box', async () => {
    for (const theme of THEME_IDS) {
      const doc = projectScene(await compile(`theme ${theme}\n${FILE}`));
      for (const id of ['api', 'db']) {
        const r = doc.layout.nodes[id],
          l = nodeLabel(doc, id, id === 'api' ? 'Orders API' : 'Orders DB', r);
        const inline = PRESETS[theme].style?.iconStyle === 'tile' ? 20 : 18;
        expect(l.icon?.size).toBe(id === 'db' ? 32 : inline);
        // The icon sits inside the box.
        expect(l.icon!.x).toBeGreaterThanOrEqual(0);
        expect(l.icon!.y + l.icon!.size).toBeLessThanOrEqual(r.h);
      }
      expect(doc.layout.nodes.db.h - doc.layout.nodes.plain.h).toBe(ICON_TILE_ROOM);
    }
  });

  it('writes outside SVG again from drawing elements, and refuses script', () => {
    const svg = (body: string, root = '') => `<svg viewBox="0 0 10 10"${root}>${body}</svg>`;
    expect(
      iconFromSvg(
        svg(
          '<title>x</title><style>.a{fill:red}</style><path class="a" data-x="1" d="M0 0h9"/>',
          ' fill="none"',
        ),
      ),
    ).toEqual({
      body: '<g fill="none"><path d="M0 0h9" style="fill:red;"/></g>',
      left: 0,
      top: 0,
      width: 10,
      height: 10,
    });
    // `--!>` ends a comment for an HTML parser but not for an XML one.
    const hidden = iconFromSvg(svg('<!-- --!><img src=x onerror=alert(1)> --><path d="M0 0"/>'));
    expect(hidden).toMatchObject({ body: '<path d="M0 0"/>' });
    for (const bad of [
      '<script>1</script>',
      '<path onclick="x()" d="M0 0"/>',
      '<use href="https://example.com/a.svg#b"/>',
      '<foreignObject><p/></foreignObject>',
      '<a href="#x"><path d="M0 0"/></a>',
      '<path style="fill:url(https://example.com/x)" d="M0 0"/>',
      '<text>Hi</text>',
    ])
      expect(iconFromSvg(svg(bad)), bad).toHaveProperty('error');
  });

  it('asks a by-name source once for each icon, and again after a failure', async () => {
    const calls: string[] = [];
    let down = true;
    setIconSource({
      pick: async (prefix, names) => {
        calls.push(`${prefix}:${names}`);
        if (down) throw Error('offline');
        return { prefix, width: 8, height: 8, icons: { a: '<path d="M0 0"/>' } };
      },
    });
    try {
      const file = 'node x "X" icon=web:a\nnode y "Y" icon=web:none\nnode z "Z" icon=web:a\n';
      const off = await compile(file);
      expect(off.diagnostics.filter(d => d.code === 'unknown-icon')).toHaveLength(3);
      expect(off.diagnostics.map(d => d.message).join()).toContain('did not load from Iconify');
      down = false;
      const on = await compile(file);
      expect(on.icons?.['web:a']?.width).toBe(8);
      expect(on.diagnostics.filter(d => d.code === 'unknown-icon').map(d => d.line)).toEqual([2]);
      await compile(file);
      expect(calls).toEqual(['web:a,none', 'web:a,none']);
    } finally {
      setIconSource(undefined);
    }
  });

  it("carries a person's own icon file in an export, and refuses one that could run code", async () => {
    const source = `node a "Load balancer" icon=./alb.svg
node b "Orders" icon=./alb.svg icon-pos=top
legend icon ./alb.svg "Entry"
`,
      own = `<!-- Drawn by a person --><svg viewBox="0 0 24 24"><defs><linearGradient id="g"><stop stop-color="red"/></linearGradient></defs><rect width="24" height="24" fill="url('#g')"/><path d="M4 12h16" stroke="currentColor"/></svg>`,
      files = { './alb.svg': { text: own } },
      draw = async (s: string, f?: typeof files) => renderSvg(projectScene(await compile(s, f)));
    const drawn = await draw(source, files);
    expect(drawn.match(/<g class="icon"/g)).toHaveLength(3);
    // Each copy has a gradient of its own.
    const ids = [...drawn.matchAll(/<linearGradient id="([^"]+)"/g)].map(m => m[1]);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(drawn).toContain(`url(#${id})`);

    // The exported source draws the same with no files beside it.
    const carried = formatSource(inlineSources(source, files));
    expect(await draw(carried)).toBe(drawn);
    expect(carried).not.toContain('Drawn by a person');
    expect(inlineSources(carried, files)).toBe(carried);
    const hidden = (await (await import('../src/dsl/garble')).garble(carried)).source;
    expect(hidden).not.toMatch(/alb|linearGradient/);

    const codes = async (f?: typeof files) =>
      (await compile(source, f)).diagnostics.map(d => `${d.level} ${d.code}`);
    expect(new Set(await codes())).toEqual(new Set(['warning icon-file']));
    for (const bad of [
      '<svg viewBox="0 0 9 9"><script>alert(1)</script></svg>',
      '<svg viewBox="0 0 9 9"><path onclick="alert(1)" d="M0 0h9"/></svg>',
    ]) {
      expect(await codes({ './alb.svg': { text: bad } })).toContain('error icon-file');
      expect(() => parseModel(`icon ./alb.svg <<SVG\n${bad}\nSVG\n`)).toThrow(DslError);
    }
  });

  it('ends lines at a service icon, or under its name', async () => {
    const icon = 'shape=text icon=zap icon-pos=top',
      file = `node gw "API Gateway" ${icon}
node a "Create order" ${icon}
node b "Cancel order\\nNode 22" ${icon}
node c "Read the order history of a customer" ${icon}
node box "Rules"
node db "Orders" ${icon}
edge e1 gw -> a
edge e2 gw -> b
edge e3 gw -> c
edge e4 gw -> box
edge e5 a -> db
edge e6 b -> db
edge e7 c -> db
edge e8 box -> db
`;
    for (const direction of ['right', 'down']) {
      const scene = await compile(`${file}layout root flow direction=${direction}\n`),
        { nodes, routes } = canonicalGeometry(projectScene(scene)),
        box = new Map(nodes.map(n => [n.id, n]));
      for (const e of scene.edges) {
        const points = routes.find(r => r.id === e.id)!.points;
        for (const [id, p] of [
          [e.source, points[0]],
          [e.target, points.at(-1)!],
        ] as const) {
          if (id === 'box') continue;
          const r = box.get(id)!,
            dx = Math.abs(p.x - r.x - r.w / 2),
            dy = Math.abs(p.y - r.y - r.h / 2);
          expect(r.w).toBeLessThan(164);
          // The icon is 32 px square in the middle; a line stops 4 px from it.
          if (p.y < r.y + r.h - 1) expect(Math.max(dx, dy), `${e.id} at ${id}`).toBeCloseTo(20, 0);
        }
      }
    }
  });
});
