---
'draftably': minor
'@draftably/runtime': patch
'@draftably/editor': patch
---

A report keeps the bug the sender saw. It now carries the sender's drawing (each box and line, under the hidden ids) next to the hidden source, and the editor's Report a problem sends the editor's own drawing, so a bug in the editor's layout or one keyed on ids reaches triage. `report --keep-ids` keeps ids as written (off by default; the page has a "Keep IDs" box). `report --mark <id>` boxes a node, edge or group by your own id, with or without `--send`; on the page, a click with the Rectangle boxes what it hits. `report --dry` and the editor's dialog name the layout the check used (`layout: same (CLI layout, curated words)`), and the dialog says what the editor draws elsewhere than a fresh draw.
