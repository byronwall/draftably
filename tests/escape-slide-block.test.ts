// Escape is the author's own deselection: it drops a picked slide block even while a save that
// keeps the block redraws (#1069).
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal('document', {
    title: '',
    activeElement: null,
    createElement: () => ({
      getContext: () => ({ measureText: (text: string) => ({ width: text.length * 7 }) }),
    }),
  });
});
afterAll(() => vi.unstubAllGlobals());

it('#1069: Escape during a heading save drops the picked slide block', async () => {
  const s = (await import('../src/state/session')).createDiagramSession();
  (await import('../src/state/active-session')).setActiveSession(s);
  const { handleCanvasKey } = await import('../src/state/canvas-keyboard');
  s.setSlideBlock('why:heading');
  let finish!: () => void;
  const saving = s.holdSlideBlock(() => new Promise<void>(resolve => (finish = resolve)));
  // The save's own redraw keeps the block: its fields stay open.
  s.setSelection([]);
  expect(s.slideBlock()).toBe('why:heading');
  const key = {
    key: 'Escape',
    target: { id: '', closest: () => null },
    composedPath: () => [],
    preventDefault() {},
  } as unknown as KeyboardEvent;
  handleCanvasKey(key);
  expect(s.slideBlock()).toBeNull();
  finish();
  await saving;
});
