import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/dsl/compile';
import { projectScene, visibleRects } from '../src/dsl/project';
import { computeRoutes } from '../src/model/routes';
import type { Point } from '../src/model/types';

// Diagram report 80676216dbab (2026-12-10), as sent with its words hidden.
const report = readFileSync(path.join(__dirname, 'fixtures/report-80676216.draft'), 'utf8');
// Diagram report 113b357ad69e (2026-12-10): a dashed line circled the drawing at crossing-penalty=900.
const detour = readFileSync(path.join(__dirname, 'fixtures/report-113b357a.draft'), 'utf8');
// Diagram reports 57387163f2ba, 6a8a402e78a2 and b8068bf6c34e (2026-12-11): one line circled a
// group to dodge a crossing, at the default crossing-penalty and at 900.
const wide = (id: string) =>
  readFileSync(path.join(__dirname, `fixtures/report-${id}.draft`), 'utf8');
const lengthOf = (ps: Point[]) =>
  ps.slice(1).reduce((n, p, i) => n + Math.abs(p.x - ps[i].x) + Math.abs(p.y - ps[i].y), 0);

async function drawn(text: string) {
  const doc = projectScene(await compile(text)),
    { vg, rects } = visibleRects(doc),
    { routes } = computeRoutes(doc, vg, rects, { previous: [] });
  return new Map(routes.map(r => [r.id, r]));
}

/** Whether two orthogonal paths cross: an upright and a level segment meet inside both. */
function cross(p: Point[], q: Point[]) {
  const segs = (ps: Point[]) => ps.slice(1).map((b, i) => [ps[i], b] as const);
  return segs(p).some(([a, b]) =>
    segs(q).some(([c, d]) => {
      const [v, h] =
        Math.abs(a.x - b.x) < 0.01
          ? [
              [a, b],
              [c, d],
            ]
          : [
              [c, d],
              [a, b],
            ];
      if (Math.abs(v[0].x - v[1].x) > 0.01 || Math.abs(h[0].y - h[1].y) > 0.01) return false;
      const x = v[0].x,
        y = h[0].y;
      return (
        x > Math.min(h[0].x, h[1].x) + 0.5 &&
        x < Math.max(h[0].x, h[1].x) - 0.5 &&
        y > Math.min(v[0].y, v[1].y) + 0.5 &&
        y < Math.max(v[0].y, v[1].y) - 0.5
      );
    }),
  );
}

