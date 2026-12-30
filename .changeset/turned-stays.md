---
'draftably': minor
'@draftably/runtime': patch
'@draftably/editor': patch
---

Changing `direction=` in the text after a drag now draws the clean layout. Before, the positions saved around the drag held the boxes in the old row or column, and `check` reported nothing. Each position a drag saves now ends in `when=down` or `when=right`, and it holds only while its layout reads that way. An ignored line is named in a note, the next drag replaces it, and `format --drop-stale` removes it. A line without `when=`, which includes every drag saved by an earlier version, holds in either direction as before.
