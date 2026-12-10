---
'draftably': patch
---

`format --write`, `set`, `rm`, `mv` and `vary --apply` now refuse a PDF. Before, they wrote the `.draft` text inside it over the PDF.
