---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`engine=grid`: boxes joined by directed lines now take their places from the order of the lines, so a chain draws on one line instead of a staircase. Under any engine, a group with its own layout line (such as `cells` or `column`) moves as the box that layout draws: the engine no longer lays out its children at a size the drawing never has.
