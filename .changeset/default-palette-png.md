---
'draftably': minor
'@draftably/runtime': minor
'@draftably/editor': minor
---

PNG exports keep their source on X. An opaque PNG now has at most 256 colors and holds the source in its color profile, so a picture saved from X can open again, and the file is about 60% smaller. A transparent PNG, or a slide with a photo, stays full color. The `--for-posting` option, **PNG to post** and **For posting** are gone: every export does this. A slide's pixel strip now sits on the slide's own background; before, it was a thin see-through band.
