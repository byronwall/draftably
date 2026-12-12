-- The UTC day a share's notes and PNG scale were found, for a source that draws differently each
-- day (a Mermaid gantt chart). NULL for any other source, and for a row stored before this column:
-- the next /link call finds them once more and writes the day.
ALTER TABLE shares ADD COLUMN notes_day TEXT;
