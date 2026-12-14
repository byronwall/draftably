import { describe, expect, it } from 'vitest';
import { renderSvg, validate } from '../src/runtime';
import { renderWithScene } from '../src/runtime/render';
import { projectScene } from '../src/dsl/project';
import { compile } from '../src/dsl/compile';
import { clone } from '../src/model/geometry';

describe('native runtime', () => {
  it('returns detached image SVG summaries without links or source metadata', async () => {
    const result = await renderSvg(
      'diagram "Checkout" version=1\nnode a "A" href=https://example.com\n',
      { sourceId: 'checkout.draft' },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.svg).toContain('<svg');
    expect(result.value.svg).not.toContain('<a class="link"');
    expect(result.value.svg).not.toContain('draftably-source');
    expect(result.value.items).toEqual([{ id: 'a', kind: 'node', label: 'A', line: 2 }]);
    expect(result.value.title).toBe('Checkout');
    expect(result.value.width).toBeGreaterThan(0);
  });

  it('validates through async compilation and reports native source locations', async () => {
    const result = await validate('node a "A"\nnode a "Duplicate"\n', { sourceId: 'bad.draft' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]).toMatchObject({
      code: 'DRAFT_PARSE',
      location: { sourceId: 'bad.draft', line: 2 },
    });
  });

  it('rejects invalid XML characters after quoted escape decoding', async () => {
    const result = await renderSvg('node a "bad\\u0001label"\n');
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'DRAFT_TEXT_INVALID' }] });
    expect(await renderSvg('node a "bad\u0001label"\n')).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'DRAFT_TEXT_INVALID' }],
    });
  });

  it('allows tighter limits, rejects loosening and unknown limits, and honors cancellation', async () => {
    expect(await renderSvg('node a "A"\n', { limits: { maxObjects: 1 } })).toMatchObject({
      ok: true,
    });
    expect(
      await renderSvg('node a "A"\nnode b "B"\n', { limits: { maxObjects: 1 } }),
    ).toMatchObject({ ok: false, reason: 'limit' });
    expect(
      await renderSvg('group a "A"\ngroup b "B" in=a\nnode c "C" in=b\n', {
        limits: { maxDepth: 2 },
      }),
    ).toMatchObject({ ok: false, reason: 'limit' });
    expect(await renderSvg('node a "A"\n', { limits: { maxOutputBytes: 8 } })).toMatchObject({
      ok: false,
      reason: 'limit',
    });
    await expect(renderSvg('node a "A"\n', { limits: { maxObjects: 501 } })).rejects.toThrow(
      RangeError,
    );
    await expect(
      validate('node a "A"\n', { limits: { maxOutputBytes: 2 } } as never),
    ).rejects.toThrow(RangeError);
    const controller = new AbortController();
    controller.abort();
    expect(await validate('node a "A"\n', { signal: controller.signal })).toMatchObject({
      ok: false,
      reason: 'aborted',
    });
  });

  it('keeps inherited-looking source IDs as own projection and clone keys', async () => {
    const scene = await compile('node __proto__ "Prototype"\nnode constructor "Constructor"\n');
    const doc = projectScene(scene),
      copied = clone(doc);
    expect(Object.hasOwn(doc.styles, '__proto__')).toBe(true);
    expect(Object.hasOwn(copied.styles, '__proto__')).toBe(true);
    const result = await renderWithScene(
      'node __proto__ "Prototype"\nnode constructor "Constructor"\n',
    );
    expect(result.result.ok).toBe(true);
    if (result.result.ok)
      expect(result.result.value.items.map(item => item.id)).toEqual(['__proto__', 'constructor']);
  });

  it('rejects an escaped unpaired surrogate in a decoded label', async () => {
    expect(await renderSvg('node a "bad\\uD800label"\n')).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'DRAFT_TEXT_INVALID' }],
    });
  });

  it('holds a page to the nonce, text and routing rules a diagram has', async () => {
    const slide = 'slide one "One"\n',
      linked =
        slide +
        'node a "A"\nnode b "B"\nnode c "C"\nedge e1 a -> b\nedge e2 b -> c\nedge e3 a -> c\n';
    const nonced = await renderSvg(slide + 'node a "A"\n', { styleNonce: 'n1' });
    expect(nonced.ok && nonced.value.svg.match(/<style(?! nonce="n1")/g)).toBeNull();
    for (const source of [slide + 'node a "\\u0001"\n', 'slide one "\\u0001"\n']) {
      const invalid = { ok: false, diagnostics: [{ code: 'DRAFT_TEXT_INVALID' }] };
      expect(await renderSvg(source)).toMatchObject(invalid);
      expect(await validate(source)).toMatchObject(invalid);
    }
    const capped = await renderSvg(linked, { limits: { maxRouteWork: 1 } });
    expect(capped.diagnostics.map(d => d.code)).toContain('DRAFT_ROUTE_UNFINISHED');
    expect((await renderSvg(linked)).diagnostics.map(d => d.code)).not.toContain(
      'DRAFT_ROUTE_UNFINISHED',
    );
    // An arrow from a line of prose to a box routes in full, so a host's limit has nothing to say.
    const arrow = slide + 'text t <<MD\n- A line {#l}\nMD\nnode a "A"\nedge k t.l -> a\n';
    const bounded = await renderSvg(arrow, { limits: { maxRouteWork: 16_000_000 } });
    expect(bounded.diagnostics.map(d => d.code)).not.toContain('DRAFT_ROUTE_UNFINISHED');
    const free = await renderSvg(arrow);
    expect(bounded.ok && bounded.value.svg).toBe(free.ok && free.value.svg);
    // A file `src=` names is not read: the page still draws, and says so.
    const missing = await renderSvg(slide + 'image i "Chart" src="chart.png"\n');
    expect(missing.ok && missing.diagnostics.map(d => d.severity)).toContain('warning');
    // A box's link on a slide follows the policy too, and the drawing's references stay whole.
    const boxed = slide + 'node a "A" href=https://example.com/a\n';
    const stripped = await renderSvg(boxed);
    expect(stripped.ok && stripped.value.svg).not.toContain('<a ');
    const kept = await renderSvg(boxed + 'node b "B"\nedge e a -> b\n', {
      links: { mode: 'safe' },
      target: 'inline',
      idPrefix: 'p',
    });
    const svg = kept.ok ? kept.value.svg : '';
    expect(svg).toContain('href="https://example.com/a" target="_self"');
    const ids = new Set([...svg.matchAll(/ id="([^"]*)"/g)].map(m => m[1])),
      refs = [...svg.matchAll(/url\(#([^)]*)\)/g)].map(m => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter(id => !ids.has(id))).toEqual([]);
  });

  it('draws the pages of a file of slides, and validates it', async () => {
    const deck =
      'slide one "One"\ntext <<MD\nSee [the docs](https://example.com).\nMD\nslide two "Two"\nnode a "A"\n';
    expect(await validate(deck)).toMatchObject({ ok: true });
    const first = await renderSvg(deck);
    expect(first).toMatchObject({
      ok: true,
      value: { title: 'One', page: 'one', pages: ['one', 'two'], width: 1920, height: 1080 },
    });
    // Links follow the host's policy, as a diagram's do.
    expect(first.ok && first.value.svg).not.toContain('<a ');
    const linked = await renderSvg(deck, { links: { mode: 'safe' } });
    expect(linked.ok && linked.value.svg).toContain('<a href="https://example.com/"');
    const second = await renderSvg(deck, { page: 'two', target: 'inline', idPrefix: 'p' });
    const svg = second.ok ? second.value.svg : '';
    expect(second).toMatchObject({ ok: true, value: { page: 'two' } });
    // Every ID carries the prefix, so two drawings on one page never share one.
    expect([...svg.matchAll(/ id="([^"]*)"/g)].filter(m => !m[1].startsWith('p-'))).toEqual([]);
    expect(await renderSvg(deck, { page: 'three' })).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'DRAFT_PAGE_UNKNOWN' }],
    });
    expect(await renderSvg('node a "A"\n', { page: 'one' })).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'DRAFT_PAGE_UNKNOWN' }],
    });
  });
});
