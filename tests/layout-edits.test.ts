import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LayoutLab } from '../src/engines/layout-engine';
import { RouteLab } from '../src/engines/routing-engine';
import { checkSource, compile } from '../src/dsl/compile';
import {
  currentRecipe,
  layoutShape,
  recipeProblem,
  recipesFor,
  recipeText,
  releasePlacements,
  releaseAll,
  describeArrangement,
  setLayoutRecipe,
  setLayoutShape,
  setRouting,
  UnstorableLayout,
  writeArrangement,
} from '../src/dsl/layout-edits';
import { projectScene } from '../src/dsl/project';
import type { Diagram } from '../src/model/types';
import { addRefinement, statement } from '../src/dsl/source-edits';
import { bare, parseModel, printSource, readSource } from '../src/dsl/syntax';
import { UnsupportedEdit, writeAppearance } from '../src/dsl/translate';

const checkout = readFileSync(path.join(__dirname, '../examples/checkout.draft'), 'utf8');
const settings = (patch: object) => LayoutLab.settings({ ...patch, mode: 'rebuild' });

function withRecipe(text: string, scope: string, patch: object) {
  const source = readSource(text);
  const removed = setLayoutRecipe(source, checkSource(text), scope, settings(patch));
  return { text: printSource(source), removed };
}

