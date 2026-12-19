import { blockCommand } from '../src/dsl/slide-blocks';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { layoutDeck, parseDeck, slideSvg, type DiagramBlock } from '../src/dsl/slides';
import { slideSource } from '../src/dsl/slide-source';
import {
  blockFields,
  deckFields,
  replaceStatement,
  setDeck,
  setSlide,
  slideFields,
  withFields,
} from '../src/dsl/slide-edits';
import { formatSource, parseModel, type Statement } from '../src/dsl/syntax';
import { UnsupportedEdit } from '../src/dsl/translate';
import { hidesDiagram, layoutDeckView, pageOf, titleBand } from '../src/state/session/deck';
import { renderSlideSvg } from '../src/cli/svg';
import { exportHref, imagesOf } from '../src/cli/slide-images';
import { readCodeFiles, readImageFiles } from '../src/server/code-files';
import { fromWire, toWire } from '../src/model/image-file';

const decks = readdirSync('examples/slides')
  .filter(f => f.endsWith('.draft'))
  .map(f => `examples/slides/${f}`);

/**
 * The editor draws a slide's diagram from its scene, at the scene's own coordinates, and puts the
 * page at `origin`. The CLI draws the same diagram nested in the page at the block's place. Each
 * box must land on the same page point in both: here, each node's box in the CLI's SVG.
 */
describe('slide geometry in the editor', () => {
  it('puts every box of every example deck where the CLI draws it', async () => {
    let checked = 0;
    for (const file of decks)
      for (const page of (await layoutDeckView(readFileSync(file, 'utf8'))).pages) {
        if (!page.diagram) continue;
        const svg = slideSvg(page.layout),
          nest =
            /<g data-block="[^"]+"><svg x="([-\d.]+)" y="([-\d.]+)" width="[\d.]+" height="[\d.]+" viewBox="([-\d.]+) ([-\d.]+)/.exec(
              svg,
            )!;
        const [x, y, vx, vy] = nest.slice(1).map(Number);
        for (const o of page.diagram.scene.objects) {
          if (o.type !== 'node') continue;
          // Where the CLI puts the box's corner on the page, and where the editor does.
          const cli = { x: x + o.x - vx, y: y + o.y - vy },
            editor = { x: o.x - page.origin.x, y: o.y - page.origin.y };
          expect(editor.x).toBeCloseTo(cli.x, 1);
          expect(editor.y).toBeCloseTo(cli.y, 1);
          checked++;
        }
      }
    expect(checked).toBeGreaterThan(40);
  });

  it('hides the diagram at each build step where the CLI draws none of it (#962)', async () => {
    let hidden = 0;
    for (const file of decks)
      for (const page of (await layoutDeckView(readFileSync(file, 'utf8'))).pages) {
        if (!page.diagram) continue;
        const ids = page.diagram.scene.objects.filter(o => o.type === 'node').map(o => o.id);
        for (let step = 1; step <= page.layout.steps.length; step++) {
          // The CLI's page at `<slide>@<step>` is the source of truth.
          const svg = slideSvg(page.layout, '', step - 1),
            drawn = ids.some(id => svg.includes(`data-id="${id}"`));
          expect(hidesDiagram(page, step), `${file} ${page.name}@${step}`).toBe(!drawn);
          if (!drawn) hidden++;
        }
      }
    expect(hidden).toBeGreaterThan(0);
  });

  it('draws the page under the diagram and the badges over it, and together the whole', async () => {
    const view = await layoutDeckView(readFileSync('examples/slides/deck.draft', 'utf8')),
      why = view.pages.find(p => p.name === 'why')!;
    const under = slideSvg(why.layout, '', undefined, undefined, 'under'),
      over = slideSvg(why.layout, '', undefined, undefined, 'over');
    expect(under).not.toContain('data-id="orders"');
    expect(under).toContain('A failed charge');
    expect(over).not.toContain('A failed charge');
    // Three references: a badge in the text, under, and one on each box, over; the whole has both.
    const badges = (svg: string) => svg.match(/data-badge=/g)?.length ?? 0;
    expect(badges(over)).toBe(3);
    expect(badges(under) + badges(over)).toBe(badges(slideSvg(why.layout)));
  });
});

