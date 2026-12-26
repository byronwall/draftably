---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

The outline of a drag in a row or column is now the room the saved boxes take. Two boxes with another box between them are outlined side by side, and a tall box is outlined at the top of its row. A small move in a row whose `order` line lists only some boxes no longer rewrites that line. A pinned box and a free box from two rows stay together. A collapsed soft group and a box can be dropped between two pins. A swim lane dragged out of the line no longer adds position lines to the file.
