---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`draftably vary` is faster, and recommends the same layouts. It does not route a move whose boxes are too close together. The compiler also reuses a layout that the engine has already worked out for the same input.
