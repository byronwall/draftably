---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

A shortcut found by the detour pass no longer runs a line through another line's label. When the shortened routes cross a label, the drawing keeps the routes without the detour pass if those cross fewer labels.
