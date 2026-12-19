---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`draftably pdf` over several decks now counts their images against one 200-megapixel decode budget for the whole run, not one per deck. A run whose decks together pass it is refused before any image is decoded, and the error names the deck that passed it.
