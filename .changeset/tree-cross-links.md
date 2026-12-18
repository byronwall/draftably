---
'draftably': patch
'@draftably/editor': patch
'@draftably/runtime': patch
---

In a mind map or org chart, Reconnect onto a topic that keeps its parent now saves the line as a cross-link (`constraint=false`), and Quick extend writes an older plain cross-link into the extended topic as `constraint=false`, so neither edit takes a topic from its branch.
