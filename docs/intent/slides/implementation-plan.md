---
title: 'Slides, decks and posters — implementation plan'
slug: 'slides'
phase: execution
status: current
last_updated: '2026-12-09'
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

**Status:** built in draftably#805. Tasks 1, 2, 4 and 7 fit with no layout line; `pnpm test:engines` shows no change.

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

**Status:** built in draftably#807. The 10-slide deck has one body size and a continued runbook. Break-it fixes: anchor edges per part, `footer-long`, duplicate anchors.

- **Change — many slides and deck-wide fit**: one body size for the deck; continuation slides at a block or bullet boundary; `deck`, `footer`, `config fit=strict`.
- **Change — references and builds**: `[phrase](@id)` badges, `{#id}` line ids, `build` to `state` lines, `ref-missing`.
- **Change — output**: `draftably pdf deck.draft` writes one page per slide and per step (`src/cli/pdf.ts`); `draftably outline`; `inspect --sheet`; `say`.
- Verify: tasks 2 and 7 in full. Between two build steps, every block's rectangle is equal.

### Desired end state

- A 10-slide fixture makes one PDF with the same body size on each page.
- A slide with too many bullets continues on the next page with "(continued)".

## Milestone 3: Views of a model

**Status:** built in draftably#808. Task 6 keeps shared boxes in place; the example sweep is below. Break-it fixes: `edge-unshown` and `context=1` splits, no mid-word label steps, a label floor of 16 to 24.

- **Change — the model and `show`**: lines before the first slide are shared; `show` filters them before compile.
- **Change — `collapse`, `focus`, `context`, `like`, `map`**: `collapse` uses the count badge; `like` writes soft positions with the `stay` mechanism.
- **Change — `crowded-view` and `unshown`** in `check`.
- Verify: task 6. Each of the 28 examples that fail at full slide splits into views with no `crowded-view`; record the number of views each needs.

### Desired end state

- Task 6 draws three slides; shared boxes are in the same place on slides 2 and 3.

### Result: every example as slides

`node scripts/slide-views.ts` wraps each `examples/*.draft` as a model with one `show all` slide,
and runs `check`. A file that does not fit gets an overview with each top-level group collapsed,
then one slide per top-level group with `context=1`. A slide that is still crowded is split
again: a group slide with groups inside one level down, any other slide as its `crowded-view`
line says (drop `context=`, or the parts it prints). A timeline or lanes model draws whole, so it
counts as "whole only". 26 files do not fit on one slide, not 28: the fit search turns and folds
more drawings than the estimate assumed.

