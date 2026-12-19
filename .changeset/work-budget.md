---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Internal: routing, label placement and the CLI's image decode limit now count work through one `Budget` object. Drawings, checks and exports do not change.
