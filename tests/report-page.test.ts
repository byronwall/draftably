// @vitest-environment jsdom
// Only the newest file on /report counts, also when an older one fails after it.
import { MemoryRouter, Route } from '@solidjs/router';
import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { expect, it, vi } from 'vitest';

const settle: Record<string, { ok(source: string | null): void; fail(error: Error): void }> = {};
let drop!: (file: File) => void;
vi.mock('../site/reopen', async original => ({
  ...(await original<object>()),
  readDiagramFile: (file: File) =>
    new Promise((ok, fail) => {
      settle[file.name] = { ok, fail };
    }),
  setIntake: (intake: { file: typeof drop } | null) => {
    if (intake) drop = intake.file;
  },
}));
vi.mock('../src/lib/report-link', async original => ({
  ...(await original<object>()),
  reportsEnabled: async () => true,
}));
globalThis.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;
const { ReportPage } = await import('../site/report/ReportPage');

it('keeps the reason for the newest file when an older file fails late', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(
    () =>
      createComponent(MemoryRouter, {
        get children() {
          return createComponent(Route, { path: '*', component: ReportPage });
        },
      }),
    host,
  );
  await vi.waitFor(() => expect(drop).toBeTypeOf('function'));
  drop(new File([], 'old.dot'));
  drop(new File([], 'new.svg'));
  settle['new.svg'].ok(null);
  await vi.waitFor(() => expect(host.textContent).toContain('new.svg has no draftably source'));
  settle['old.dot'].fail(Error('old.dot failed'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(host.textContent).not.toContain('old.dot failed');
  expect(host.textContent).toContain('new.svg has no draftably source');
  dispose();
});
