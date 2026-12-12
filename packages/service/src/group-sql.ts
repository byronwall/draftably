/**
 * `group_reports` for the report ids in `?1` (a JSON array) and the cause in `?2`, run in this
 * order. Only a report that gains the cause becomes grouped, so it is marked before the link is
 * made: giving a report a cause it already has changes nothing, also once that cause is fixed
 * (#901). No imports, so a test can run these against the migrations.
 */
export const GROUP_SQL = [
  `UPDATE reports SET state = 'grouped' WHERE id IN (SELECT value FROM json_each(?1))
     AND id NOT IN (SELECT report FROM report_causes WHERE cause = ?2)`,
  `INSERT OR IGNORE INTO report_causes (report, cause) SELECT value, ?2 FROM json_each(?1)`,
] as const;
