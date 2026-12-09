---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': minor
---

Add print pages. `page a1 portrait columns=3` makes a poster whose `panel` sections flow down balanced columns, with `span=` to cross columns, a title band and a footer; `page a4 document` makes a document whose sections run onto the next pages without splitting a diagram, image, stat row, quote or table row. Each page kind has its own type scale in points, with a floor it never goes under: a poster that does not fit is an `overflow` error. The PDF page has the true paper size, `inspect --png` takes `--dpi` (150 by default), `outline` lists panels, and `image-dpi` warns under 150 dpi at the printed size. A social card now reads at 630 px high, so its text fills the card.
