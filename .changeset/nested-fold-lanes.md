---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

A folded group that holds other groups now makes room for the lines that run back to its second row. Before, some of those lines had no clear path and drew as red dashes through the group's title. It showed most with `group-title=border` and the themes that use it.
