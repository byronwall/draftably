---
'draftably': patch
'@draftably/editor': patch
'@draftably/runtime': patch
---

Pasting objects that use a file-defined color (`theme-color basil shade=600 …`) into a file that does not define it now adds the `theme-color` line with the objects, in one undo step, instead of refusing the paste with "Unknown color basil".
