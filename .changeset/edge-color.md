---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': patch
---

Edges take a color: `edge d1 saving -> conflict "second change" color=rose` draws the line, its arrowhead and its label in that family, and `shade=` picks the shade. `legend line solid "Failure path" color=rose` draws a colored line in the key. `check` warns `legend-missing` for an edge color with no key row, counts edge colors toward `many-colors`, and warns `line-color-in-diff` when a file with change marks ignores an edge's color.
