---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Arrows from slide text to a box now spend from the deck's `maxRouteWork` limit, as the deck's diagrams do. A deck whose arrows run past the limit reports unfinished routing. Drawings without a limit do not change.