| Example                     | Nodes | One `show all` slide | Slides as views | Still fails                                                                                                                                                                            |
| --------------------------- | ----- | -------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| aws-vpc-network.draft       | 11    | crowded              | 6               | —                                                                                                                                                                                      |
| billing-schema.draft        | 0     | fits                 | 1               | —                                                                                                                                                                                      |
| bug-timeline.draft          | 22    | crowded              | whole only      | —                                                                                                                                                                                      |
| checkout-change.draft       | 7     | crowded              | 3               | —                                                                                                                                                                                      |
| checkout-icons.draft        | 8     | crowded              | 4               | —                                                                                                                                                                                      |
| checkout-sequence.draft     | 6     | crowded              | 4               | —                                                                                                                                                                                      |
| checkout.draft              | 6     | fits                 | 1               | —                                                                                                                                                                                      |
| ci-cd-pipeline.draft        | 13    | crowded              | 5               | —                                                                                                                                                                                      |
| code-review.draft           | 3     | crowded              | 2               | —                                                                                                                                                                                      |
| company-history.draft       | 6     | fits                 | 1               | —                                                                                                                                                                                      |
| data-lakehouse.draft        | 13    | crowded              | 6               | —                                                                                                                                                                                      |
| emphasis.draft              | 8     | fits                 | 1               | —                                                                                                                                                                                      |
| hexagonal-billing.draft     | 14    | crowded              | 7               | —                                                                                                                                                                                      |
| incident-response.draft     | 11    | crowded              | 5               | —                                                                                                                                                                                      |
| kubernetes-cluster.draft    | 13    | crowded              | 5               | —                                                                                                                                                                                      |
| label-history.draft         | 4     | crowded              | 2               | —                                                                                                                                                                                      |
| launch-plan.draft           | 13    | crowded              | 4               | —                                                                                                                                                                                      |
| login-sequence.draft        | 4     | crowded              | 2               | —                                                                                                                                                                                      |
| monorepo-packages.draft     | 11    | crowded              | 5               | —                                                                                                                                                                                      |
| multi-region-failover.draft | 12    | crowded              | 9               | —                                                                                                                                                                                      |
| observability-stack.draft   | 13    | crowded              | 5               | —                                                                                                                                                                                      |
| order-lifecycle.draft       | 9     | fits                 | 1               | —                                                                                                                                                                                      |
| order-pipeline.draft        | 12    | fits                 | 1               | —                                                                                                                                                                                      |
| order-saga.draft            | 9     | fits                 | 1               | —                                                                                                                                                                                      |
| org-chart.draft             | 23    | crowded              | 5               | —                                                                                                                                                                                      |
| png-file.draft              | 13    | fits                 | 1               | —                                                                                                                                                                                      |
| prompt-request.draft        | 8     | fits                 | 1               | —                                                                                                                                                                                      |
| rag-assistant.draft         | 13    | crowded              | 5               | —                                                                                                                                                                                      |
| release-investigation.draft | 10    | crowded              | 3               | —                                                                                                                                                                                      |
| roadmap.draft               | 8     | fits                 | 1               | —                                                                                                                                                                                      |
| sign-in-overview.draft      | 2     | fits                 | 1               | —                                                                                                                                                                                      |
| slipping-accounts.draft     | 2     | fits                 | 1               | —                                                                                                                                                                                      |
| store-domain.draft          | 10    | fits                 | 1               | —                                                                                                                                                                                      |
| support-lanes.draft         | 10    | crowded              | whole only      | —                                                                                                                                                                                      |
| support-triage.draft        | 10    | crowded              | 2               | —                                                                                                                                                                                      |
| tcp-header.draft            | 18    | fits                 | 1               | —                                                                                                                                                                                      |
| theme-proof.draft           | 9     | crowded              | 3               | —                                                                                                                                                                                      |
| web-app-components.draft    | 13    | crowded              | 7               | —                                                                                                                                                                                      |
| webhook-delivery.draft      | 3     | crowded              | 2               | Slide all_2: show draws 2 boxes; at slide type (24 px labels) they need 699×976, and the space under the title is 1744×825. Show a part: show each id on its own slide. [crowded-view] |
| worker-pool-change.draft    | 5     | crowded              | 3               | —                                                                                                                                                                                      |

40 examples: 14 fit on one slide, 23 pass as views, 2 draw whole only, 1 still fail.
Views: aws-vpc-network 6, checkout-change 3, checkout-icons 4, checkout-sequence 4, ci-cd-pipeline 5, code-review 2, data-lakehouse 6, hexagonal-billing 7, incident-response 5, kubernetes-cluster 5, label-history 2, launch-plan 4, login-sequence 2, monorepo-packages 5, multi-region-failover 9, observability-stack 5, org-chart 5, rag-assistant 5, release-investigation 3, support-triage 2, theme-proof 3, web-app-components 7, worker-pool-change 3.
Whole only: bug-timeline, support-lanes.

`webhook-delivery` still fails: one code listing is 976 px tall at 24 px labels, more than the
825 px under the title, and a box cannot be split.

The label floor, measured with `node scripts/slide-views.ts --floors 24,20,18,16` (the floor is
the node title size; annotations run about 5/6 of it). Byron picked 20 px (W11), so node titles
ship at 20 px and annotations draw at about 15 to 18 px. At 20 px the sweep gives 21 / 17 / 2 / 0,
and `webhook-delivery` passes as 2 views.

| Label floor | Fit as one slide | As views | Whole only | Still fail          |
| ----------- | ---------------- | -------- | ---------- | ------------------- |
| 24 px       | 14               | 23       | 2          | 1: webhook-delivery |
| 20 px       | 21               | 17       | 2          | 0                   |
| 18 px       | 28               | 11       | 1          | 0                   |
| 16 px       | 30               | 9        | 1          | 0                   |

## Milestone 4: Other blocks

**Status:** built in draftably#809. Tasks 3, 5 and 9 pass; the card renders at 1200×630. Break-it fixes: `src=` read only for a `.draft` on disk, images in the viewer's PDF, a 200-megapixel decode budget.

- **Change — `stat`, `quote`, `table`**: `table` reuses `src/model/code-table.ts`.
- **Change — `image`**: file rules from `src/model/code-src.ts`; `fit=contain|cover|bleed`; scrim under a title; `image-alt`. Build on PR #28 if it has merged.
- Verify: tasks 3, 5 and 9.

### Desired end state

- A card at `page 1200x630` renders as one PNG.

## Milestone 5: Print

**Status:** built in draftably#811. The A1 poster prints on one 594×841 mm page. Break-it fixes: a document's first section turns the page or reports `overflow`; print footers are measured.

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
