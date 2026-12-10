---
'draftably': minor
'@draftably/runtime': patch
'@draftably/editor': patch
---

Report polish. The page and `report --send` show the report ID (`Sent: <id>`). Hiding words now keeps each number as long as it was, and the copy says the numbers in your text are replaced. `report --dry` prints the copy alone on stdout (layout line on stderr), with `--json` (copy, layout, id map) and `--write <file>`. `report` exits 2 on an unknown option and names the closest one. The report page has − / + zoom buttons and keeps its zoom after a mark. In the editor, Report a problem works again after a save.
