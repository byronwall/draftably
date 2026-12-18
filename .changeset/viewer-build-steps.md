---
'@draftably/runtime': minor
'draftably': patch
---

A viewer opened at a slide's build step (`page: 'why@1'`) now walks that slide's steps with Next and Previous before it turns to the next slide. The render result gains `steps`, the drawn page's build step count. A deck opened without a step turns whole slides, as before.
