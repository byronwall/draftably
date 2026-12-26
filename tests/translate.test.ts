import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSource } from '../src/dsl/compile';
import { projectScene } from '../src/dsl/project';
import { printSource, readSource } from '../src/dsl/syntax';
import {
  movedOutsideEdit,
  planLineDrop,
  reflowGroup,
  translateEdit,
  UnsupportedEdit,
} from '../src/dsl/translate';
import * as edits from '../src/model/edits';
import { clone } from '../src/model/geometry';
import type { Diagram } from '../src/model/types';

const checkout = readFileSync(path.join(__dirname, '../examples/checkout.draft'), 'utf8');

/** The repro from issues #424 and #437. */
const SCORING = `diagram "Score a change so reviewers know their posture" version=1
subtitle "Objective scores on the change replace guessing from diff size"

group bug "Defect: impact" color=red
node disrupt "Disruption: crash, feature\\nunusable, or retry works" in=bug
node scope "Scope: one user\\nor every user" in=bug
group dev "Dev work: impact on developers" color=blue
node touches "Who it touches" in=dev
node odds "Odds it hurts\\nor helps others" in=dev
node process "Process, skills, docs\\nvs architecture, refactor, API" in=dev
node today "Today: description\\nand diff size" color=stone
node scores "Scores in the description or labels" color=amber shade=300
group posture "Reviewer posture" color=slate
node accept "Default accept" in=posture
node caution "Default caution" in=posture
node reject "Default reject" in=posture

edge s1 bug -> scores
edge s2 dev -> scores
edge s3 today -> scores "replaces" kind=async
edge s4 scores -> posture "sets"

layout root engine=layered direction=down
layout bug row
layout dev row
layout posture row

legend red "Defect scoring"
legend blue "Dev-work scoring"
legend amber shade=300 "What we add"
legend line dashed "Today's signal"
`;

/** Apply an editor edit to the projected file and return the new source and its scene. */
function edit(source: string, label: string, selection: string[], fn: (d: Diagram) => void) {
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
  const text = printSource(result.source);
  return { text, scene: checkSource(text), result };
}

