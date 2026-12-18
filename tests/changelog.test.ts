import { expect, it, vi } from 'vitest';
import { attachments, insertEntry } from '../scripts/changelog';

it('groups late nominations by UTC day and keeps the newest day first', () => {
  let md = '# Changelog\n\nIntro.\n';
  md = insertEntry(md, '2026-12-14T10:00:00Z', '### Monday');
  md = insertEntry(md, '2026-12-11T23:15:00-05:00', '### Saturday');
  md = insertEntry(md, '2026-12-13T00:00:00Z', '### Sunday');
  md = insertEntry(md, '2026-12-14T15:00:00Z', '### Later');
  expect(md.match(/^## .+$/gm)).toEqual([
    '## December 14, 2026',
    '## December 13, 2026',
    '## December 12, 2026',
  ]);
  expect(md.indexOf('### Later')).toBeLessThan(md.indexOf('### Monday'));
});

it('only uses a labeled pair of different GitHub PNGs', async () => {
  const prefix = 'https://github.com/user-attachments/assets/';
  const before = '![Before: Two columns](' + prefix + '29335c1a-d1f4-477d-80ba-73e2fb584deb)';
  const after = '![After: One diagram](' + prefix + '2c10a08f-a24e-4d40-a5ee-eaeff22c186c)';
  const fetchImage = vi.fn(() =>
    Promise.resolve(
      new Response(Buffer.from('89504e470d0a1a0a00', 'hex'), {
        headers: { 'content-type': 'image/png' },
      }),
    ),
  );
  vi.stubGlobal('fetch', fetchImage);
  try {
    expect(await attachments(before + ' ![After](https://example.com/other.png)')).toBeUndefined();
    expect(fetchImage).not.toHaveBeenCalled();
    expect(await attachments(before + ' | ' + after)).toBeUndefined();
    fetchImage.mockResolvedValueOnce(
      new Response(Buffer.from('89504e470d0a1a0a01', 'hex'), {
        headers: { 'content-type': 'image/png' },
      }),
    );
    expect(await attachments(before + ' | ' + after)).toMatchObject({
      before: 'Two columns',
      after: 'One diagram',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
