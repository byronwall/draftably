---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

A drawing whose detour pass shortens a line routes faster: the label check finishes the run without that pass from the routes it had before the pass, instead of routing every line again. Drawings do not change.