describe('translating editor edits', () => {
  it('recomputes the queue from edited capacity and preserves authored mark styles', () => {
    const source = `node seats "Places" count=3
units seats columns=3
node people "Passengers" count=3 on=seats
units people icon=user color=blue
node q "Waiting" overflow-of=people`;
    const { text, scene } = edit(source, 'Edit units', ['seats'], d => {
      edits.setObjectField(d, 'seats', { count: 1, units: { line: 0, columns: 4, size: 18 } });
    });
    expect(scene.byId.get('q')?.chart?.count).toBe(2);
    expect(scene.byId.get('seats')?.units?.columns).toBe(4);
    expect(text).toContain('units people icon=user color=blue');
    const doc = projectScene(scene);
    const copy = edits.pasteFragment(doc, edits.copyFragment(doc, ['q']));
    const snapshot = copy.doc.graph.nodes.find(n => n.id === copy.selected[0]);
    expect(snapshot?.count).toBe(2);
    expect(snapshot?.units?.icon).toBe('user');
    expect(snapshot?.overflowOf).toBeUndefined();
  });
  it('saves a drag as a relative preference next to the nearest sibling', () => {
    const { text, scene, result } = edit(checkout, 'Move objects', ['db'], d => {
      const api = d.layout.nodes.platform;
      d.layout.nodes.db.x = api.x + api.w + 40;
      d.layout.nodes.db.y = api.y + 200;
    });
    expect(text).toMatch(/^near db platform side=right gap=40 offset=\d+$/m);
    expect(result.notes[0]).toBe('Placed Postgres right of Commerce platform');
    const platform = scene.byId.get('platform')!,
      db = scene.byId.get('db')!;
    expect(db.x).toBe(platform.x + platform.w + 40);
  });

  it('places a node dropped under a neighbour below it, not beside the one across the gap', () => {
    // Issue #237: `paid` dropped under `declined` in submitPayment's row was saved right of it.
    const source = [
      'group client "Browser"',
      'node click "Click Pay" in=client',
      'node req "submitPayment" in=client',
      'node ok "paid" in=client shape=pill',
      'node err "declined (try again)" in=client shape=pill',
      'edge s1 click -> req',
      'layout root flow direction=down',
      'stay ok x=0 y=0',
      'stay click x=188 y=0',
      'stay err x=376 y=0',
      'stay req x=188 y=85',
      '',
    ].join('\n');
    const { text, scene, result } = edit(source, 'Move objects', ['ok'], d => {
      const req = d.layout.nodes.req;
      d.layout.nodes.ok.x = req.x + req.w + 24;
      d.layout.nodes.ok.y = req.y;
    });
    expect(text).toMatch(/^near ok err side=below gap=29$/m);
    expect(result.notes[0]).toBe('Placed paid below declined (try again)');
    const req = scene.byId.get('req')!;
    expect(scene.byId.get('ok')).toMatchObject({ x: req.x + req.w + 24, y: req.y });
    expect(result.drops).toEqual([expect.objectContaining({ id: 'ok', x: req.x + req.w + 24 })]);
  });

  it('moves a soft group by giving each member a stay', () => {
    const source = [
      'node ingress "Ingress"',
      'group mon "Monitoring" frame=soft',
      'node prom "Prometheus" in=mon',
      'node graf "Grafana" in=mon',
      'edge e1 ingress -> prom',
      'edge e2 prom -> graf',
      '',
    ].join('\n');
    const was = checkSource(source);
    const { text, scene } = edit(source, 'Move objects', ['mon'], d => {
      for (const id of ['mon', 'prom', 'graf']) d.layout.nodes[id].y += 200;
    });
    const stays = text.split('\n').filter(l => l.startsWith('stay '));
    expect(stays.filter(l => /^stay (prom|graf) /.test(l))).toHaveLength(2);
    expect(text).not.toMatch(/^(stay|near|nudge) mon /m);
    for (const id of ['prom', 'graf'])
      expect(scene.byId.get(id)!.y - scene.byId.get('ingress')!.y).toBe(
        was.byId.get(id)!.y - was.byId.get('ingress')!.y + 200,
      );
  });

  it('keeps comments and unrelated statements when saving', () => {
    const { text } = edit(checkout, 'Move objects', ['db'], d => {
      d.layout.nodes.db.y += 300;
    });
    expect(text).toContain('# Customer-facing entry points.');
    expect(text).toContain('node payments "Payments" in=services shape=pill # charges cards');
    expect(text).toContain('# Layout refinements');
  });

  it('pins at the parent-local position and releases to a soft anchor', () => {
    const pinned = edit(checkout, 'Pin objects', ['orders'], d => {
      d.layout.nodes.orders.pinned = true;
    });
    const orders = checkSource(checkout).byId.get('orders')!;
    expect(pinned.text).toContain(`pin orders x=${orders.localX} y=${orders.localY}`);
    const released = edit(pinned.text, 'Unpin objects', ['orders'], d => {
      d.layout.nodes.orders.pinned = false;
    });
    expect(released.text).not.toMatch(/^pin orders/m);
    expect(released.text).toContain(`stay orders x=${orders.localX} y=${orders.localY}`);
  });

  it('writes requested sizes for shapes and containers', () => {
    const node = edit(checkout, 'Resize shape', ['api'], d => {
      d.layout.nodes.api.w = 240;
    });
    expect(node.text).toContain('size api width=240 height=56');
    const group = edit(checkout, 'Resize container', ['services'], d => {
      d.layout.nodes.services.x -= 3; // grid snapping
      d.layout.nodes.services.w += 100;
      d.layout.nodes.services.h += 60;
    });
    const before = checkSource(checkout).byId.get('services')!;
    expect(group.text).toContain(
      `layout services row gap=56 min-width=${before.w + 100} min-height=${before.h + 60}`,
    );
    expect(group.scene.byId.get('services')!.w).toBe(before.w + 100);
    expect(group.text).not.toMatch(/^near services/m);
  });

  it('keeps height=auto and min-height through a width-only resize', () => {
    const source =
      'node a "Build"\nnode b "Ship"\nedge a-b a -> b\n\nsize a width=140 height=auto min-height=90\n';
    const wider = edit(source, 'Resize shape', ['a'], d => {
      d.layout.nodes.a.w = 200;
    });
    expect(wider.text).toContain('size a width=200 height=auto min-height=90');
    const taller = edit(source, 'Resize shape', ['a'], d => {
      d.layout.nodes.a.h = 130;
    });
    expect(taller.text).toContain('size a width=140 height=130');
    expect(taller.text).not.toContain('min-height');
  });

  it('leaves no layout notes after a plain resize', () => {
    // Issue #437: a resize anchored its neighbours where they were, and the relayout broke them.
    const source = SCORING;
    const { text, scene } = edit(source, 'Resize shape', ['disrupt'], d => {
      d.layout.nodes.disrupt.w += 120;
    });
    expect(text).toMatch(/^size disrupt /m);
    expect(scene.diagnostics.filter(d => d.level !== 'info')).toEqual([]);
  });

  it('adds, renames, connects, styles and deletes with readable ids', () => {
    const { text, result } = edit(checkout, 'Add shape', [], d => {
      const id = edits.addNode(
        d,
        { title: 'Fraud check', parentId: 'services' },
        { x: 900, y: 600 },
      );
      edits.addEdge(d, { from: 'payments', to: id, label: 'score' });
      edits.setTitle(d, 'api', 'Gateway');
      edits.setStyle(d, 'db', { color: 'rose', shape: 'diamond' });
      edits.deleteObjects(d, ['web']);
    });
    expect(text).toMatch(/^node fraud-check "Fraud check" in=services$/m);
    expect(text).toMatch(/^edge payments-fraud-check payments -> fraud-check "score"$/m);
    expect(text).toContain('node api "Gateway" in=platform');
    expect(text).toContain('node db "Postgres" color=rose shape=diamond');
    expect(text).not.toMatch(/web/);
    expect([...result.ids.values()]).toEqual(['fraud-check', 'payments-fraud-check']);
  });

  it('wraps objects in a new group and ungroups them', () => {
    const wrapped = edit(checkout, 'Create container', [], d => {
      edits.wrapInContainer(d, ['db'], { x: 0, y: 0 });
    });
    expect(wrapped.text).toMatch(/^group container "Container"$/m);
    expect(wrapped.text).toContain('node db "Postgres" color=violet in=container');
    const flat = edit(wrapped.text, 'Ungroup', [], d => edits.ungroup(d, ['container']));
    expect(flat.text).not.toMatch(/container/);
  });

  it('reverses and restyles connections', () => {
    const { text } = edit(checkout, 'Reverse connection', [], d => {
      edits.reverseEdge(d, 'charge');
      d.graph.edges.find(e => e.id === 'persist')!.dashed = false;
    });
    expect(text).toContain('edge charge payments -> orders "authorize"');
    expect(text).toContain('edge persist orders -> db "persist"\n');
  });

  it('moves one end of a connection in place', () => {
    const line = (src: string, id: string) =>
      src.split('\n').findIndex(l => l.startsWith(`edge ${id} `));
    for (const [end, to, want] of [
      ['to', 'payments', 'edge persist orders -> payments "persist" kind=async'],
      ['from', 'payments', 'edge persist payments -> db "persist" kind=async'],
    ] as const) {
      const { text } = edit(checkout, 'Reconnect', ['persist'], d =>
        edits.reconnectEdge(d, 'persist', end, to),
      );
      const was = checkout.split('\n'),
        now = text.split('\n'),
        at = line(checkout, 'persist');
      expect(now[at]).toBe(want);
      expect(now.filter((_, i) => i !== at)).toEqual(was.filter((_, i) => i !== at));
    }
  });

  it('rejects edits the file cannot express', () => {
    expect(() =>
      edit(checkout, 'Add waypoint', [], d => edits.addWaypoint(d, 'charge', { x: 10, y: 10 })),
    ).toThrow(UnsupportedEdit);
  });

  it('does not write geometry for objects that were not edited', () => {
    const { text } = edit(checkout, 'Move objects', ['db'], d => {
      d.layout.nodes.web.x += 50; // a side effect, not the selection
    });
    expect(text).toBe(printSource(readSource(checkout)));
  });
});

