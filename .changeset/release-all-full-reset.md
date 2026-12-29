---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

**Release all** in the editor now resets a hand arrangement completely. It removes box sizes, group `min-width` and `min-height`, line sides (`from=`, `to=`) and `align` lines along with the positions (and a group's `flow` or `column` line that held only a size), so the diagram goes back to automatic layout. It says what it removed, one Undo restores it, and it is offered when only sizes or sides are left.
