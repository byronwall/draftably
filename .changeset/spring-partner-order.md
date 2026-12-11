---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`engine=compound-spring`, `compound-flow` and `boundary-align`: the boxes of a group with no lines between them now start in the order of the boxes they link to outside the group, not in ID order. One-to-one lines between groups no longer cross where a matching order draws them with none.
