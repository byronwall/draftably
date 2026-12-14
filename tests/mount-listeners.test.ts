// @vitest-environment jsdom
// A host that mounts and removes a viewer and an editor, on a route change for example, gets every
// `window` and `document` listener back (#984). The nightly frameworks proof counts them in
// Chromium; this is the same count in the local checks.
import { expect, it, vi } from 'vitest';

globalThis.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
const { mountEditor } = await import('../src/editor/mount');
const { mountViewer } = await import('../src/runtime/viewer');

const source = 'node a "A"\nnode b "B"\nedge e a -> b\n';

/** Records what `window` and `document` hold, and names each held listener. */
function watchListeners() {
  const held = new Map<string, Set<unknown>>();
  for (const [name, target] of [
    ['window', window],
    ['document', document],
  ] as const) {
    const add = target.addEventListener.bind(target),
      remove = target.removeEventListener.bind(target);
    const key = (type: string, options?: boolean | EventListenerOptions) =>
      `${name} ${type}${(typeof options === 'boolean' ? options : options?.capture) ? ' capture' : ''}`;
    vi.spyOn(target, 'addEventListener').mockImplementation(((
      type: string,
      listener: EventListener,
      options?: boolean | AddEventListenerOptions,
    ) => {
      const k = key(type, options);
      held.set(k, (held.get(k) ?? new Set()).add(listener));
      add(type, listener, options);
    }) as never);
    vi.spyOn(target, 'removeEventListener').mockImplementation(((
      type: string,
      listener: EventListener,
      options?: boolean | EventListenerOptions,
    ) => {
      held.get(key(type, options))?.delete(listener);
      remove(type, listener, options);
    }) as never);
  }
  return () => [...held].flatMap(([name, set]) => Array<string>(set.size).fill(name)).sort();
}

it('leaves no window or document listener after a viewer and an editor are removed', async () => {
  const listeners = watchListeners();
  const cycle = async () => {
    const hosts = [document.createElement('div'), document.createElement('div')];
    document.body.append(...hosts);
    const viewer = mountViewer(hosts[0]);
    const editor = mountEditor(hosts[1], { source });
    await viewer.update(source);
    expect((await editor.ready).status).toBe('committed');
    viewer.destroy();
    editor.destroy();
    for (const host of hosts) host.remove();
  };
  // The first cycle may set up what a page needs once.
  await cycle();
  const before = listeners();
  await cycle();
  await cycle();
  expect(listeners()).toEqual(before);
});
