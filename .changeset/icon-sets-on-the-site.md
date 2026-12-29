---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': minor
---

Vendor icons draw on draftably.dev. A diagram that names an icon from any Iconify set, such as `icon=logos:aws-s3` or `icon=k8s:pod`, now shows it in the Playground and the hosted Editor. The browser asks Iconify for those icons by name. The CLI and `draftably open` still read installed sets only and fetch nothing.
