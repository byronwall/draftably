---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`fit=` no longer picks a drawing more than twice as large as another one with nearly the same shape. A 19-box graph with `fit: "wide"` went from 4426×2102 with 10 blocked lines to 2170×1194 with none.
