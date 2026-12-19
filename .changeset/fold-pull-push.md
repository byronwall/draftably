---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

A folded flow no longer pushes a late input forward to the next band when the box it feeds is pulled back to the band before. The input now stays beside that box, and its arrow no longer runs backward across the fold.
