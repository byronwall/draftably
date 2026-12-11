---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

`validate` takes the `links` policy `renderSvg` takes, so its drawing checks see the document as rendering does, with the links it drops removed. A host that renders and then validates the same source with the same policy routes it once, not twice.
