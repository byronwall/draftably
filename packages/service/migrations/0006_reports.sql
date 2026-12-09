-- Diagram reports (reports.ts): a badly drawn diagram, sent anonymously with its words replaced,
-- and the causes that triage groups them into. `ip_hash` is the sender's hashed address, which the
-- daily cap counts by.
CREATE TABLE causes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  issue_url TEXT,
  state TEXT NOT NULL DEFAULT 'grouped' CHECK (state IN ('grouped', 'fixed', 'wontfix'))
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  created TEXT NOT NULL,
  source TEXT NOT NULL,
  marks TEXT NOT NULL,
  note TEXT NOT NULL,
  version TEXT NOT NULL,
  layout TEXT NOT NULL CHECK (layout IN ('same', 'changed', 'original')),
  ip_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'grouped', 'fixed', 'wontfix')),
  cause TEXT REFERENCES causes (id)
);

CREATE INDEX reports_ip_created ON reports (ip_hash, created);
