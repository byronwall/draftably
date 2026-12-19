---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`check`, `inspect` and renders in Node finish sooner on drawings with a long arrangement: the layout yields with `setImmediate` there, so each yield no longer waits a millisecond. Drawings do not change.
