-- A report may belong to several causes: one problem per cause, and a report often names two.
-- `reports.cause` stays as it was, for the Worker that is still running during a deploy, and is no
-- longer read. Every existing cause moves over.
--
-- The migration runs before the new Worker starts, so for a few seconds the old Worker still writes
-- `reports.cause` (group_reports sets it, a report set to `new` clears it). The two triggers copy
-- those writes into `report_causes`, which is all the new Worker reads. The new Worker never writes
-- `reports.cause`, so they fire only in that window. Drop them with the column.
CREATE TABLE report_causes (
  report TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  cause TEXT NOT NULL REFERENCES causes (id),
  PRIMARY KEY (report, cause)
);

CREATE INDEX report_causes_cause ON report_causes (cause);

INSERT INTO report_causes (report, cause) SELECT id, cause FROM reports WHERE cause IS NOT NULL;

CREATE TRIGGER reports_cause_moved AFTER UPDATE OF cause ON reports
WHEN NEW.cause IS NOT NULL AND NEW.cause IS NOT OLD.cause
BEGIN
  DELETE FROM report_causes WHERE report = NEW.id AND cause = OLD.cause;
  INSERT OR IGNORE INTO report_causes (report, cause) VALUES (NEW.id, NEW.cause);
END;

CREATE TRIGGER reports_cause_cleared AFTER UPDATE OF cause ON reports
WHEN NEW.cause IS NULL AND OLD.cause IS NOT NULL
BEGIN
  DELETE FROM report_causes WHERE report = NEW.id;
END;
