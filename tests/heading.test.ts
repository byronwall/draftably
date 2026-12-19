import { describe, expect, it } from 'vitest';
import { renderSvg } from '../src/cli/svg';
import { checkSource } from '../src/dsl/compile';
import { projectScene } from '../src/dsl/project';
import { parseModel, printSource, readSource } from '../src/dsl/syntax';
import { translateEdit } from '../src/dsl/translate';
import { clone } from '../src/model/geometry';
import type { Diagram } from '../src/model/types';
import { normalize } from '../src/model/document';
import { resolveAppearance } from '../src/model/appearance';
import { diagramFrame } from '../src/model/frame';

const SOURCE = `diagram "Checkout" version=1
subtitle "Orders now persist before payment"
node api "API"
node db "Postgres"
edge e api -> db
`;

describe('heading', () => {
  it('draws the title and subtitle above the drawing without moving anything', () => {
    const doc = projectScene(checkSource(SOURCE));
    expect(normalize(JSON.parse(JSON.stringify(doc))).appearance.heading).toEqual({
      title: 'Checkout',
      subtitle: 'Orders now persist before payment',
    });
    const svg = renderSvg(doc);
    expect(svg).toContain('>Checkout</text>');
    expect(svg).toContain('Orders now persist before payment');
    const plain = SOURCE.replace(/subtitle.*\n/, '').replace(/diagram.*\n/, '');
    const at = (s: string) => checkSource(s).objects.map(o => [o.id, o.x, o.y]);
    expect(at(SOURCE)).toEqual(at(plain));
    expect(renderSvg(projectScene(checkSource(plain)))).not.toContain('font-size="20"');
  });

  it('wraps a long subtitle instead of widening the frame, unless width= sets it', () => {
    const long = SOURCE.replace(
      /subtitle.*/,
      `subtitle "${'Orders now persist before payment so a retry never charges twice '.repeat(3)}"`,
    );
    const width = (s: string) =>
      Number(/<svg[^>]* width="([\d.]+)"/.exec(renderSvg(projectScene(checkSource(s))))![1]);
    const lines = (s: string) =>
      renderSvg(projectScene(checkSource(s))).split('Orders now').length - 1;
    expect(width(long)).toBeLessThanOrEqual(Math.max(width(SOURCE), 440));
    expect(lines(long)).toBeGreaterThan(2);
    const wide = long.replace('version=1', 'version=1 width=2400');
    expect(width(wide)).toBe(2400);
    expect(lines(wide)).toBeLessThan(lines(long));
  });

  // #881: a title wider than the drawing wraps to it, at 2 lines at most; one that fits stays on one.
  it('wraps a title wider than the drawing to 2 lines at most', () => {
    const body = (n: number) =>
        Array.from({ length: n }, (_, i) => `node n${i} "Step ${i}"`).join('\n') + '\n',
      svg = (title: string, n: number) =>
        renderSvg(projectScene(checkSource(`diagram "${title}" version=1\n${body(n)}`))),
      width = (s: string) => Number(/<svg[^>]* width="([\d.]+)"/.exec(s)![1]),
      lines = (s: string) => s.split('font-size="20"').length - 1;
    const title = 'Orders now persist before payment so a retry never charges the card twice';
    expect(lines(svg('Checkout', 2))).toBe(1);
    const two = svg(title, 2);
    expect(lines(two)).toBe(2);
    // Just wider than four boxes: the 2 lines are balanced, not a full line and a word or two.
    const wide = svg(`${title}, and every refund reaches the same account`, 4),
      [first, second] = [...wide.matchAll(/font-size="20"[^>]*>([^<]*)</g)].map(m => m[1]);
    expect(Math.abs(first.length - second.length)).toBeLessThan(10);
    expect(width(two)).toBe(width(svg('Checkout', 2)));
    // Over one small box, 2 lines still hold it: the frame widens only as far as that needs.
    const long = svg(`${title} ${title}`, 1);
    expect(lines(long)).toBe(2);
    expect(width(long)).toBeLessThan(width(svg(`${title} ${title}`.replace(/ /g, '_'), 1)));
  });

  // A drag never narrows the frame past its own width, which `width=` must not change (#881).
  it("keeps the frame's own width when width= is set", () => {
    const look = resolveAppearance(projectScene(checkSource('node a "A"\n')).appearance),
      title = 'Orders now persist before payment so a retry never charges the card twice',
      drawing = { x: 0, y: 0, w: 400, h: 120 },
      frame = (width?: number) => diagramFrame(look, { title, width }, [], [], drawing);
    expect(frame(1000).natural).toBe(frame().w);
    expect(frame().w).toBeLessThan(frame(1000).w);
    const grown = diagramFrame(look, { title, width: 400 }, [], [], { ...drawing, w: 1000 });
    expect(grown.head).toEqual(frame(1000).head);
    expect(grown.head.h).toBeLessThan(frame().head.h);
  });

  it('keeps the editor title breaks when a comparison adds a second panel', () => {
    const source = SOURCE.replace(
      'Checkout',
      'Orders now persist before payment so a retry never charges the card twice',
    );
    const title = (s: string) =>
      [...renderSvg(projectScene(checkSource(s))).matchAll(/font-size="20"[^>]*>([^<]*)</g)].map(
        m => m[1],
      );
    expect(title(source)).toHaveLength(2);
    expect(title(source + 'compare direction=right\n')).toEqual(title(source));
  });

  // A middle dot keeps with the word after it; the title still takes 2 lines (#881).
  it('keeps a title with a separator on 2 lines', () => {
    const svg = renderSvg(
      projectScene(
        checkSource(
          'diagram "Payment retries preserve the order · Send refresh events only on change" version=1\nnode a "Payment"\n',
        ),
      ),
    );
    expect(svg.split('font-size="20"').length - 1).toBe(2);
    const tight = renderSvg(
      projectScene(
        checkSource(
          'diagram "Payment retries preserve the order · One charge for each order confirmed" version=1\nnode a "Orders"\nsize a width=360 height=80\n',
        ),
      ),
    );
    expect(tight).toMatch(/<svg[^>]* width="440"/);
    expect(tight.split('font-size="20"').length - 1).toBe(2);
  });

  it('allows one subtitle', () => {
    expect(() => parseModel('subtitle "a"\nsubtitle "b"\n')).toThrow(/Duplicate/);
  });

  it('saves title, subtitle and frame width edits as the heading lines alone', () => {
    const edit = (source: string, fn: (d: Diagram) => void) => {
      const scene = checkSource(source),
        before = projectScene(scene),
        after = clone(before);
      fn(after);
      const { source: out } = translateEdit({
        source: readSource(source),
        scene,
        before: normalize(JSON.parse(JSON.stringify(before))),
        after: normalize(JSON.parse(JSON.stringify(after))),
        label: 'Edit',
        selection: [],
      });
      return printSource(out);
    };
    const text = edit(SOURCE, d => {
      d.title = 'Checkout v2';
      d.appearance.heading = { title: 'Checkout v2', width: 900 };
    });
    expect(text).toBe(SOURCE.replace(/.*\n.*\n/, 'diagram "Checkout v2" version=1 width=900\n'));
    const plain = 'node api "API"\n';
    expect(edit(plain, d => (d.appearance.heading = { subtitle: 'Why' }))).toBe(
      'diagram "" version=1\nsubtitle "Why"\n\nnode api "API"\n',
    );
  });
});
