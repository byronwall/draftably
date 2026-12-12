// Read the rendered scene groups. Each panel has its own translated copy of the IDs. A group
// between a panel and its items may move them again (a timeline draws at its own origin), so
// each item carries that offset.
function parsePanels(svg) {
  const panels = [],
    stack = [];
  const tags = /<g\b[^>]*>|<\/g>/g;
  for (const match of svg.matchAll(tags)) {
    const tag = match[0];
    if (tag === '</g>') {
      const group = stack.pop();
      if (group?.panel && group.id)
        group.panel.items.push({
          id: group.id,
          body: svg.slice(group.start, match.index),
          timeline: group.timeline,
          dx: group.dx,
          dy: group.dy,
        });
      continue;
    }
    const parent = stack.at(-1);
    const translate = tag.match(/\btransform="translate\(([-\d.]+),([-\d.]+)\)"/);
    let panel = parent?.panel;
    // Scene groups are the outer translated groups, not translated icons within an item.
    if (!parent && translate) {
      panel = { x: +translate[1], y: +translate[2], items: [] };
      panels.push(panel);
    }
    const id = parent?.panel && !parent.id ? tag.match(/\bdata-id="([^"]+)"/)?.[1] : undefined;
    const moved = parent?.panel && !id ? translate : undefined;
    stack.push({
      panel,
      id,
      start: match.index + tag.length,
      timeline: tag.includes('data-kind="edge"'),
      dx: (parent?.dx ?? 0) + (moved ? +moved[1] : 0),
      dy: (parent?.dy ?? 0) + (moved ? +moved[2] : 0),
    });
  }
  return panels.filter(p => p.items.length);
}

export function parseLabels(svg, { segs, center, textWidth, decodeText, routeIds }) {
  const panels = parsePanels(svg);
  for (const panel of panels) {
    panel.ids = new Set(panel.items.map(item => item.id));
    panel.frames = new Map();
    for (const { id, body, dx, dy } of panel.items) {
      const rect = body.match(
        /<rect class="shape" x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/,
      );
      if (rect)
        panel.frames.set(id, {
          x: +rect[1] + panel.x + dx,
          y: +rect[2] + panel.y + dy,
          w: +rect[3],
          h: +rect[4],
        });
    }
    panel.routes = [];
    panel.labels = [];
    // A timeline draws one connection as several groups (shaft, head, backing, text), so its
    // groups are read together, by id.
    const items = new Map();
    for (const item of panel.items) {
      const key = item.timeline ? `timeline ${item.id}` : items.size;
      const first = items.get(key);
      if (first) first.body += item.body;
      else items.set(key, { ...item });
    }
    for (const { id, body, timeline, dx, dy } of items.values()) {
      if (routeIds && !routeIds.has(id)) continue;
      const line = timeline
        ? body.match(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/)
        : null;
      const path = line
        ? `M${line[1]},${line[2]}L${line[3]},${line[4]}`
        : body.match(/<path d="(M[^"]+)"[^>]*stroke-linecap/)?.[1];
      if (!path) continue;
      const points = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(p => ({
        x: +p[1] + panel.x + dx,
        y: +p[2] + panel.y + dy,
      }));
      panel.routes.push({ id, points, segs: segs(points) });
      // Surface paint can produce multiple rects; the last one precedes the label text. A
      // timeline's label backing has rx="3".
      const label = body.match(
        /<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="[34]" [^>]*\/>\s*<text([^>]*)>([\s\S]*?)<\/text>/,
      );
      if (!label) continue;
      const lines = [...label[6].matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/g)].map(m => m[1]);
      if (!lines.length) lines.push(label[6]);
      const size = +(label[5].match(/font-size="([\d.]+)"/)?.[1] ?? 10.5);
      const lineHeight = +([...label[6].matchAll(/<tspan[^>]*dy="([\d.]+)"/g)][1]?.[1] ?? size);
      const l = {
        x: +label[1] + panel.x + dx,
        y: +label[2] + panel.y + dy,
        w: +label[3],
        h: +label[4],
        text: lines.map(decodeText).join('\n'),
        edge: id,
        path: points,
        panel,
        // The timeline sets a connection's label 3px to the side of its shaft.
        beside: timeline ? 3 : 0,
      };
      const c = center(l);
      l.ink = lines.map((line, i) => {
        const w = Math.min(l.w - 16, textWidth(line, label[5]));
        return {
          x: c.x - w / 2,
          y: c.y + (i - (lines.length - 1) / 2) * lineHeight - size / 2,
          w,
          h: size,
        };
      });
      panel.labels.push(l);
    }
  }
  return panels.flatMap(p => p.labels);
}
