---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': minor
---

A line whose `from=` or `to=` side has no clear path now uses another side there and keeps its other end, instead of drawing dashed and red through its boxes. `check` names the line (`side-ignored`), and also reports any line that still has no clear path (`edge-blocked`).
