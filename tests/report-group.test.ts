import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { GROUP_SQL } from '../packages/service/src/group-sql';

const MIGRATIONS = 'packages/service/migrations';

describe('group_reports', () => {
  it('marks only a report that gains the cause as grouped (#901)', () => {
    const db = new DatabaseSync(':memory:');
    for (const file of fs.readdirSync(MIGRATIONS).sort())
      db.exec(fs.readFileSync(`${MIGRATIONS}/${file}`, 'utf8'));
    for (const id of ['held', 'fresh'])
      db.exec(
        `INSERT INTO reports (id, created, source, marks, note, version, layout, ip_hash, state)
         VALUES ('${id}', '2026-01-01', '', '[]', '', '', 'same', '', 'fixed')`,
      );
    db.exec(`INSERT INTO causes (id, title, state) VALUES ('c', 'Arrow detours', 'fixed')`);
    db.exec(`INSERT INTO report_causes (report, cause) VALUES ('held', 'c')`);
    const [, added] = GROUP_SQL.map(sql => db.prepare(sql).run('["held","fresh"]', 'c'));
    expect(added.changes).toBe(1);
    expect(db.prepare(`SELECT id, state FROM reports ORDER BY id`).all()).toEqual([
      { id: 'fresh', state: 'grouped' },
      { id: 'held', state: 'fixed' },
    ]);
  });
});
