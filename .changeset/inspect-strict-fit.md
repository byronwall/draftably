---
'draftably': minor
---

`inspect` on a slide now exits 1 and lists `errors` in its JSON when `check` rejects that slide, for example when it fails `config fit=strict`. It exited 0 before, so a script that reads the exit code can now fail. `--svg`, `--png` and `--clipboard` still write the drawing and exit 0, with the error on stderr.
