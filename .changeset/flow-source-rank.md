---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Flow: a box with no inputs now sits one rank before the first box it feeds, not in the first rank, so its line no longer runs across every rank before its target. When a fold would end a band with such a box and start the next band with its target, the box moves to the next band, before its target.