describe('drops that change structure', () => {
  const lanes = readFileSync(path.join(__dirname, '../examples/support-lanes.draft'), 'utf8');
  const hints = (text: string) => text.split('\n').filter(l => /^(near|nudge|stay|pin) /.test(l));

  it('saves a drop past a sibling in a column as the order, with no position lines', () => {
    // `clients` has no layout line, so it is a column: Web app above Mobile app.
    const { text, scene, result } = edit(checkout, 'Move objects', ['web'], d => {
      const mobile = d.layout.nodes.mobile;
      d.layout.nodes.web.y = mobile.y + mobile.h / 2 + 4;
    });
    expect(text).toMatch(/^order clients mobile web$/m);
    expect(hints(text)).toEqual([]);
    expect(result.notes).toEqual(['Moved Web app after Mobile app']);
    expect(scene.byId.get('mobile')!.y).toBeLessThan(scene.byId.get('web')!.y);
    // No refinement gives way: the file has none.
    expect(scene.diagnostics.filter(d => /gave way|ignored/.test(d.message))).toEqual([]);
  });

  it('keeps a drop beside a row as a position: it left the line', () => {
    const { text } = edit(checkout, 'Move objects', ['payments'], d => {
      const orders = d.layout.nodes.orders;
      d.layout.nodes.payments.x = orders.x - 30;
      d.layout.nodes.payments.y = orders.y + orders.h + 40;
    });
    expect(text).not.toMatch(/^order /m);
    expect(text).toMatch(/^near payments orders side=below/m);
  });

  it('moves a box into a row at the place it was dropped and closes the gap it left', () => {
    const { text, scene } = edit(checkout, 'Move objects', ['web'], d => {
      const orders = d.layout.nodes.orders;
      d.graph.nodes.find(n => n.id === 'web')!.parentId = 'services';
      d.layout.nodes.web.x = orders.x - 40;
      d.layout.nodes.web.y = orders.y;
    });
    expect(text).toMatch(/^node web "Web app" in=services$/m);
    // `web` is declared before `orders`, so the file already says this order.
    expect(text).not.toMatch(/^order /m);
    // Mobile app is the only box left in its container and is not held where it was.
    expect(text).not.toMatch(/^(stay|near|nudge) (web|mobile|orders|payments) /m);
    const x = (id: string) => scene.byId.get(id)!.x;
    expect(x('web')).toBeLessThan(x('orders'));
    expect(x('orders')).toBeLessThan(x('payments'));
  });

  const row = `layout g row
group g "G"
node a "A" in=g
node b "B" in=g
node c "C" in=g
node d "D" in=g
node e "E" in=g
`;

  it.each([
    ['row', 'x', 'w', 200],
    ['column', 'y', 'h', 100],
  ] as const)('opens the previewed slot after a pin in a %s', (recipe, axis, size, at) => {
    const source = `layout root ${recipe} gap=24
node a "A"
node b "B"
node c "C"
pin b ${axis}=${at}
`;
    const before = checkSource(source);
    const a = projectScene(before).layout.nodes.a;
    a[axis] = at + 6;
    const drop = planLineDrop(readSource(source), before, 'root', new Map([['a', a]]), axis);
    if (!drop) throw Error('Expected an insertion slot');
    const { scene, text } = edit(source, 'Move objects', ['a'], d => {
      d.layout.nodes.a = a;
    });
    expect(text).toContain('order root b a c');
    const saved = scene.byId.get('a')!,
      b = scene.byId.get('b')!,
      c = scene.byId.get('c')!;
    expect(b[axis]).toBe(at);
    expect(saved[axis]).toBeGreaterThan(b[axis] + b[size]);
    expect(saved[axis]).toBe(drop.slot[axis]);
    expect(c[axis]).toBeGreaterThan(saved[axis] + saved[size]);
    const back = edit(text, 'Move objects', ['a'], d => {
      d.layout.nodes.a[axis] = 0;
    });
    expect(back.scene.byId.get('a')![axis]).toBe(before.byId.get('a')![axis]);
  });

  // X9: a box put back before a pin used to squeeze the line to 12 px with room free at its start.
  it.each([
    ['row', 'x', 400, 'stay a x=200 y=0\nstay d x=600 y=0', 385, [0, 200]],
    ['column', 'y', 184, 'stay a x=0 y=92\nstay d x=0 y=276', 169, [0, 92]],
  ] as const)(
    'keeps the configured gap before a pin in a %s while the room allows',
    (recipe, axis, pin, stays, to, [a, d]) => {
      const source = `layout root ${recipe} gap=36
node a "A"
node c "C"
node d "D"
pin c ${axis}=${pin}
order root a c d
${stays}
`;
      const { scene } = edit(source, 'Move objects', ['d'], doc => {
        doc.layout.nodes.d[axis] = to;
      });
      expect([scene.byId.get('a')![axis], scene.byId.get('d')![axis]]).toEqual([a, d]);
      expect(scene.byId.get('c')![axis]).toBe(pin);
    },
  );

  it('orders a group wider than its siblings dragged past one in a column', () => {
    const column = `layout g column
group g "G"
group w "Wide" in=g
node w1 "One" in=w
node w2 "Two" in=w
node w3 "Three" in=w
layout w row
node a "A" in=g
node b "B" in=g
`;
    // The wide group's middle lands just past a's middle: the column reads a w b.
    const { text } = edit(column, 'Move objects', ['w'], d => {
      const { a, w } = d.layout.nodes;
      edits.moveObject(d, 'w', 0, a.y + a.h / 2 - (w.y + w.h / 2) + 4);
    });
    expect(text).toMatch(/^order g a w b$/m);
    expect(hints(text)).toEqual([]);
  });

  it('orders two boxes dragged together past a sibling in one pass', () => {
    // The pair's middle lands just past c's middle: the row reads c a b d e.
    const { text, scene } = edit(row, 'Move objects', ['a', 'b'], d => {
      const { a, b, c } = d.layout.nodes,
        by = c.x + c.w / 2 - (a.x + b.x + b.w) / 2 + 4;
      d.layout.nodes.a.x += by;
      d.layout.nodes.b.x += by;
    });
    expect(text).toMatch(/^order g c a b d e$/m);
    expect(hints(text)).toEqual([]);
    const x = (id: string) => scene.byId.get(id)!.x;
    expect(['c', 'a', 'b', 'd', 'e'].map(x)).toEqual(
      [...['c', 'a', 'b', 'd', 'e'].map(x)].sort((p, q) => p - q),
    );
  });

  it("keeps a sibling's own position line when a box moves a few pixels in its place", () => {
    const { text } = edit(`${row}nudge e dx=0 dy=10\n`, 'Move objects', ['b'], d => {
      d.layout.nodes.b.x += 6;
    });
    expect(text).toMatch(/^nudge e dx=0 dy=10$/m);
    expect(text).not.toMatch(/^order /m);
  });

  // #1215: the `order` line may list some boxes; the others follow as declared.
  it('nudges a box in a partly ordered row without rewriting the order', () => {
    const partial = `${row}order g b\n`,
      by = (dx: number) => (d: Diagram) => void (d.layout.nodes.d.x += dx);
    const { text } = edit(partial, 'Move objects', ['d'], by(6));
    expect(text).toMatch(/^order g b$/m);
    expect(text).toMatch(/^(near|nudge) d /m);
    expect(edit(partial, 'Move objects', ['d'], by(200)).text).toMatch(/^order g b a c e d$/m);
  });

  it('moves a step to another swim lane with its `in=` alone', () => {
    const { text, scene } = edit(lanes, 'Move objects', ['link'], d => {
      const opens = d.layout.nodes.opens;
      const link = d.layout.nodes.link;
      link.y = opens.y;
      d.graph.nodes.find(n => n.id === 'link')!.parentId = edits.dropTarget(d, 'link', link)?.id;
    });
    expect(text).toMatch(/^node link "Link to incident" in=customer$/m);
    expect(hints(text)).toEqual([]);
    expect(text).not.toMatch(/^order /m);
    expect(scene.byId.get('link')!.parent).toBe('customer');
  });

  // #1212: a lane is placed by the root order alone, so a drop never writes or removes its position.
  it('saves nothing for a pinned lane dragged out of the line, alone or with a moved box', () => {
    const pinned = `${lanes}pin customer x=40 y=90\n`,
      aside = (d: Diagram) => void (d.layout.nodes.customer.x += 5000);
    expect(() => edit(pinned, 'Move objects', ['customer'], aside)).toThrow(UnsupportedEdit);
    const { text } = edit(pinned, 'Move objects', ['customer', 'link'], d => {
      aside(d);
      d.layout.nodes.link.y = d.layout.nodes.refund.y;
      d.graph.nodes.find(n => n.id === 'link')!.parentId = 'billing_team';
    });
    expect(hints(text)).toEqual(['pin customer x=40 y=90']);
    expect(text).not.toMatch(/^order /m);
  });

  it('refuses a step drop in its own lane or outside all lanes and reorders dragged lanes', () => {
    expect(() =>
      edit(lanes, 'Move objects', ['link'], d => void (d.layout.nodes.link.x += 60)),
    ).toThrow(UnsupportedEdit);
    expect(() =>
      edit(lanes + '\npin link x=416 y=28\n', 'Move objects', ['link'], d => {
        const link = d.layout.nodes.link;
        link.y = -link.h;
        d.graph.nodes.find(n => n.id === 'link')!.parentId = edits.dropTarget(d, 'link', link)?.id;
      }),
    ).toThrow(UnsupportedEdit);
    const { text } = edit(lanes, 'Move objects', ['billing_team'], d => {
      const move = d.layout.nodes.customer.y - 20 - d.layout.nodes.billing_team.y;
      for (const id of ['billing_team', 'refund']) d.layout.nodes[id].y += move;
    });
    expect(text).toMatch(/^order root billing_team customer bot agents$/m);
    expect(hints(text)).toEqual([]);
  });

  // X6: the drag preview said "refused" for a step in a group inside a lane, then the drop saved.
  it('refuses a drop above all lanes in the preview exactly when the save refuses it', () => {
    const grouped = lanes
      .replace('node outage "Known outage?" in=bot', 'node outage "Known outage?" in=work')
      .replace('node link "Link to incident" in=bot', 'node link "Link to incident" in=work')
      .replace('group billing_team', 'group work "Bot work" in=bot\ngroup billing_team');
    for (const source of [lanes, grouped])
      for (const pin of ['', '\npin link x=16 y=28\n']) {
        let refused = false;
        const drop = () =>
          edit(source + pin, 'Move objects', ['link'], d => {
            const link = d.layout.nodes.link;
            link.y = -link.h;
            const to = edits.dropTarget(d, 'link', link)?.id;
            refused = edits.refusesStepDrop(d, 'link', to);
            d.graph.nodes.find(n => n.id === 'link')!.parentId = to;
          });
        let saved = true;
        try {
          drop();
        } catch (e) {
          if (!(e instanceof UnsupportedEdit)) throw e;
          saved = false;
        }
        expect({ source: source === grouped, pin: !!pin, refused }).toEqual({
          source: source === grouped,
          pin: !!pin,
          refused: !saved,
        });
      }
  });
});

