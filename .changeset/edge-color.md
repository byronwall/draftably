---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': patch
---

Edges take a color: `edge d1 saving -> conflict "second change" color=rose` draws the line, its arrowhead and its label in that family, and `shade=` picks the shade. `legend line solid "Failure path" color=rose` draws a colored line in the key. `check` warns `legend-missing` for an edge color with no key row, counts edge colors toward `many-colors`, and warns `line-color-in-diff` when a file with change marks or a `compare` line ignores an edge's color. Timeline links and slides draw the color too: a slide keeps a color's key row when a drawn line wears it, and a collapse keeps a merged line's color only when every merged line wears it. `compare` drops a removed line's color when the newer file no longer defines it, instead of refusing both files.
