---
'draftably': patch
'@draftably/runtime': minor
'@draftably/editor': minor
'@draftably/react': minor
'@draftably/solid': minor
'@draftably/vue': minor
'@draftably/svelte': minor
---

The runtime draws slide decks, posters and documents. `renderSvg` draws one page, the first unless `page` names another, and returns every page's name in `pages`. `validate` checks such a file as `draftably check` does, where before it reported an error. A viewer shows the first page.