describe('layout recipes', () => {
  it('returns from an engine to the built-in recipe, keeping what the author said', () => {
    const text = checkout.replace(
      'layout root flow gap=48',
      'layout root engine=tree rank-gap=64 direction=down fit=slide',
    );
    const source = readSource(text);
    setLayoutShape(source, checkSource(text), 'root', { builtin: true });
    expect(printSource(source)).toContain('layout root flow direction=down fit=slide\n');
  });

  it('replaces the scope line with the engine and only non-default settings', () => {
    const { text } = withRecipe(checkout, 'root', { algorithm: 'layered', rankGap: 96 });
    expect(text).toContain('layout root engine=layered rank-gap=96\n');
    expect(text).not.toContain('layout root flow');
    expect(text).toContain('# Customer-facing entry points.');
    expect(parseModel(text).layouts.find(l => l.scope === 'root')!.engine).toEqual({
      algorithm: 'layered',
      params: { rankGap: 96 },
    });
  });

  it('removes soft refinements inside the scope and keeps pins and nested lines', () => {
    const refined =
      checkout + 'near payments orders side=below gap=40\nstay db x=10 y=10\npin web x=0 y=0\n';
    const root = withRecipe(refined, 'root', { algorithm: 'stress' });
    // services lays out its own row, so its `near` stays (#987); the root's `stay db` goes.
    expect(root.removed).toBe(1);
    expect(root.text).toContain('near payments orders side=below gap=40');
    expect(root.text).not.toContain('stay db');
    expect(root.text).toContain('pin web x=0 y=0');
    expect(root.text).toContain('layout services row gap=56');

    const group = withRecipe(refined, 'services', { algorithm: 'grid', direction: 'DOWN' });
    expect(group.removed).toBe(1);
    expect(group.text).toContain('stay db x=10 y=10');
    expect(group.text).toContain('layout services engine=grid direction=down\n');
  });

  it("keeps hand placements on Lay out again, and Release removes only that box's lines", () => {
    const refined =
      checkout +
      'stay web x=-24 y=18\nstay orders x=12 y=-30\npin db x=10 y=10\n' +
      'align y web mobile\n';
    const again = readSource(refined);
    expect(setLayoutShape(again, checkSource(refined), 'root', {}, true)).toBe(1);
    expect(printSource(again)).toContain('stay web x=-24 y=18\nstay orders x=12 y=-30\npin db');
    expect(printSource(again)).not.toContain('align y');

    const released = readSource(refined);
    expect(releasePlacements(released, new Set(['orders']))).toBe(1);
    expect(printSource(released)).toBe(refined.replace('stay orders x=12 y=-30\n', ''));
    expect(releasePlacements(released, new Set(['db']))).toBe(1);
    expect(printSource(released)).not.toContain('pin db');
  });

  it('Release all takes back sizes and line sides too, and keeps what organizes', () => {
    const placed =
      checkout.replace('layout services row gap=56', 'layout services row gap=56 min-width=600') +
      'stay web x=-24 y=18\nsize db width=300 height=80\nalign y web mobile\n' +
      'edge side web -> db "Side" from=bottom to=top head=triangle\n';
    const source = readSource(placed);
    const removed = releaseAll(source, checkSource(placed), 'root');
    expect(describeArrangement(removed)).toBe(
      '1 position, 1 box size, 1 group size, sides on 1 line and 1 alignment',
    );
    const text = printSource(source);
    expect(text).toContain('layout services row gap=56\n');
    expect(text).toContain('edge side web -> db "Side" head=triangle');
    for (const gone of ['stay', 'size db', 'align y', 'min-width', 'from=', ' to='])
      expect(text).not.toContain(gone);
    // A second time, there is nothing left.
    expect(describeArrangement(releaseAll(source, checkSource(text), 'root'))).toBe('');
    // A group's plain line that held only a size goes; one with another setting stays, as does a
    // `row`, and a plain line that never had a size.
    for (const [line, left] of [
      ['flow min-width=600 min-height=200', null],
      ['flow gap=56 min-width=600', 'flow gap=56'],
      ['flow direction=down min-height=200', 'flow direction=down'],
      ['row min-width=600', 'row'],
      ['flow', 'flow'],
    ] as const) {
      const sized = checkout.replace('layout services row gap=56', `layout services ${line}`);
      const freed = readSource(sized);
      releaseAll(freed, checkSource(sized), 'root');
      expect(printSource(freed)).toBe(
        left
          ? checkout.replace('layout services row gap=56', `layout services ${left}`)
          : checkout.replace('layout services row gap=56\n', ''),
      );
    }
    // In one group, only its own: the line that leaves it and the box outside keep theirs.
    const group = readSource(placed);
    expect(describeArrangement(releaseAll(group, checkSource(placed), 'services'))).toBe(
      '1 group size',
    );
  });

  it('keeps the fit and direction the author wrote, unless a new direction is asked for', () => {
    const fitted = checkout.replace(
      'layout root flow gap=48',
      'layout root flow gap=48 direction=down fit=slide',
    );
    expect(withRecipe(fitted, 'root', { algorithm: 'tree' }).text).toContain(
      'layout root engine=tree direction=down fit=slide\n',
    );
    const source = readSource(fitted);
    setLayoutRecipe(source, checkSource(fitted), 'root', settings({ algorithm: 'tree' }), 'right');
    expect(printSource(source)).toContain('layout root engine=tree direction=right fit=slide\n');
  });

  it('changes direction and format on the line and keeps its recipe', () => {
    const source = readSource(checkout + 'stay db x=10 y=10\n');
    const removed = setLayoutShape(source, checkSource(checkout), 'root', {
      direction: 'down',
      fit: 'slide',
    });
    const text = printSource(source);
    expect(removed).toBe(1);
    expect(text).toContain('layout root flow gap=48 direction=down fit=slide\n');
    expect(layoutShape(text, 'root')).toMatchObject({
      recipe: 'flow',
      direction: 'down',
      fit: 'slide',
      gap: 48,
    });
  });

  it('keeps a nudge in a nested row when the whole diagram changes shape (#987)', () => {
    const text = checkout + 'nudge orders dx=10 dy=0\nnudge db dx=0 dy=12\n';
    for (const change of [{ recipe: 'column' }, { direction: 'down' }] as const) {
      const source = readSource(text);
      expect(setLayoutShape(source, checkSource(text), 'root', change)).toBe(1);
      const after = printSource(source);
      // services lays out its own row: the root's shape does not place orders.
      expect(after).toContain('nudge orders dx=10 dy=0');
      expect(after).not.toContain('nudge db');
    }
  });

  it('switches a scope between layout types with a line each type accepts', () => {
    const lines: string[] = [];
    for (const scope of ['services', 'root'])
      for (const recipe of recipesFor(scope)) {
        // From a line that holds words only some types take.
        const text = checkout
          .replace('layout services row gap=56', 'layout services cells columns=2 min-width=300')
          .replace('layout root flow gap=48', 'layout root flow gap=48 fold=never fit=slide');
        const source = readSource(text),
          problem = recipeProblem(text, checkSource(text), scope, recipe);
        // The checkout drawing has a box outside every group, which lanes do not take.
        expect(problem).toBe(
          recipe === 'lanes'
            ? 'In a lanes diagram every node sits in a lane; put db in= one of the top-level groups.'
            : null,
        );
        if (problem) continue;
        setLayoutShape(source, checkSource(text), scope, { recipe });
        const after = printSource(source),
          scene = checkSource(after);
        expect(scene.diagnostics.filter(d => d.code === 'layout-attribute')).toEqual([]);
        expect(layoutShape(after, scope).recipe).toBe(recipe);
        lines.push(after.split('\n').find(l => l.startsWith(`layout ${scope} `))!);
      }
    expect(lines).toEqual([
      'layout services flow min-width=300',
      'layout services row min-width=300',
      'layout services column min-width=300',
      'layout services cells columns=2 min-width=300',
      'layout services mindmap root=orders min-width=300',
      'layout services orgchart root=orders min-width=300',
      'layout root flow gap=48 fold=never fit=slide',
      'layout root row gap=48 fit=slide',
      'layout root column gap=48 fit=slide',
      'layout root mindmap root=db fit=slide',
      'layout root orgchart root=db fit=slide',
    ]);
  });

  it('writes the cells, gap and fold words, and removes each at its default', () => {
    // The PNG chunk figure of docs/DSL.md "Byte and bit layouts", with the units off.
    const chunk = [
      'group chunk "PNG chunk" color=teal',
      'layout chunk cells columns=8',
      'node chunk.length "Length" in=chunk span=4',
      'node chunk.type "Chunk type" in=chunk span=4',
      '',
    ].join('\n');
    const steps: Array<[string, Parameters<typeof setLayoutShape>[3], string]> = [
      ['chunk', { unit: 'byte' }, 'layout chunk cells columns=8 unit=byte'],
      ['chunk', { unitWidth: 64 }, 'layout chunk cells columns=8 unit=byte unit-width=64'],
      ['chunk', { ruler: false }, 'layout chunk cells columns=8 unit=byte unit-width=64 ruler=off'],
      ['chunk', { unitWidth: 48, ruler: true }, 'layout chunk cells columns=8 unit=byte'],
      ['chunk', { unit: 'bit', unitWidth: 24 }, 'layout chunk cells columns=8 unit=bit'],
      ['chunk', { unit: null }, 'layout chunk cells columns=8'],
      ['root', { gap: 40 }, 'layout root flow fold=never gap=40'],
      ['root', { fold: 'auto' }, 'layout root flow gap=40'],
    ];
    let text = chunk + 'layout root flow fold=never\n';
    for (const [scope, change, line] of steps) {
      const source = readSource(text);
      setLayoutShape(source, checkSource(text), scope, change);
      text = printSource(source);
      expect(text.split('\n')).toContain(line);
      expect(checkSource(text).diagnostics.filter(d => d.code === 'layout-attribute')).toEqual([]);
    }
  });

  it('writes the theme words of docs/DSL.md "Themes and colors" and drops them when cleared', () => {
    const source = readSource('diagram "Orders"\nnode a "A"\n'),
      appearance = {
        theme: 'drafting' as const,
        colors: [],
        overrides: {
          radius: 8,
          titleFont: 'serif' as const,
          annotationFont: 'mono' as const,
          canvas: '#102030',
          text: '#EEEEEE',
          connection: '#FF0000',
        },
      };
    writeAppearance(source, appearance);
    const text = printSource(source);
    expect(text).toContain(
      'theme drafting radius=8 title-font=serif annotation-font=mono canvas="#102030" text="#EEEEEE" connection="#FF0000"\n',
    );
    expect(checkSource(text).diagnostics.filter(d => d.level !== 'info')).toEqual([]);
    writeAppearance(source, { ...appearance, overrides: { radius: 8 } });
    expect(printSource(source)).toContain('theme drafting radius=8\n');
  });

  it('clears a direction and swaps a row for a column', () => {
    const text = checkout.replace('layout root flow gap=48', 'layout root flow direction=down');
    const source = readSource(text);
    setLayoutShape(source, checkSource(text), 'root', { direction: 'auto' });
    setLayoutShape(source, checkSource(text), 'services', { direction: 'down' });
    const after = printSource(source);
    expect(after).toContain('layout root flow\n');
    expect(after).toContain('layout services column gap=56\n');
    expect(layoutShape(after, 'services').direction).toBe('down');
  });

  it('keeps reserved group sizes and adds a line for a scope without one', () => {
    const sized = checkout.replace(
      'layout services row gap=56',
      'layout services row min-width=700',
    );
    expect(withRecipe(sized, 'services', { algorithm: 'tree' }).text).toContain(
      'layout services engine=tree min-width=700',
    );
    expect(withRecipe(checkout, 'clients', { algorithm: 'grid' }).text).toMatch(
      /layout services row gap=56\nlayout clients engine=grid/,
    );
  });

  it('compiles the written recipe to the engine arrangement', async () => {
    const { text } = withRecipe(checkout, 'root', { algorithm: 'layered', direction: 'DOWN' });
    const scene = await compile(text);
    expect(scene.diagnostics.filter(d => d.level === 'error')).toEqual([]);
    expect(scene.byId.get('db')!.y).toBeGreaterThan(scene.byId.get('web')!.y);
  });

  it('refuses engines that cannot be recomputed from the file', () => {
    expect(() => withRecipe(checkout, 'root', { algorithm: 'separate' })).toThrow(UnstorableLayout);
    expect(recipeText('root', settings({ algorithm: 'separate' }))).toMatch(/cannot be saved/);
  });

  it('describes the current line', () => {
    expect(currentRecipe(checkout, 'services')).toBe('layout services row gap=56');
    expect(currentRecipe(checkout, 'clients')).toBeNull();
  });
});

