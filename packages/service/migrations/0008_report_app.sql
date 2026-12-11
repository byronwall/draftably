-- The app that made the report and its release (src/model/report.ts `app`), such as `cli 0.25.0`.
-- `version` is the runtime's for a report sent from the page. Null from a sender older than this
-- column.
ALTER TABLE reports ADD COLUMN app TEXT;
