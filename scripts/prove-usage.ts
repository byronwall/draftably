import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Replay a window spanning the last identified MCP event and the first anonymous one.
// The ledger records two PNG debits plus one SVG. The cache hit has no debit.
const ledger = [
  { route: 'rest', cost: 2 },
  { route: 'mcp', cost: 2 },
  { route: 'mcp', cost: 1 },
];
const events = [
  { route: 'rest', account: 'demo', credits_spent: 2 },
  { route: 'rest', account: 'demo', credits_spent: 0 },
  { route: 'mcp', account: 'demo', credits_spent: 2 },
  { route: 'mcp', account: undefined, credits_spent: undefined },
];
const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), 'draftably-usage-'));
const output = console.log;
const original = globalThis.fetch;
try {
  process.chdir(dir);
  process.env.CF_O11Y_TOKEN = 'local-test';
  let checked = false;
  globalThis.fetch = async (_url, options) => {
    const ok = (result: unknown) => Response.json({ success: true, result });
    if (options?.method === 'GET') return ok([]);
    const { parameters: p } = JSON.parse(String(options?.body));
    if (!p?.calculations?.some((c: { key: string }) => c.key === 'credits_spent')) return ok({});
    const rows = events.filter(row =>
      p.filters.every((f: { key: string; operation: string; value: string }) => {
        if (f.key === 'account') return row.account !== undefined;
        if (f.key === 'route')
          return f.operation === 'neq' ? row.route !== f.value : row.route === f.value;
        return true;
      }),
    );
    assert.equal(
      rows.reduce((n, r) => n + (r.credits_spent ?? 0), 0),
      ledger.filter(r => r.route !== 'mcp').reduce((n, r) => n + r.cost, 0),
    );
    checked = true;
    return ok({});
  };
  console.log = (report: string) => assert.match(report, /Top accounts outside MCP/);
  await import('./o11y.ts');
  assert(checked);
} finally {
  console.log = output;
  globalThis.fetch = original;
  process.chdir(root);
  rmSync(dir, { recursive: true, force: true });
}
console.log('Usage report matched non-MCP ledger entries across a mixed window.');
