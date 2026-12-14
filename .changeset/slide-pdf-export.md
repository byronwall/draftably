---
'draftably': minor
'@draftably/runtime': patch
'@draftably/editor': patch
---

A deck's PDF opens on its title slide: each slide prints once, whole, with no contents page and no bookmark sidebar forced open. `draftably pdf` and the Editor's PDF export share new options: `--contents` adds a contents page (it no longer comes with `--title`, which now only names the PDF), `--builds` adds a page per build step (the old default), and `--notes` prints notes pages, each slide above its `say` lines on Letter or A4. A slide's QR code of a web link is a link in the PDF and SVG, and a document's contents and bookmarks name each page by its panels.
