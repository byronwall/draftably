import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSource } from '../src/dsl/compile';
import { canonicalGeometry, projectScene } from '../src/dsl/project';
import { renderSvg } from '../src/runtime/render';

const lanes = readFileSync(path.join(__dirname, '../examples/support-lanes.draft'), 'utf8');

describe('swim lanes', () => {
  it('put each step in its own lane, at one rank column across every lane', () => {
    const scene = checkSource(lanes),
      at = (id: string) => scene.byId.get(id)!;
    for (const o of scene.objects.filter(o => o.type === 'node')) {
      const lane = at(o.parent);
      expect(o.x).toBeGreaterThanOrEqual(lane.x);
      expect(o.y).toBeGreaterThanOrEqual(lane.y);
      expect(o.x + o.w).toBeLessThanOrEqual(lane.x + lane.w);
      expect(o.y + o.h).toBeLessThanOrEqual(lane.y + lane.h);
    }
    // Both branches of the outage check share a column, though they sit in different lanes.
    expect(at('link').x).toBe(at('triage').x);
    expect(at('classify').x).toBeGreaterThan(at('opens').x);
    expect(at('resolved').x).toBeGreaterThan(at('priority').x);
    // Lanes are stacked bands of one length, in file order.
    const bands = ['customer', 'bot', 'agents', 'billing_team'].map(at);
    expect(new Set(bands.map(b => b.w)).size).toBe(1);
    bands.slice(1).forEach((b, i) => expect(b.y).toBe(bands[i].y + bands[i].h));
  });

  it('need every node in a lane', () => {
    expect(() =>
      checkSource('group a "A"\nnode x "X" in=a\nnode y "Y"\nlayout root lanes'),
    ).toThrow(/every node sits in a lane; put y/);
    expect(() => checkSource('group a "A"\nnode x "X" in=a\nlayout a lanes')).toThrow(
      /layout root lanes/,
    );
  });
});