describe('routes from live diagram reports', () => {
  it('takes two crossings rather than circle the drawing at a raised crossing cost (#879)', async () => {
    // e5 ran 2349px round every group to avoid 2 crossings; the direct route is about 1224px.
    const e5 = (await drawn(detour)).get('e5')!;
    expect(lengthOf(e5.points)).toBeLessThan(1400);
  });

  it.each([
    // The sender drew each line through the middle; the detours ran 1071px, 1373px and 1556px.
    ['57387163', 'e4', 850],
    ['6a8a402e', 'e11', 1000],
    ['b8068bf6', 'c12', 500],
  ])('takes a crossing rather than circle a group (#879, report %s)', async (id, edge, most) => {
    const line = (await drawn(wide(id))).get(edge)!;
    expect(lengthOf(line.points)).toBeLessThan(most);
  });

  it('fans four lines from a column group into one side of their target (#849)', async () => {
    // The sender expected a3 to leave bagel's right like its siblings, not detour over the
    // group's top, and with a little more room to enter ferry lower with no crossing.
    const routes = await drawn(report),
      fan = ['a1', 'a2', 'a3', 'a4'].map(id => routes.get(id)!);
    for (const r of fan) expect([r.id, r.fromSide, r.toSide]).toEqual([r.id, 'right', 'left']);
    for (const [i, r] of fan.entries())
      for (const q of fan.slice(i + 1))
        expect(cross(r.points, q.points), r.id + '×' + q.id).toBe(false);
  });

  it('keeps a pinned box its size, so it never grows into a pinned neighbour', async () => {
    // Pinned where a 71px-tall ferry leaves frame 21px of room: port room must not grow ferry.
    const scene = await compile(`${report}\npin ferry x=325 y=48\npin frame x=325 y=140\n`);
    expect(scene.diagnostics.filter(d => d.level === 'error')).toEqual([]);
  });

  it("sends a hub's lines into a column straight out of its side, one each (#850)", async () => {
    // forest feeds five boxes stacked in farmland, beside it in the row. The sender expected
    // forest to grow to about the column's height and each line to leave its right side straight.
    const routes = await drawn(report);
    for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) {
      const r = routes.get(id)!;
      expect([id, r.fromSide, r.toSide, r.points.length]).toEqual([id, 'right', 'left', 2]);
    }
  });

  it('keeps each label off the corners of its own line (#907)', async () => {
    // Diagram report 7c69480fc093 (2026-12-11): e2's three-line label sat on its short level
    // segment and hid both turns, so the reader could not follow the line into the table.
    const routes = await drawn(wide('7c69480f'));
    for (const r of routes.values()) {
      if (!r.label) continue;
      const l = r.label,
        hidden = r.points
          .slice(1, -1)
          .filter(p => Math.abs(p.x - l.x) < l.w / 2 && Math.abs(p.y - l.y) < l.h / 2);
      expect([r.id, hidden]).toEqual([r.id, []]);
    }
  });

  it('steps a label off another line rather than onto its turn (#907)', async () => {
    // A two-way link in a private diagram (words hidden): once luto_3's label left its own corner,
    // tace_6's label took the room and hid luto_3's top run and turn.
    const routes = await drawn(
      readFileSync(path.join(__dirname, 'fixtures/population-51f64997.draft'), 'utf8'),
    );
    for (const r of routes.values()) {
      if (!r.label) continue;
      const l = r.label,
        // The text, inside the label's 8px padding.
        hit = (p: Point) => Math.abs(p.x - l.x) < l.w / 2 - 8 && Math.abs(p.y - l.y) < l.h / 2,
        under = [...routes.values()].filter(o => o !== r && o.points.slice(1, -1).some(hit));
      expect([r.id, under.map(o => o.id)]).toEqual([r.id, []]);
    }
  });

  it('routes a line between two cells of one group round the outline (#905, #975)', async () => {
    // Report b8068bf6c34e, cut down: the router kept such a line inside the group, where the
    // cells leave no room, so it ran back through them. With three columns, frame and forest sit
    // over empty slots: they meet the outline through them, and no stub blocks atlanta's side.
    const cells = ['atlanta', 'frame', 'forest', 'chipmunk'];
    for (const columns of [2, 3]) {
      const text = [
        'node src "Source"',
        'group glide "Kayak creek"',
        ...cells.map(c => `node ${c} "${c}" in=glide`),
        'node out "Out"',
        'edge c0 src -> atlanta',
        'edge c6 frame -> atlanta "Trout"',
        'edge c7 atlanta -> forest "Hamlet"',
        'edge c8 atlanta -> chipmunk "Butte"',
        'edge c9 forest -> out',
        `layout glide cells columns=${columns}`,
        'layout root flow direction=right',
      ].join('\n');
      const doc = projectScene(await compile(text)),
        { vg, rects } = visibleRects(doc),
        { routes } = computeRoutes(doc, vg, rects, { previous: [] });
      for (const r of routes) {
        // Inside a cell, past a line's own ports.
        const through = r.points.slice(1).some((b, i) => {
          const a = r.points[i];
          return cells.some(id => {
            const c = rects.get(id)!;
            return (
              Math.max(a.x, b.x) > c.x + 1 &&
              Math.min(a.x, b.x) < c.x + c.w - 1 &&
              Math.max(a.y, b.y) > c.y + 1 &&
              Math.min(a.y, b.y) < c.y + c.h - 1
            );
          });
        });
        expect([columns, r.id, r.blocked, through]).toEqual([columns, r.id, false, false]);
      }
    }
  });

  it('stretches a hub past an item only when its straight lines clear that item (#1044)', async () => {
    // client feeds out's five members past tag. A short tag with no lines clears every straight
    // line; a tag with its own line (the HTTP/2 control) or a tall one does not. A pinned client
    // stretches too, as nothing pinned stands in its way.
    const fan = [0, 1, 2, 3, 4].map(
        i => `node o${i} "Member ${i}" in=out\nedge c${i} client -> o${i}`,
      ),
      tall = 'node tag "A note that runs\\nover three\\nlines"',
      draw = (...extra: string[]) =>
        drawn(
          [
            'node client "Client"',
            'group out "Out"',
            ...fan,
            'layout out column',
            'layout root row',
          ]
            .concat(extra)
            .join('\n'),
        ),
      bends = (routes: Awaited<ReturnType<typeof drawn>>) =>
        [0, 1, 2, 3, 4].map(i => routes.get(`c${i}`)!.points.length - 2);
    const between = ['order root client tag out'];
    expect(bends(await draw('node tag "Tag"', ...between))).toEqual([0, 0, 0, 0, 0]);
    expect(bends(await draw('pin client x=0 y=0'))).toEqual([0, 0, 0, 0, 0]);
    for (const control of [
      ['node tag "Tag"', 'node db "DB"', 'edge s tag -> db', ...between],
      [tall, ...between],
    ])
      expect(bends(await draw(...control)), control[0]).not.toEqual([0, 0, 0, 0, 0]);
  });
});
