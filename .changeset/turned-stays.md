---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Changing `direction=` in the text after a drag now draws the clean layout. Before, the positions saved around the drag held the boxes in the old row or column, and `check` reported nothing. Those lines are now ignored with a note, the next drag replaces them, and `format --drop-stale` removes them. An arrangement made by hand keeps its places.
