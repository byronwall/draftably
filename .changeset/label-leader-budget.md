---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Under a `maxRouteWork` limit, the search for a detached label's leader now charges the label share of that limit. Once the share runs out, a label is drawn without a leader and the render reports rough routing. Drawings without a limit do not change.
