-- The deck page a report is about (src/model/report.ts `slide`), as `inspect file#slide` names it:
-- `why`, `why~2` or `why@2`. Null for a diagram, and for a deck reported before this column, which
-- draws its first page.
ALTER TABLE reports ADD COLUMN slide TEXT;
