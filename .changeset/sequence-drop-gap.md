---
'draftably': patch
'@draftably/editor': patch
---

When a file changes during a sequence drag, the message stays between the two events shown in the preview. The editor cancels the drop if that gap closes.
