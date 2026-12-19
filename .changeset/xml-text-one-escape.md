---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Write every SVG and page through one XML escape that drops control characters, so a code body with ESC or backspace exports an SVG that opens. A slide table row wider than its header is now an error.