describe('stability after a refinement', () => {
  const drag = () =>
    edit(checkout, 'Move objects', ['payments'], d => {
      const orders = d.layout.nodes.orders;
      d.layout.nodes.payments.x = orders.x;
      d.layout.nodes.payments.y = orders.y + orders.h + 40;
    });

  it('anchors top-level objects and siblings around the edit', () => {
    const { text, result } = drag();
    expect(text).toMatch(/^near payments orders side=below gap=40$/m);
    for (const id of ['clients', 'platform', 'db', 'api', 'orders'])
      expect(text).toMatch(new RegExp(`^stay ${id} x=\\d+ y=\\d+$`, 'm'));
    expect(text).not.toMatch(/^stay (web|mobile)/m);
    expect(result.notes.at(-1)).toBe('anchored 6 nearby');
  });

  it('keeps distant regions steady and reports movement the growth forces', () => {
    const { text } = drag();
    const before = checkSource(text);
    const added =
      text +
      'node fraud "Fraud check" in=services\nedge score payments -> fraud "score"\nnode cache "Cache"\nedge lookup api -> cache\n';
    const after = checkSource(added);
    for (const id of ['clients', 'web', 'mobile'])
      expect([after.byId.get(id)!.x, after.byId.get(id)!.y]).toEqual([
        before.byId.get(id)!.x,
        before.byId.get(id)!.y,
      ]);
    // The refinement still holds inside the edited group.
    const orders = after.byId.get('orders')!,
      payments = after.byId.get('payments')!;
    expect(payments.y).toBe(orders.y + orders.h + 40);
    // The wider platform now lands on db: their stays went stale, so both are dropped and the
    // packing places them, and that is reported. The packing keeps platform where it was and
    // moves db out of its way.
    const stale = after.diagnostics.filter(d => d.code === 'stale-stay').flatMap(d => d.ids);
    expect(stale.sort()).toEqual(['db', 'platform']);
    expect(movedOutsideEdit(before, after, readSource(text), readSource(added)).sort()).toEqual([
      'db',
    ]);
  });

  it('reports objects that moved although the edit did not mention them', () => {
    const before = checkSource(checkout),
      added = checkout + 'node cdn "CDN"\nedge serve cdn -> web\n',
      after = checkSource(added);
    const moved = movedOutsideEdit(before, after, readSource(checkout), readSource(added));
    expect(moved).toContain('clients');
    expect(moved).not.toContain('web');
    expect(moved).not.toContain('cdn');
  });

  it('reflows a group without disturbing what is around it', () => {
    const { text } = drag();
    const doc = readSource(text);
    expect(reflowGroup(doc, checkSource(text), 'services')).toBe(2);
    const reflowed = printSource(doc);
    expect(reflowed).not.toMatch(/^near payments/m);
    expect(reflowed).not.toMatch(/^stay orders/m);
    expect(reflowed).toMatch(/^stay platform/m);
  });
});