describe('routing line', () => {
  it('writes only non-default router settings and removes the line at defaults', () => {
    const source = readSource(checkout);
    setRouting(source, RouteLab.settings({ edgeGap: 28, cornerRadius: 0 }));
    const text = printSource(source);
    expect(text).toContain('routing edge-gap=28 corner-radius=0\n');
    expect(parseModel(text).routing).toEqual({ edgeGap: 28, cornerRadius: 0 });

    const again = readSource(text);
    setRouting(again, RouteLab.settings({ passes: 2 }));
    expect(printSource(again).match(/^routing.*$/gm)).toEqual(['routing passes=2']);

    setRouting(again, RouteLab.defaults);
    expect(printSource(again)).not.toContain('routing');
  });
});

describe('arrangements', () => {
  // Kept on one row: a force pass started from the wrapped rows sets boxes closer than the
  // minimum gap, which compiling again then separates; that is not what these round trips test.
  const pipeline = readFileSync(
    path.join(__dirname, '../examples/order-pipeline.draft'),
    'utf8',
  ).replace(/^layout root engine=compound-flow$/m, '$& fold=never');

  /** Run an engine on the compiled file, save the result as positions, and compile it again. */
  async function roundTrip(text: string, options: object) {
    const scene = await compile(text),
      doc = projectScene(scene);
    const { document: after } = await LayoutLab.compute(doc, options);
    const source = readSource(text),
      placed = writeArrangement(source, scene, after);
    const next = printSource(source);
    return { after, placed, next, compiled: await compile(next) };
  }

  /** Largest distance between where the engine put a node and where the file now draws it. */
  const drift = (after: Diagram, compiled: Awaited<ReturnType<typeof compile>>) =>
    Math.max(
      ...after.graph.nodes.map(n => {
        const a = after.layout.nodes[n.id],
          b = compiled.byId.get(n.id)!;
        return Math.hypot(a.x - b.x, a.y - b.y);
      }),
    );

  it('refuses a pass on a sequence, which draws from its lanes and rows', async () => {
    const text = readFileSync(path.join(__dirname, '../examples/login-sequence.draft'), 'utf8'),
      scene = await compile(text),
      after = projectScene(scene);
    after.layout.nodes.app.x += 40;
    const source = readSource(text);
    expect(() => writeArrangement(source, scene, after)).toThrow(UnsupportedEdit);
    expect(printSource(source)).toBe(text);
  });

  it('saves a pass as stays that compile back to the same drawing', async () => {
    const { after, placed, next, compiled } = await roundTrip(pipeline, {
      algorithm: 'force',
      mode: 'pass',
      maxMove: 120,
    });
    expect(placed.length).toBeGreaterThan(0);
    expect(next.match(/^stay /gm)!.length).toBe(placed.length);
    expect(drift(after, compiled)).toBeLessThan(1.5);
    expect(compiled.diagnostics.filter(d => d.level === 'error')).toEqual([]);
  });

  it('saves a warm-started rebuild across nested groups', async () => {
    const { after, compiled } = await roundTrip(pipeline, {
      algorithm: 'layered',
      mode: 'rebuild',
      warmStart: true,
      direction: 'DOWN',
      growContainers: true,
    });
    expect(drift(after, compiled)).toBeLessThan(1.5);
  });

  it('updates existing stays in place and never moves pins', async () => {
    const text = checkout + '\nstay web x=4 y=4\npin db x=900 y=40\n';
    const { next, compiled } = await roundTrip(text, {
      algorithm: 'force',
      mode: 'rebuild',
    });
    expect(next.indexOf('stay web')).toBe(text.indexOf('stay web'));
    expect(next).toContain('pin db x=900 y=40');
    expect(compiled.byId.get('db')!).toMatchObject({ x: 900, y: 40 });
  });
});

describe('a swim lane', () => {
  const lanes = readFileSync(path.join(__dirname, '../examples/support-lanes.draft'), 'utf8');
  it('takes no layout type', () => {
    for (const recipe of recipesFor('customer'))
      expect(recipeProblem(lanes, checkSource(lanes), 'customer', recipe)).toBe(
        'A swim lane follows the lanes of the whole diagram.',
      );
  });
});

describe('addRefinement', () => {
  it('reuses a header left after the refinements were deleted by hand', () => {
    const doc = readSource('layout root flow\n\n# Layout refinements\n');
    addRefinement(doc, statement('stay', [bare('a')], [['x', bare(1)]]));
    expect(printSource(doc).match(/# Layout refinements/g)).toHaveLength(1);
  });
});
