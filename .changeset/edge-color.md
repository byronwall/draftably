---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': patch
---

Edges take a color: `edge d1 saving -> conflict "second change" color=rose` draws the line, its arrowhead and its label in that family, and `shade=` picks the shade. `legend line solid "Failure path" color=rose` draws a colored line in the key. `check` warns `legend-missing` for an edge color with no key row, counts edge colors toward `many-colors`, and warns `line-color-in-diff` when a file with change marks or a `compare` line ignores an edge's color. Each line's paint is decided once (status, then a ring, then a fade, then its color) and every reader draws it: the export, the viewer, timeline links and slides. A timeline link now takes a ring and a change mark's color as a routed line does. Where any fill a colored line's route passes over would hide it, the line, its end marks and its label sit on a canvas casing. A slide keeps a colored line row when a line on the slide or on any of its build steps draws in that row's ink, so the key does not change between steps, and the viewer's deck page now draws a view's `focus=` and its faded stub lines as the export does. A collapse keeps a merged line's color only when every merged line wears it. `compare` drops a removed line's color when the newer file no longer defines it, instead of refusing both files.
