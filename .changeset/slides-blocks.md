---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': minor
---

Add `stat`, `quote`, `table` and `image` blocks to slides. Stats make a row, a lone quote or stat row centres, a table continues with its header repeated, and an image sits beside text or fills the page behind the title with a scrim. Image files stay inside the served folder, are at most 10 MB and embed in every export; an SVG with a script or event attribute is refused. check warns `image-alt`, `image-dpi`, `image-contrast` and `image-format`.
