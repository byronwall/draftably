---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Report a problem now checks a deck's layout with the pictures on screen. Before, a picture that changed while a save was in flight could make the check say the layout was unchanged when it had changed.
