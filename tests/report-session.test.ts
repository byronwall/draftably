import { afterAll, beforeAll, expect, it, vi } from 'vitest';

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal(
    'DOMRect',
    class {
      x = 0;
      y = 0;
      width = 1;
      height = 1;
      left = 0;
      top = 0;
      right = 1;
      bottom = 1;
    },
  );
  vi.stubGlobal('document', {
    title: '',
    createElement: () => ({
      getContext: () => ({ measureText: (text: string) => ({ width: text.length * 7 }) }),
    }),
  });
});

afterAll(() => vi.unstubAllGlobals());

const SOURCE = 'diagram "Scratch" version=1\nnode a "First"\n';
const EDIT = SOURCE + 'node b "Second"\n';

it('reports a scratch diagram before and after edits, without a disk save', async () => {
  const { createDiagramSession } = await import('../src/state/session');
  const s = createDiagramSession();
  try {
    expect(s.reportBlocked()).toContain('Open a .draft diagram');
    await s.openExampleSession('report-test', 'Scratch', SOURCE);
    expect(s.reportBlocked()).toBeNull();
    const edit = s.typeSource(EDIT, 1);
    expect(s.reportBlocked()).toContain('Wait');
    await edit;
    expect(s.asOpened()).toBe(false);
    expect(s.currentSource()).toBe(EDIT);
    expect(s.reportBlocked()).toBeNull();

    await s.typeSource(EDIT + 'node "unclosed\n', 2);
    expect(s.reportBlocked()).toContain('Fix the source error');
    await s.typeSource(EDIT, 2);
    expect(s.reportBlocked()).toBeNull();
    s.closeFileSession();
    expect(s.reportBlocked()).toContain('Open a .draft diagram');
  } finally {
    s.dispose();
  }
});