describe('a swimlane skip past another card', () => {
  const source = readFileSync(
    path.join(__dirname, '../docs/intent/diagram-quality/issues/swimlane-skip/v0.draft'),
    'utf8',
  );
  it.each([true, false])(
    'clears the card and keeps the handoff inside the lanes (forced ports %s)',
    forced => {
      const scene = checkSource(forced ? source : source.replace('from=top to=top', ''));
      const at = (id: string) => scene.byId.get(id)!;
      const routes = canonicalGeometry(projectScene(scene)).routes;
      const points = (id: string) => routes.find(r => r.id === id)!.points;
      for (const n of scene.objects.filter(o => o.type === 'node')) {
        const lane = at(n.parent);
        expect(n.y + n.h).toBeLessThanOrEqual(lane.y + lane.h - 24);
      }
      const skip = points('u3');
      expect(skip).toHaveLength(4);
      expect(skip[0]).toEqual({ x: at('c2').x + at('c2').w / 2, y: at('c2').y });
      expect(skip[1].x).toBe(skip[0].x);
      expect(skip[1].y).toBeLessThanOrEqual(Math.min(skip[0].y, at('c3').y) - 16);
      expect(skip[2].y).toBe(skip[1].y);
      expect(skip[3]).toEqual({ x: skip[2].x, y: at('c5').y });
      expect(skip[3].x).toBeLessThan(Math.min(points('u6')[0].x, points('u9')[0].x));
      const handoff = points('u1');
      expect(handoff).toHaveLength(3);
      expect(handoff[1]).toEqual({ x: handoff[0].x, y: handoff[2].y });
      expect(handoff[0].y).toBe(at('c1').y + at('c1').h);
      expect(handoff[2].x).toBe(at('c2').x);
      expect(handoff.every(p => p.x >= at('bot').x)).toBe(true);
    },
  );

  it('separates skips that share a card, and leaves authored ports to the router', () => {
    const lines = (extra: string[]) =>
      [
        'group ops "Ops"',
        'node a "Alpha" in=ops',
        'node b "Bravo?" in=ops shape=diamond',
        'node c "Charlie" in=ops',
        'node d "Delta" in=ops',
        'group cust "Customer"',
        'node z "Zulu" in=cust',
        'edge ab a -> b',
        'edge bc b -> c',
        'edge cd c -> d',
        'edge h d -> z',
        ...extra,
        'layout root lanes',
      ].join('\n');
    const routes = (src: string) => canonicalGeometry(projectScene(checkSource(src))).routes;
    const first = (r: ReturnType<typeof routes>, id: string) => r.find(x => x.id === id)!.points;
    const shared = routes(lines(['edge s1 a -> c kind=async', 'edge s2 a -> d']));
    expect(first(shared, 's1')[0].x).not.toBe(first(shared, 's2')[0].x);
    // A diamond's tip already taken by an authored edge is not planned over.
    const fixed = routes(
      [
        'group ops "Ops"',
        'node a "A?" in=ops shape=diamond',
        'node b "Bravo wide box here" in=ops',
        'node c "C?" in=ops shape=diamond',
        'node d "Delta" in=ops',
        'group rev "Review"',
        'node x "Xray" in=rev',
        'node y "Yankee" in=rev',
        'edge ab a -> b',
        'edge xy x -> y',
        'edge yc y -> c',
        'edge cd c -> d',
        'edge ac a -> c',
        'edge xc x -> c to=left',
        'layout root lanes direction=down',
      ].join('\n'),
    );
    expect(first(fixed, 'ac').at(-1)).not.toEqual(first(fixed, 'xc').at(-1));
  });

  it.each(['right', 'down'])(
    'gives each of two skips into a diamond its own tip (direction=%s)',
    dir => {
      const scene = checkSource(
        [
          'group ops "Operations"',
          'group review "Review"',
          ...['a', 'b', 'c', 'e', 'g'].map(id => `node ${id} "${id}" in=ops`),
          'node d "Ready?" in=ops shape=diamond',
          'node x "Notify" in=review',
          'edge ab a -> b',
          'edge bc b -> c',
          'edge cd c -> d',
          'edge de d -> e',
          'edge dg d -> g',
          'edge ad a -> d',
          'edge bd b -> d',
          'edge ex e -> x',
          `layout root lanes direction=${dir}`,
        ].join('\n'),
      );
      const { routes } = canonicalGeometry(projectScene(scene));
      const tips = ['ad', 'bd', 'cd'].map(id => routes.find(r => r.id === id)!.points.at(-1));
      expect(new Set(tips.map(p => `${p!.x},${p!.y}`)).size).toBe(3);
      const ops = scene.byId.get('ops')!;
      for (const p of routes.find(r => r.id === 'bd')!.points) {
        expect(p.y).toBeLessThan(ops.y + ops.h);
        expect(p.x).toBeLessThan(ops.x + ops.w);
      }
    },
  );

  // Three skips and the normal input are more lines than the diamond has tips (#828).
  it.each(['right', 'down'])(
    'gives three skips and the input into a diamond their own arrowheads (direction=%s)',
    dir => {
      const scene = checkSource(
        [
          'group ops "Operations"',
          'group review "Review"',
          ...['a', 'b', 'c', 'e', 'g'].map(id => `node ${id} "${id}" in=ops`),
          'node d "Ready?" in=ops shape=diamond',
          'node x "Notify" in=review',
          ...['ab', 'bc', 'ce', 'ed', 'dg', 'dx', 'ad', 'bd', 'cd'].map(
            id => `edge ${id} ${id[0]} -> ${id[1]}`,
          ),
          `layout root lanes direction=${dir}`,
        ].join('\n'),
      );
      const { routes } = canonicalGeometry(projectScene(scene));
      const tips = ['ed', 'ad', 'bd', 'cd'].map(id => routes.find(r => r.id === id)!.points.at(-1));
      expect(new Set(tips.map(p => `${p!.x},${p!.y}`)).size).toBe(4);
    },
  );

  // A tall card in one skip's span once lifted that track back onto the other's line.
  it.each([
    ['down', ''],
    ['right', 'size b height=152'],
  ])('stacks the far-tip tracks of two diamonds apart (direction=%s)', (dir, size) => {
    const scene = checkSource(
      [
        'group ops "Operations"',
        'group svc "Service"',
        ...['a', 'b', 'c'].map(id => `node ${id} "${id}" in=ops`),
        'node d "Ready?" in=ops shape=diamond',
        'node e "Release?" in=ops shape=diamond',
        'node f "Notify" in=svc',
        size,
        ...['ab', 'bc', 'cd', 'de', 'ef', 'ad', 'bd', 'ae', 'ce'].map(
          id => `edge ${id} ${id[0]} -> ${id[1]}`,
        ),
        `layout root lanes direction=${dir}`,
      ].join('\n'),
    );
    const { routes } = canonicalGeometry(projectScene(scene));
    // bd and ce each run below the cards to their diamond's far tip, on tracks of their own.
    const track = (id: string) =>
      routes.find(r => r.id === id)!.points[1][dir === 'down' ? 'x' : 'y'];
    expect(Math.abs(track('bd') - track('ce'))).toBeGreaterThanOrEqual(16);
  });

  it('plans skips past an authored port on another side of their cards', () => {
    const scene = checkSource(
      [
        'group review "Review"',
        'group ops "Operations"',
        'node a "Accepted?" in=ops shape=diamond',
        'node b "Validate" in=ops',
        'node c "Inspect" in=ops',
        'node d "Release" in=ops',
        'node e "Confirm" in=review',
        'node f "Exception?" in=ops shape=diamond',
        'edge ab a -> b',
        'edge bc b -> c',
        'edge cd c -> d',
        'edge de d -> e from=bottom',
        'edge ac a -> c',
        'edge ad a -> d',
        'edge af a -> f',
        'layout root lanes direction=down',
      ].join('\n'),
    );
    const { routes } = canonicalGeometry(projectScene(scene));
    // No line runs through a card that is not one of its ends.
    for (const r of routes) {
      const e = scene.edges.find(x => x.id === r.id)!;
      for (const n of scene.objects.filter(o => o.type === 'node')) {
        if (n.id === e.source || n.id === e.target) continue;
        const through = r.points.slice(1).some((q, i) => {
          const p = r.points[i];
          return (
            Math.max(p.x, q.x) > n.x + 1 &&
            Math.min(p.x, q.x) < n.x + n.w - 1 &&
            Math.max(p.y, q.y) > n.y + 1 &&
            Math.min(p.y, q.y) < n.y + n.h - 1
          );
        });
        expect(through, `${r.id} through ${n.id}`).toBe(false);
      }
    }
    // Two skips into one short side each keep their own arrowhead.
    const two = canonicalGeometry(
      projectScene(
        checkSource(
          [
            'group l1 "Support"',
            'node n0 "Validate" in=l1',
            'node n1 "Receive" in=l1 shape=diamond',
            'node n2 "Receive" in=l1',
            'node n3 "Review" in=l1 shape=diamond',
            'node n4 "Intake" in=l1',
            'edge e0 n0 -> n1 from=bottom',
            'edge e1 n1 -> n2',
            'edge e2 n2 -> n3',
            'edge e3 n3 -> n4',
            'edge e4 n2 -> n4',
            'edge e5 n0 -> n4',
            'layout root lanes direction=down',
          ].join('\n'),
        ),
      ),
    ).routes;
    const tip = (id: string) => two.find(r => r.id === id)!.points.at(-1);
    expect(tip('e4')).not.toEqual(tip('e5'));
  });

  it('keeps the label gap when a feeder slides past a lane title', () => {
    const scene = checkSource(
      [
        'group intake "Intake"',
        'node a "Receive" in=intake',
        'node b "Confirm" in=intake',
        'group ext "External service review"',
        'node c "Valid?" in=ext shape=diamond',
        'node d "Check" in=ext',
        'node e "Approve" in=ext',
        'edge ab a -> b "Please confirm your billing address"',
        'edge ac a -> c',
        'edge cd c -> d',
        'edge de d -> e',
        'edge ce c -> e',
        'layout root lanes',
      ].join('\n'),
    );
    const { byId } = scene;
    const [a, b] = [byId.get('a')!, byId.get('b')!];
    // The unlabelled gap is 56; the label needs well over twice that.
    expect(b.x - a.x - a.w).toBeGreaterThan(150);
    // The slide pushes Confirm on instead, so the feeder drops into the lane below, not round it.
    const [intake, ext] = [byId.get('intake')!, byId.get('ext')!];
    const feeder = canonicalGeometry(projectScene(scene)).routes.find(r => r.id === 'ac')!;
    for (const p of feeder.points) {
      expect(p.x).toBeGreaterThanOrEqual(intake.x);
      expect(p.y).toBeLessThanOrEqual(ext.y + ext.h);
    }
  });

  // The diamond's own input holds the tip the feeder would slide round to, so the skip there
  // takes the far tip and the feeder the track tip (#826).
  it.each([
    ['a skip out', 'Ext', 'edge ce c -> e'],
    [
      'a skip in, below a long title',
      'External service review and approval desk',
      'edge sc s -> c',
    ],
  ])('keeps a feeder inside the lanes when the diamond has %s', (_, title, skip) => {
    const scene = checkSource(
      [
        'group intake "Intake"',
        'node a "Receive" in=intake',
        'node b "Confirm" in=intake',
        `group ext "${title}"`,
        ...['s', 'm'].map(id => `node ${id} "${id}" in=ext`),
        'node c "Valid?" in=ext shape=diamond',
        ...['d', 'e'].map(id => `node ${id} "${id}" in=ext`),
        ...['ab', 'ac', 'sm', 'mc', 'cd', 'de'].map(id => `edge ${id} ${id[0]} -> ${id[1]}`),
        skip,
        'layout root lanes direction=right',
      ].join('\n'),
    );
    const { byId } = scene;
    const [intake, ext, c] = ['intake', 'ext', 'c'].map(id => byId.get(id)!);
    const feeder = canonicalGeometry(projectScene(scene)).routes.find(r => r.id === 'ac')!;
    for (const p of feeder.points) {
      expect(p.y).toBeGreaterThanOrEqual(intake.y);
      expect(p.y).toBeLessThanOrEqual(ext.y + ext.h);
      expect(p.x).toBeLessThanOrEqual(intake.x + intake.w);
    }
    expect(feeder.points.at(-1)).toEqual({ x: c.x + c.w / 2, y: c.y });
  });

  // With direction=auto the feeder still reads along the lanes into the diamond's track tip
  // (#826, #889).
  it.each(['Review', 'External service review and approval desk'])(
    'keeps a labelled feeder inside the lanes with direction=auto (%s)',
    async title => {
      const out = await renderSvg(
        [
          'diagram "Submission" version=1',
          'group u "Intake"',
          `group v "${title}"`,
          'group w "Archive"',
          'node a "Customer" in=u',
          'node b "Triage" in=u',
          ...['c Clarify', 'd Escalate', 'f Resolve', 'g Record'].map(s => {
            const [id, name] = s.split(' ');
            return `node ${id} "${name}" in=v`;
          }),
          'node e "Approve?" in=v shape=diamond',
          'node h "Archive record" in=w',
          ...['ab', 'cd', 'de', 'ef', 'fg', 'eg', 'gh'].map(
            id => `edge ${id} ${id[0]} -> ${id[1]}`,
          ),
          'edge ae a -> e "Confirm approval before sending the record"',
          'layout root lanes',
        ].join('\n'),
      );
      expect(out.ok).toBe(true);
      const g = out.ok ? out.value.geometry! : undefined;
      const lanes = Object.values(g?.groups ?? {});
      for (const p of g!.edges.ae.points) {
        expect(p.x).toBeGreaterThanOrEqual(Math.min(...lanes.map(l => l.x)));
        expect(p.x).toBeLessThanOrEqual(Math.max(...lanes.map(l => l.x + l.width)));
        expect(p.y).toBeGreaterThanOrEqual(Math.min(...lanes.map(l => l.y)));
        expect(p.y).toBeLessThanOrEqual(Math.max(...lanes.map(l => l.y + l.height)));
      }
      const e = g!.nodes.e;
      expect(g!.edges.ae.points.at(-1)).toEqual({ x: e.x + e.width / 2, y: e.y });
    },
  );

  // A chain that starts at a decision handing up keeps every line inside the lanes when the card it
  // hands up to is wider (#825). At width 330 the leg leaves the lanes on main too.
  it.each([undefined, 220])(
    'keeps a decision-first chain inside the lanes (card width %s)',
    async width => {
      const out = await renderSvg(
        [
          'diagram "C" version=1',
          'group y "Service"',
          'group x "Customer"',
          'node a "Open ticket" in=x shape=diamond',
          'node b "Check address" in=y',
          'node c "Need approval?" in=x',
          'node d "Receive reply" in=y',
          'edge e0 a -> b "yes"',
          'edge e1 b -> c',
          'edge e2 c -> d "yes"',
          'layout root lanes',
          ...(width ? [`size b width=${width}`] : []),
        ].join('\n'),
      );
      expect(out.ok).toBe(true);
      const g = out.ok ? out.value.geometry! : undefined;
      const lanes = Object.values(g?.groups ?? {});
      for (const e of Object.values(g!.edges))
        for (const p of e.points) {
          expect(p.x).toBeGreaterThanOrEqual(Math.min(...lanes.map(l => l.x)));
          expect(p.x).toBeLessThanOrEqual(Math.max(...lanes.map(l => l.x + l.width)));
          expect(p.y).toBeGreaterThanOrEqual(Math.min(...lanes.map(l => l.y)));
          expect(p.y).toBeLessThanOrEqual(Math.max(...lanes.map(l => l.y + l.height)));
        }
    },
  );

  it.each(['right', 'down'])('gives overlapping skips their own tracks (direction=%s)', dir => {
    const scene = checkSource(
      [
        'group a "Alpha"',
        ...['a1', 'a2', 'a3', 'a4'].map(id => `node ${id} "${id}" in=a`),
        'group b "Beta"',
        'node b1 "Other" in=b',
        'edge e1 a1 -> a2',
        'edge e2 a2 -> a3',
        'edge e3 a3 -> a4',
        'edge s1 a1 -> a3',
        'edge s2 a2 -> a4',
        'edge h a4 -> b1',
        `layout root lanes direction=${dir}`,
      ].join('\n'),
    );
    const routes = canonicalGeometry(projectScene(scene)).routes;
    const track = (id: string) => routes.find(r => r.id === id)!.points[1];
    const across = dir === 'right' ? 'y' : 'x';
    expect(Math.abs(track('s1')[across] - track('s2')[across])).toBeGreaterThanOrEqual(16);
  });

  // The second case pins the inner skip's port on the track side of a card the outer one passes.
  // The third labels the pinned skip, which once ran under the other one's track (#827).
  it.each([
    ['down', '', 's1'],
    ['right', ' from=top', 's1'],
    ['right', ' from=top', 's2'],
  ])(
    'gives a long skip label room beside its track (direction=%s%s, %s)',
    async (dir, port, id) => {
      const label = ' "Confirm before processing the order and sending it to collections"';
      const out = await renderSvg(
        [
          'diagram "Skip label" version=1',
          'group ops "Ops"',
          ...['a', 'b', 'c', 'd'].map(id => `node ${id} "${id}" in=ops`),
          'group cust "Customer"',
          'node z "Zulu" in=cust',
          'edge ab a -> b',
          'edge bc b -> c',
          'edge cd c -> d',
          `edge s1 a -> c${id === 's1' ? label : ''}`,
          `edge s2 b -> d${id === 's2' ? label : ''}${port}`,
          'edge h d -> z',
          `layout root lanes direction=${dir}`,
        ].join('\n'),
      );
      expect(out.ok).toBe(true);
      const { edges = {}, nodes = {} } = (out.ok && out.value.geometry) || {};
      const box = edges[id].label!;
      const inside = (x: number, y: number) =>
        x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;
      // No other line runs through the label, and it covers no card.
      for (const [other, e] of Object.entries(edges)) {
        if (other === id) continue;
        for (let i = 1; i < e.points.length; i++)
          for (let t = 0; t <= 1; t += 0.05) {
            const [p, q] = [e.points[i - 1], e.points[i]];
            expect(inside(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t)).toBe(false);
          }
      }
      for (const n of Object.values(nodes))
        expect(
          n.x < box.x + box.width &&
            box.x < n.x + n.width &&
            n.y < box.y + box.height &&
            box.y < n.y + n.height,
        ).toBe(false);
    },
  );
});

