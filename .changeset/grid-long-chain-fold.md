---
'draftably': patch
'@draftably/runtime': patch
'@draftably/editor': patch
---

Under `engine=grid`, a chain of boxes too long for one line now folds into rows that each read left to right, the way `layered` folds, instead of stepping down the page as a staircase.
