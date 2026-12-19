---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

In a `cells` group with an empty slot, a cell above the empty slot now takes its lines through its bottom side. Before, its line started outside the group's outline at another cell's port, and every line into that cell came back blocked.