describe('editing a sequence', () => {
  const source = [
    'diagram "S" version=1',
    'node a "A"',
    'node b "B"',
    'node c "C"',
    'edge m1 a -> b "1"',
    'edge m2 b -> c "2"',
    'edge m3 c -> a "3"',
    'edge m4 a -> c "4"',
    'phase p "P" m1 m2 m3 # the middle',
    'phase q "Q" m4',
    'state s "S" m2 m4',
    'layout root sequence',
  ].join('\n');
  const without = (ids: string[]) => (d: Diagram) => {
    d.graph.edges = d.graph.edges.filter(e => !ids.includes(e.id));
  };

  it('takes a deleted message out of its phase', () => {
    const { text } = edit(source, 'Delete', [], without(['m2']));
    expect(text).toContain('phase p "P" m1 m3');
    expect(text).toContain('state s "S" m4');
  });

  it('removes a phase with its last message and keeps its comment', () => {
    const { text } = edit(source, 'Delete', [], without(['m1', 'm2', 'm3']));
    expect(text).not.toContain('phase p');
    expect(text).toContain('# the middle');
    expect(text).toContain('phase q "Q" m4');
  });

  it("clears a deleted participant's messages from phases and states", () => {
    const { text } = edit(source, 'Delete', [], d => {
      d.graph.nodes = d.graph.nodes.filter(n => n.id !== 'b');
      without(['m1', 'm2'])(d);
    });
    expect(text).toContain('phase p "P" m3');
    expect(text).toContain('state s "S" m4');
  });

  it('saves a drag as a lane order and never as a position', () => {
    const { text, scene } = edit(source, 'Move', ['a'], d => {
      d.layout.nodes.a.x += 200;
    });
    expect(text).toContain('order root b a c');
    expect(text).not.toMatch(/^(near|nudge|stay|pin) /m);
    expect(scene.byId.get('b')!.x).toBeLessThan(scene.byId.get('a')!.x);
  });

  it('saves nothing for a drag that keeps the lane order', () => {
    expect(() =>
      edit(source, 'Move', ['a'], d => {
        d.layout.nodes.a.y += 40;
      }),
    ).toThrow(UnsupportedEdit);
  });

  it('saves a resize and a new participant without position hints', () => {
    const { text } = edit(source, 'Resize', ['b'], d => {
      d.layout.nodes.b.w += 40;
    });
    expect(text).toMatch(/^size b /m);
    expect(text).not.toMatch(/^(near|nudge|stay|pin) /m);
    const added = edit(source, 'Add', [], d => {
      edits.addNode(d, { title: 'New' }, { x: 900, y: 0 });
    });
    expect(added.text).toContain('node new "New"');
    expect(added.text).not.toMatch(/^(near|nudge|stay|pin) /m);
  });
});

