---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

The editor no longer ignores file changes after `draftably open` restarts with a clock set back. Each report now names the server run, and a report from a new run always applies.
