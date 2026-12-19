---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`vary --apply` with no `--out` refuses when a later run wrote to another folder, and names that folder.