// Inspector fields that write one attribute. Each row: a file line, the edit that sets the
// attribute, the text docs/DSL.md gives for it, and the edit that clears it again.
describe('saving Inspector attributes', () => {
  const rows: Array<{
    name: string;
    source: string;
    id: string;
    line: RegExp;
    set: (d: Diagram, id: string) => void;
    clear: (d: Diagram, id: string) => void;
    read: (scene: ReturnType<typeof checkSource>, id: string) => unknown;
    value: unknown;
  }> = [
    {
      name: 'node href',
      source: 'node a "A"\n',
      id: 'a',
      line: /^node a "A" href="https:\/\/x\.dev"$/m,
      set: (d, id) => edits.setObjectField(d, id, { href: 'https://x.dev' }),
      clear: (d, id) => edits.setObjectField(d, id, { href: undefined }),
      read: (sc, id) => sc.byId.get(id)!.href,
      value: 'https://x.dev',
    },
    {
      name: 'node count',
      source: 'node a "A"\n',
      id: 'a',
      line: /^node a "A" count=3$/m,
      set: (d, id) => edits.setObjectField(d, id, { count: 3 }),
      clear: (d, id) => edits.setObjectField(d, id, { count: undefined }),
      read: (sc, id) => sc.byId.get(id)!.count,
      value: 3,
    },
    {
      name: 'group frame',
      source: 'group g "G"\nnode a "A" in=g\n',
      id: 'g',
      line: /^group g "G" frame=soft$/m,
      set: (d, id) => edits.setObjectField(d, id, { frame: 'soft' }),
      clear: (d, id) => edits.setObjectField(d, id, { frame: undefined }),
      read: (sc, id) => sc.byId.get(id)!.frame,
      value: 'soft',
    },
    {
      name: 'group fold',
      source: 'group g "G"\nnode a "A" in=g\n',
      id: 'g',
      line: /^group g "G" fold=never$/m,
      set: (d, id) => edits.setObjectField(d, id, { fold: 'never' }),
      clear: (d, id) => edits.setObjectField(d, id, { fold: undefined }),
      read: (sc, id) => sc.byId.get(id)!.fold,
      value: 'never',
    },
    {
      name: 'edge constraint',
      source: 'node a "A"\nnode b "B"\nedge e a -> b\n',
      id: 'e',
      line: /^edge e a -> b constraint=false$/m,
      set: (d, id) => edits.setEdge(d, id, { constraint: false }),
      clear: (d, id) => edits.setEdge(d, id, { constraint: undefined }),
      read: (sc, id) => sc.edges.find(e => e.id === id)!.constraint,
      value: false,
    },
    {
      name: 'edge color',
      source: 'node a "A"\nnode b "B"\nedge e a -> b\n',
      id: 'e',
      line: /^edge e a -> b color=rose shade=700$/m,
      set: (d, id) =>
        Object.assign(
          d.graph.edges.find(e => e.id === id)!,
          { color: 'rose', shade: 700 },
        ),
      clear: (d, id) => {
        const e = d.graph.edges.find(x => x.id === id)!;
        delete e.color;
        delete e.shade;
      },
      read: (sc, id) => [
        sc.edges.find(e => e.id === id)!.color,
        sc.edges.find(e => e.id === id)!.shade,
      ],
      value: ['rose', 700],
    },
    {
      name: 'changed mark with was',
      source: 'node a "A"\n',
      id: 'a',
      line: /^~node a "A" was="Old"$/m,
      set: (d, id) => {
        edits.setStatus(d, id, 'changed');
        edits.setObjectField(d, id, { was: 'Old' });
      },
      clear: (d, id) => edits.setStatus(d, id, 'same'),
      read: (sc, id) => [sc.byId.get(id)!.status, sc.byId.get(id)!.was],
      value: ['changed', 'Old'],
    },
    {
      name: 'removed edge mark',
      source: 'node a "A"\nnode b "B"\nedge e a -> b\n',
      id: 'e',
      line: /^-edge e a -> b$/m,
      set: (d, id) => edits.setStatus(d, id, 'removed'),
      clear: (d, id) => edits.setStatus(d, id, 'same'),
      read: (sc, id) => sc.edges.find(e => e.id === id)!.status,
      value: 'removed',
    },
  ];
  for (const r of rows)
    it(`${r.name} is written, read back and cleared`, () => {
      const set = edit(r.source, 'Set', [r.id], d => r.set(d, r.id));
      expect(set.text).toMatch(r.line);
      expect(r.read(set.scene, r.id)).toEqual(r.value);
      const cleared = edit(set.text, 'Clear', [r.id], d => r.clear(d, r.id));
      expect(cleared.text).toBe(r.source);
    });
});
