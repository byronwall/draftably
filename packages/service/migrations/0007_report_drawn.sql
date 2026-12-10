-- What the sender's side drew (src/model/report.ts `Drawn`), as JSON, under the report's ids.
-- Null for a report sent without one: a deck, or a sender older than this column.
ALTER TABLE reports ADD COLUMN drawn TEXT;
