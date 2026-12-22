---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

A drag in a row or column now saves what its preview showed. A collapsed group between two pinned boxes is refused or saved the same way in both. A pinned box and a free box dragged together keep their distance. A dragged pair lands in the slot the preview drew, and a drag that keeps the order shows no slot. In swim lanes, a pinned lane can be dragged to a new place, and a drag that does not pass another lane saves nothing.
