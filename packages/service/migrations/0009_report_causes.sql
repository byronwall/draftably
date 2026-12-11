-- A report may belong to several causes: one problem per cause, and a report often names two.
-- `reports.cause` stays as it was, for the Worker that is still running during a deploy, and is no
-- longer read. Every existing cause moves over.
CREATE TABLE report_causes (
  report TEXT NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  cause TEXT NOT NULL REFERENCES causes (id),
  PRIMARY KEY (report, cause)
);

CREATE INDEX report_causes_cause ON report_causes (cause);

INSERT INTO report_causes (report, cause) SELECT id, cause FROM reports WHERE cause IS NOT NULL;
