---
title: 'Slides, decks and posters — implementation plan'
slug: 'slides'
phase: plan
status: current
last_updated: '2026-12-08'
---

# Slides, decks and posters — implementation plan

## Plan at a glance

Build one slide first, because it holds the two real risks: text that is measured and fitted
to a frame, and a diagram laid out at slide type inside a slot. Decks, views, other blocks and
print each add one thing to a slide that already works.

The slide layer is a new module outside `src/dsl/compile.ts`. It parses slides, measures text,
picks an arrangement, and calls the existing compiler once per slide with a type size and a
width budget. The compiler is not restructured. A file with no `slide` line never enters the
new code, so every diagram that exists stays the same, and `pnpm test:engines` proves it.

Nine tasks from [design.md](design.md) are the fixtures. Each milestone names the tasks it
must compile. Their expected results come from the design, not from the code's output.

There is no external dependency. Every proof runs locally in vitest and the CLI.

## Implementation strategy

- **First proof:** Tasks 1, 2, 4 and 7 compile to SVG with no `layout` line and no `overflow`.
- **Primary seam:** `layoutSlide(slide, page, look)` in a new `src/dsl/slides.ts`. It calls `layoutModel` for the diagram block and nothing else in the compiler.
- **Fast local loop:** `pnpm vitest run tests/slides.test.ts`
- **Local dependencies:** Fixtures in `examples/slides/`. Font metrics from `pnpm font-metrics`.
- **Rollout and rollback:** The `slide` statement is the switch. Remove the parser case and the layer is unreachable.

## Milestone 1: One slide with text and a diagram

The smallest thing that proves fit and readable diagrams. No decks, builds, references,
images or `show`.

- **Change — parse `page`, `slide` and `text`** (`src/dsl/syntax.ts`)
  - A `slide` line opens a section; later lines belong to it. `subtitle` inside a slide belongs to the slide.
  - `text` takes an optional id, an optional heading and a `<<TAG` body, read verbatim like a code body.
  - The formatter and `set`, `rm`, `mv` keep the new lines.
  - Verify: parser tests for sections, automatic ids (`why.text1`) and a file with no slide.
- **Change — prose layout** (new `src/model/prose.ts`, `src/model/fonts.ts`)
  - A Markdown subset to lines of runs: paragraphs, nested bullets, numbered items, `##`, bold, italic, code, links.
  - Add regular, bold and italic sans faces to the metric table.
  - `measure(width, step)` returns the height; the same lines draw the SVG.
  - Verify: wrapped line counts for fixed strings at three widths.
- **Change — the slide layer** (new `src/dsl/slides.ts`)
  - Roles to a type scale from the page height. Arrangement rules 1 to 4 of the design. The fit ladder to step 3.
  - The diagram block: local nodes and edges compiled with the slide's label size.
  - `check` prints the chosen arrangement as `info` and `overflow` as a warning.
- **Change — draw it** (`src/cli/svg.ts`, `src/cli/main.ts`)
  - `inspect file.draft#slideId --svg|--png` draws the frame, title, subtitle and blocks.
- **Spike — the diagram's width budget**
  - Decision required: Is `fit=` with a custom aspect enough to make a diagram fill its slot, or does `layoutModel` need a width limit?
  - Evidence to gather: Task 2 and task 7 diagrams compiled for a 1050×800 slot with today's `fit` variants; the slot's unused area.
  - Fallback: Add a `maxWidth` to the fold decision in `foldRanks`, behind the slide path only.

### Desired end state

- `draftably inspect examples/slides/why.draft#why --png` writes a readable 1920×1080 slide.
- Tasks 1, 2 (without `build`), 4 and 7 pass: no `layout` line, no `overflow`, all text at 20 px or more, every block inside the frame, no two blocks overlap.
- `pnpm test:engines` shows no change for any existing example.

## Milestone 2: A deck

- **Change — many slides and deck-wide fit**: one body size for the deck; continuation slides at a block or bullet boundary; `deck`, `footer`, `config fit=strict`.
- **Change — references and builds**: `[phrase](@id)` badges, `{#id}` line ids, `build` to `state` lines, `ref-missing`.
- **Change — output**: `draftably pdf deck.draft` writes one page per slide and per step (`src/cli/pdf.ts`); `draftably outline`; `inspect --sheet`; `say`.
- Verify: tasks 2 and 7 in full. Between two build steps, every block's rectangle is equal.

### Desired end state

- A 10-slide fixture makes one PDF with the same body size on each page.
- A slide with too many bullets continues on the next page with "(continued)".

## Milestone 3: Views of a model

- **Change — the model and `show`**: lines before the first slide are shared; `show` filters them before compile.
- **Change — `collapse`, `focus`, `context`, `like`, `map`**: `collapse` uses the count badge; `like` writes soft positions with the `stay` mechanism.
- **Change — `crowded-view` and `unshown`** in `check`.
- Verify: task 6. Each of the 28 examples that fail at full slide splits into views with no `crowded-view`; record the number of views each needs.

### Desired end state

- Task 6 draws three slides; shared boxes are in the same place on slides 2 and 3.

## Milestone 4: Other blocks

- **Change — `stat`, `quote`, `table`**: `table` reuses `src/model/code-table.ts`.
- **Change — `image`**: file rules from `src/model/code-src.ts`; `fit=contain|cover|bleed`; scrim under a title; `image-alt`. Build on PR #28 if it has merged.
- Verify: tasks 3, 5 and 9.

### Desired end state

- A card at `page 1200x630` renders as one PNG.

## Milestone 5: Print

- **Change — print pages and column flow**: `page a1 portrait columns=3`, `panel`, `span`, balanced columns, the document flow for a print page with no columns.
- **Change — `image-dpi`** and physical units in the PDF.
- Verify: task 8 at A1 with no `overflow`.

### Desired end state

- The task 6 deck source draws as a poster with `--page a1 --columns 3`.

## Open decisions and spikes

- **Overlap with open work.** PRs #784 to #788 change `src/dsl/compile.ts`. Milestones 1 and 2 do not edit it unless the width-budget spike takes its fallback. Decision output: merge that stack first if the fallback is needed. PR #28 plans images; milestone 4 waits for it or takes its file rules.
- **Poster type sizes.** Evidence: a sourced rule for size against viewing distance. Fallback: a fixed print scale with an 18 pt floor.

## Retire this initiative

After the last milestone lands, the same agent retires this initiative in a final stack layer:

- Durable docs that receive the lasting facts: `docs/DSL.md` (the language), `docs/ARCHITECTURE.md` (the slide layer), `skills/draftably/SKILL.md` (how an agent writes a deck).
- Remove this planning folder and add the closure record.

## Below the cut line

- Markdown deck import.
- Charts from data; templates filled from a data file.
- Editing slides in the viewer.
- Change marks inside text bodies; `compare` of two decks.
- Fonts beyond Latin.
- A presenter view.
