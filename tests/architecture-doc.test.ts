import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const root = path.join(__dirname, '..');

it('has a model table row for every file in src/model', () => {
  const doc = fs.readFileSync(path.join(root, 'docs/ARCHITECTURE.md'), 'utf8');
  const section = doc.split(/^## /m).find(s => s.startsWith('model/')) ?? '';
  const rows = new Set([...section.matchAll(/^\| `([^`]+)`/gm)].map(m => m[1]));
  const files = fs.readdirSync(path.join(root, 'src/model')).filter(f => f.endsWith('.ts'));
  expect(
    files.filter(f => !rows.has(f)),
    'Add a row for each to the model/ table in docs/ARCHITECTURE.md',
  ).toEqual([]);
});