describe('swimlane handoff spacing', () => {
  const series = [
    'group work "Work"',
    'node one "Receive" in=work',
    'node two "Review" in=work',
    'node three "Publish" in=work',
    'edge first one -> two "this label requires a wider horizontal gap"',
    'edge second two -> three',
    'layout root lanes',
  ].join('\n');

  it('keeps the full labelled and unlabelled gaps in a single lane', () => {
    const { byId } = checkSource(series);
    const gap = (a: string, b: string) => byId.get(b)!.x - byId.get(a)!.x - byId.get(a)!.w;
    expect(gap('one', 'two')).toBe(179);
    expect(gap('two', 'three')).toBe(56);
  });

  it('keeps the approach to explicit along-axis ports', () => {
    const fixed = series
      .replace('node two', 'group other "Other"\nnode two')
      .replace('"Review" in=work', '"Review" in=other')
      .replace('horizontal gap"', 'horizontal gap" from=right to=left');
    const { byId } = checkSource(fixed);
    expect(byId.get('two')!.x - byId.get('one')!.x - byId.get('one')!.w).toBe(179);
  });

  it('compacts an alternating chain while keeping every lane ordered', () => {
    const source = readFileSync(
      path.join(__dirname, '../docs/intent/diagram-quality/issues/swimlane-handoffs/v0.draft'),
      'utf8',
    );
    const scene = checkSource(source),
      { byId } = scene;
    const { routes } = canonicalGeometry(projectScene(scene));
    expect(routes.every(r => r.points.length <= 3)).toBe(true);
    expect(byId.get('bot')!.w).toBeLessThan(1500);
    const down = checkSource(source.replace('fit=wide', 'direction=down'));
    // The vertical recipe needs its original separation for forward-facing ports.
    expect(down.byId.get('bot')!.h).toBe(1406);
    const bot = ['f2', 'f4', 'f6', 'f7b', 'f9'].map(id => byId.get(id)!);
    bot.slice(1).forEach((n, i) => expect(n.x - bot[i].x - bot[i].w).toBeGreaterThanOrEqual(56));
  });

  // Each drawing once broke the compaction: a centred return step left no run for
  // its label, a boxed target hid the label from the gap, and a card slid over an
  // authored top approach.
  it.each([
    [
      'return',
      'group customer "Customer"\nnode opens "Opens a ticket" in=customer\n' +
        'node resolved "Sees it resolved" in=customer\ngroup agents "Support agents"\n' +
        'node triage "Triage" in=agents\nedge e1 opens -> triage\n' +
        'edge e2 triage -> resolved "Address verified"',
    ],
    [
      'boxed',
      'group intake "Intake"\nnode a "Receive" in=intake\ngroup rv "Review"\n' +
        'group review "Case review" in=rv\nnode b "Inspect" in=review\nnode c "Decide" in=rv\n' +
        'edge ab a -> b "Please confirm your billing address"\nedge bc b -> c',
    ],
    [
      'both legs labelled',
      'group intake "Intake"\ngroup review "Case review"\nnode decision "Approve?" in=review\n' +
        'node request "Send request" in=intake\nnode verified "Address verified?" in=review\n' +
        'edge handoff decision -> request "Please confirm the address for this account"\n' +
        'edge result request -> verified "yes"',
    ],
    [
      'out and back, the handoff out labelled',
      'group customer "Customer"\ngroup service "Support"\nnode a "Open ticket" in=customer\n' +
        'node b "Check address" in=service\nnode c "Receive reply" in=customer\n' +
        'edge e1 a -> b "Needs review"\nedge e2 b -> c "yes"',
    ],
    [
      'two out and backs in a chain',
      'group customer "Customer"\ngroup service "Support"\nnode a "Open ticket" in=customer\n' +
        'node c "Receive reply" in=customer\nnode b "Check address" in=service\n' +
        'node d "Notify the supervisor" in=service\nedge e1 a -> b\n' +
        'edge e2 b -> c "Has open tickets"\nedge e3 c -> d "Notify supervisor"',
    ],
    [
      'a chain from a decision',
      'group customer "Customer"\ngroup service "Service"\n' +
        'node a "Need approval?" in=service shape=diamond\nnode b "Check address" in=customer\n' +
        'node c "Receive reply" in=service\nnode d "Notify supervisor" in=customer\n' +
        'edge e1 a -> b "Notify the duty supervisor"\nedge e2 b -> c\n' +
        'edge e3 c -> d "Request supervisor approval before shipment"',
    ],
    [
      'a chain of out and backs, both legs labelled (#825)',
      'group x "Customer"\ngroup y "Support"\nnode a "Ask" in=x\nnode b "Triage" in=y\n' +
        'node c "Reply" in=x\nnode d "Close" in=y\nedge ab a -> b "sends"\n' +
        'edge bc b -> c "asks"\nedge cd c -> d "answers"',
    ],
    [
      'a chain from a decision that hands up to the lane above (#825)',
      'group y "Service"\ngroup x "Customer"\nnode a "Open ticket" in=x shape=diamond\n' +
        'node b "Check address" in=y\nnode c "Need approval?" in=x\nnode d "Receive reply" in=y\n' +
        'edge e0 a -> b "yes"\nedge e1 b -> c\nedge e2 c -> d "yes"',
    ],
    [
      'fixed',
      'group intake "Intake"\nnode i2 "Step two" in=intake\nnode i4 "Step four" in=intake\n' +
        'group review "Review"\nnode r1 "Step one" in=review\nnode r3 "Step three" in=review\n' +
        'edge e1 r1 -> i2\nedge e2 i2 -> r3 to=top\nedge e3 r3 -> i4',
    ],
  ])('keeps labels on their handoffs and clear routes (%s)', async (_, body) => {
    const out = await renderSvg(`diagram "Handoffs" version=1\n${body}\nlayout root lanes`);
    expect(out.ok).toBe(true);
    const edges = Object.values((out.ok && out.value.geometry?.edges) || {});
    const lanes = Object.values((out.ok && out.value.geometry?.groups) || {});
    for (const e of edges) {
      expect(e.blocked).toBe(false);
      // Every line stays inside the lane frames.
      for (const p of e.points) {
        expect(p.x).toBeGreaterThanOrEqual(Math.min(...lanes.map(l => l.x)));
        expect(p.x).toBeLessThanOrEqual(Math.max(...lanes.map(l => l.x + l.width)));
        expect(p.y).toBeGreaterThanOrEqual(Math.min(...lanes.map(l => l.y)));
        expect(p.y).toBeLessThanOrEqual(Math.max(...lanes.map(l => l.y + l.height)));
      }
      // No other line runs under the label.
      if (e.label)
        for (const o of edges.filter(o => o !== e))
          for (let i = 1; i < o.points.length; i++)
            for (let t = 0; t <= 1; t += 0.05) {
              const [p, q] = [o.points[i - 1], o.points[i]],
                x = p.x + (q.x - p.x) * t,
                y = p.y + (q.y - p.y) * t;
              expect(
                x > e.label.x &&
                  x < e.label.x + e.label.width &&
                  y > e.label.y &&
                  y < e.label.y + e.label.height,
              ).toBe(false);
            }
      const { label, points } = e;
      if (!label) continue;
      expect(label.y).toBeGreaterThanOrEqual(0);
      // The label sits on its own line, or beside a vertical run of it.
      const near = points.slice(1).some((b, i) => {
        const a = points[i];
        const dx = Math.max(
          0,
          Math.min(a.x, b.x) - label.x - label.width,
          label.x - Math.max(a.x, b.x),
        );
        const dy = Math.max(
          0,
          Math.min(a.y, b.y) - label.y - label.height,
          label.y - Math.max(a.y, b.y),
        );
        return Math.hypot(dx, dy) <= 16;
      });
      expect(near).toBe(true);
    }
  });
});
