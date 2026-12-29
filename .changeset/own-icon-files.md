---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': minor
---

Use your own SVG files as icons: `icon=./icons/alb.svg` works on nodes, groups and legend entries. An exported SVG, PNG or PDF carries the drawing in its source as an `icon` line, so the picture opens again with its icons on a machine that has none of the files. draftably refuses an SVG with a script, an event attribute or a link to another file.