// #1071: an edit that shortens a continued slide can remove the part on screen. The editor stays
// on that slide's last part, not the deck's first page.
it('falls back to the last part left of a continued slide whose part is gone', async () => {
  const view = await layoutDeckView(readFileSync('examples/slides/deck.draft', 'utf8')),
    parts = view.pages.filter(p => p.name === 'runbook' || p.name.startsWith('runbook~'));
  expect(parts.length).toBeGreaterThan(1);
  expect(pageOf(view, `runbook~${parts.length + 1}`)).toBe(parts.at(-1));
  // A name that was never a part of a slide still opens the first page.
  expect(pageOf(view, 'gone~2')).toBe(view.pages[0]);
});

/**
 * On a print page each panel's diagram is a page of its own for the editor: the canvas draws it
 * from its scene and every diagram tool edits it, as on a slide. The rest of the page draws under
 * it, other panels' diagrams included.
 */
describe('poster panels in the editor', () => {
  const poster = readFileSync('examples/slides/poster.draft', 'utf8');

  it("makes a panel's diagram the page the canvas draws, at the CLI's place", async () => {
    const view = await layoutDeckView(poster),
      design = pageOf(view, 'design');
    expect(design.panel).toBe('design');
    expect(design.name).toBe(view.pages[0].name);
    // The print page opens on its first panel with a diagram.
    expect(pageOf(view, view.pages[0].name)).toBe(design);
    const svg = slideSvg(design.layout),
      inPanel = svg.slice(svg.indexOf('<g data-panel="design">')),
      nest =
        /<svg x="([-\d.]+)" y="([-\d.]+)" width="[\d.]+" height="[\d.]+" viewBox="([-\d.]+) ([-\d.]+)/.exec(
          inPanel,
        )!;
    const [x, y, vx, vy] = nest.slice(1).map(Number);
    let checked = 0;
    for (const o of design.diagram!.scene.objects) {
      if (o.type !== 'node') continue;
      expect(o.x - design.origin.x).toBeCloseTo(x + o.x - vx, 1);
      expect(o.y - design.origin.y).toBeCloseTo(y + o.y - vy, 1);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it('draws the other panels whole under the live one, and only its marks over it', async () => {
    // A second panel with a diagram of its own, drawn whole while design is live.
    const two = `${poster}\npanel later "Later"\nnode cron "Cron"\nnode batch "Batch"\nedge e9 cron -> batch\n`,
      design = pageOf(await layoutDeckView(two), 'design');
    const under = slideSvg(design.layout, '', undefined, undefined, 'under', 'design'),
      over = slideSvg(design.layout, '', undefined, undefined, 'over', 'design');
    // The design panel's group, up to the next panel's.
    const panel = (svg: string) =>
      svg.split('<g data-panel="design">')[1].split('<g data-panel=')[0];
    expect(panel(slideSvg(design.layout))).toContain('data-id="orders"');
    expect(panel(under)).not.toContain('data-id="orders"');
    expect(panel(under)).toContain('Orders persist first');
    expect(under).toContain('A failed charge lost');
    expect(under).toContain('data-id="cron"');
    expect(over).not.toContain('A failed charge lost');
  });

  it("edits a panel's diagram as a source of its own", () => {
    const src = slideSource(poster, 'design')!;
    expect(src.text).toContain('node orders "Orders"');
    expect(src.splice(src.text)).toBe(poster);
  });
});

/** A slide's section of a deck: its `slide` line up to the next one. */
const section = (src: string, id: string) =>
  new RegExp(`^slide ${id} [^]*?(?=^slide |(?![^]))`, 'm').exec(src)![0];
const ids = (src: string, id: string) =>
  parseDeck(src)
    .slides.find(s => s.id === id)!
    .blocks.find((b): b is DiagramBlock => b.kind === 'diagram')!
    .model.objects.map(o => o.id);

/**
 * The editor edits a slide's diagram as a source of its own and writes the result back into the
 * slide's section, as a person would edit the deck by hand.
 */
describe('slide source', () => {
  const file = readFileSync('examples/slides/deck.draft', 'utf8'),
    why = slideSource(file, 'why')!;

  it('reads the model each slide draws, and an unchanged one writes back the same file', () => {
    let checked = 0;
    for (const path of decks) {
      const src = readFileSync(path, 'utf8'),
        deck = parseDeck(src);
      for (const slide of deck.slides) {
        const block = slide.blocks.find((b): b is DiagramBlock => b.kind === 'diagram'),
          sub = slideSource(src, slide.id)!;
        expect(sub.splice(sub.text), `${path}#${slide.id}`).toBe(formatSource(src));
        if (!block) continue;
        expect(parseModel(sub.text).objects.map(o => o.id)).toEqual(
          block.model.objects.map(o => o.id),
        );
        expect(parseModel(sub.text).edges.map(e => e.id)).toEqual(block.model.edges.map(e => e.id));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(15);
  });

  it('writes each edit into the slide section it came from', () => {
    const edited =
      why.text
        .replace(
          'node q "Retry queue" icon=inbox\n',
          'node q "Retry queue" icon=inbox\nnode audit "Audit log"\n',
        )
        .replace('"Orders" color=green', '"Order store" color=green')
        .replace(/edge e3 .*\n/, '') + 'layout root flow direction=down\n';
    const out = why.splice(edited),
      before = formatSource(file),
      sec = section(out, 'why');
    expect(sec).toContain('node q "Retry queue" icon=inbox\nnode audit "Audit log"\n');
    expect(sec).toContain('node orders "Order store" color=green');
    expect(sec).not.toContain('edge e3');
    expect(sec).toContain('layout why.diagram flow direction=down');
    // Every other line of the deck stays as it was.
    expect(out.replace(sec, '')).toBe(before.replace(section(before, 'why'), ''));
    expect(ids(out, 'why')).toEqual(['api', 'orders', 'payments', 'q', 'audit']);
  });

  it("writes a deck setting above the first slide and keeps the deck's own fit", () => {
    const deck =
        'deck "D"\nconfig fit=strict link-base="a/"\nslide one "One"\nnode x "X"\nslide two "Two"\nnode y "Y"\n',
      one = slideSource(deck, 'one')!;
    expect(one.text).not.toContain('fit=');
    const out = one.splice(
      one.text.replace('link-base="a/"', 'link-base="b/"') + 'theme ink\norder root x\n',
    );
    expect(out.split('slide one')[0]).toContain('config link-base="b/" fit=strict\ntheme ink\n');
    expect(section(out, 'one')).toContain('order one.diagram x');
    expect(section(out, 'two')).toBe(section(formatSource(deck), 'two'));
  });

  it('refuses an edit to a line the slide shows from the model', () => {
    const tour = readFileSync('examples/slides/tour.draft', 'utf8'),
      all = slideSource(tour, 'all')!,
      line = all.text.split('\n').find(l => /^node \w+ "/.test(l))!;
    expect(() => all.splice(all.text.replace(line, line.replace(/"[^"]*"/, '"Renamed"')))).toThrow(
      UnsupportedEdit,
    );
    // Removing it is refused too: the line belongs to every slide that shows the model.
    expect(() => all.splice(all.text.replace(line + '\n', ''))).toThrow(UnsupportedEdit);
  });
});

/**
 * The slide inspector shows a block's words, settings and body, and the slide's title, subtitle,
 * notes, build and arrangement. Each field writes one statement of the slide.
 */
describe('slide inspector', () => {
  // A print page's title band is the deck's title and its subtitle lines: a click on it picks
  // them, and the inspector writes them back.
  it("picks a print page's title band, and sets the deck title and subtitles", async () => {
    const file = readFileSync('examples/slides/poster.draft', 'utf8'),
      page = (await layoutDeckView(file)).pages[0].layout,
      band = titleBand(page)!;
    expect(band.y).toBeLessThanOrEqual(page.title!.y);
    expect(band.y + band.h).toBeGreaterThanOrEqual(page.subtitle!.y + page.subtitle!.layout.h);
    expect(band.w).toBeGreaterThan(page.title!.layout.w - 1);
    // A slide's own title is picked as the slide's; it has no band.
    const deck = readFileSync('examples/slides/deck.draft', 'utf8');
    expect(titleBand((await layoutDeckView(deck)).pages[0].layout)).toBeUndefined();

    const was = deckFields(file);
    expect(was).toEqual({
      title: 'Checkout rewrite: orders persist before payment',
      subtitles:
        'How one retry queue cut failed checkouts by two thirds\nPlatform team · Payments and Orders · December 2026',
    });
    expect(setDeck(file, was)).toBe(formatSource(file));
    const out = setDeck(file, { title: 'Orders first', subtitles: 'One retry queue\n\nPlatform' });
    expect(deckFields(out)).toEqual({
      title: 'Orders first',
      subtitles: 'One retry queue\nPlatform',
    });
    expect(parseDeck(out).subtitles).toEqual(['One retry queue', 'Platform']);
    expect(deckFields(setDeck(out, { title: 'Orders first', subtitles: '' })).subtitles).toBe('');
  });

  it('writes back the same file for every block and slide it shows unchanged', () => {
    let blocks = 0;
    for (const path of decks) {
      const src = readFileSync(path, 'utf8'),
        same = formatSource(src);
      for (const slide of parseDeck(src).slides) {
        if (slide.span !== undefined || !slide.title) continue;
        expect(setSlide(src, slide.line, slideFields(src, slide.line)), `${path}#${slide.id}`).toBe(
          same,
        );
        for (const b of slide.blocks) {
          if (b.kind === 'diagram' || !b.line) continue;
          const out = replaceStatement(src, b.line, blockCommand(b), (s: Statement) =>
            withFields(s, blockFields(s)),
          );
          expect(out, `${path}#${b.id}`).toBe(same);
          blocks++;
        }
      }
    }
    expect(blocks).toBeGreaterThan(20);
  });

  it('sets a block and the slide settings as the deck reads them', () => {
    const file = readFileSync('examples/slides/deck.draft', 'utf8'),
      why = parseDeck(file).slides.find(s => s.id === 'why')!,
      text = why.blocks.find(b => b.kind === 'text')!;
    let out = replaceStatement(file, text.line, 'text', s => {
      const f = blockFields(s);
      return withFields(s, {
        words: ['What changed'],
        attrs: { ...f.attrs, color: 'blue' },
        body: f.body!.replace('retries read', 'retries now read'),
      });
    });
    out = setSlide(out, why.line, {
      title: 'A decline keeps the cart',
      subtitle: 'Since March',
      notes: 'First note\nSecond note',
      build: 'block',
      arrange: 'column',
    });
    const slide = parseDeck(out).slides.find(s => s.id === 'why')!,
      block = slide.blocks.find(b => b.kind === 'text')!;
    expect(slide.title).toBe('A decline keeps the cart');
    expect(slide.subtitle).toBe('Since March');
    expect(slide.say).toEqual(['First note', 'Second note']);
    expect(slide.build?.by).toBe('block');
    expect(slide.arrange?.mode).toBe('column');
    expect(block.kind === 'text' && block.heading).toBe('What changed');
    expect(block.kind === 'text' && block.color).toBe('blue');
    expect(section(out, 'why')).toContain('  - [Payments](@payments) retries now read');
    // Properties reads back what it wrote, for each choice of steps and arrangement.
    const set = {
      title: 'A decline keeps the cart',
      subtitle: 'Since March',
      notes: 'First note\nSecond note',
    };
    expect(slideFields(out, slide.line)).toEqual({ ...set, build: 'block', arrange: 'column' });
    for (const [build, arrange] of [
      ['bullet', 'row'],
      ['auto', 'auto'],
    ] as const) {
      const next = setSlide(out, slide.line, { ...set, build, arrange });
      expect(slideFields(next, slide.line)).toEqual({ ...set, build, arrange });
    }
    // Every other slide stays as it was.
    expect(out.replace(section(out, 'why'), '')).toBe(
      formatSource(file).replace(section(formatSource(file), 'why'), ''),
    );
    // Clearing them removes their lines.
    const back = setSlide(out, slide.line, {
      ...slideFields(out, slide.line),
      subtitle: '',
      notes: '',
      build: 'off',
      arrange: 'auto',
    });
    const cleared = parseDeck(back).slides.find(s => s.id === 'why')!;
    expect([cleared.subtitle, cleared.say, cleared.build, cleared.arrange]).toEqual([
      undefined,
      [],
      undefined,
      undefined,
    ]);
  });
});

describe('slide export in the editor', () => {
  // It draws every page of every example deck: about 5 s on a CI runner, past the default.
  it('draws every page of every example as draftably inspect --svg does, images included', async () => {
    let pages = 0;
    for (const file of decks) {
      const source = readFileSync(file, 'utf8'),
        root = process.cwd(),
        code = readCodeFiles(source, file, root),
        images = readImageFiles(source, file, root);
      // The CLI's path: the deck with the files it reads, each page with its export href.
      const cli = await layoutDeck(parseDeck(source, code, images));
      // The editor's: the same files after the file server's JSON.
      const wire = JSON.parse(JSON.stringify({ code, images: toWire(images) })),
        view = await layoutDeckView(source, wire.code, fromWire(wire.images));
      expect(view.pages.length).toBe(cli.slides.length);
      for (const [i, l] of cli.slides.entries()) {
        const href = await exportHref('svg', imagesOf([l.slide]));
        expect(renderSlideSvg(view.pages[i].layout), `${file} page ${i + 1}`).toBe(
          renderSlideSvg(l, undefined, href),
        );
        pages++;
      }
    }
    expect(pages).toBe(40);
  }, 20_000);
});
