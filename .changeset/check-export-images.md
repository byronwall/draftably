---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`check` and the exports now count a slide's images from one place. A print page's PNG counts its panels' images against the 200-megapixel decode budget (before, it counted none and decoded them all), and `check` reports that page. A PNG cut short is an error in `check` and in every export, instead of an image the PDF drops with a stderr line.
