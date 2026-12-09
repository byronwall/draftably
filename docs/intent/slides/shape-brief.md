---
title: 'Slides, decks and posters — shape brief'
slug: 'slides'
phase: shape
status: current
last_updated: '2026-12-08'
---

# Slides, decks and posters — what we are adding

**Outcome:** One `.draft` file makes a slide, a deck, a poster or a card, with diagrams drawn
at readable size and text that is proven to fit.

**Primary flow:** Write content lines with roles → `check` reports the arrangement and the fit
→ `inspect` or `pdf` writes the pages.

## Feature scope

```text
Slides
├── PLANNED ADDITIONS
│   ├── A fixed frame: `page 16:9`, pixel sizes, print sizes
│   ├── Slides as sections: `slide id "claim"` owns the lines after it
│   ├── Text blocks: `text <<MD` with bullets, headings, bold, italic, code, links
│   │   ├── `{#id}` names a line for edges, notes and states
│   │   └── `[phrase](@id)` gives a phrase and an object the same badge
│   ├── A diagram on the slide, laid out at slide type size
│   │   ├── Local `node`, `group` and `edge` lines
│   │   └── `show ids` draws a view of the shared model: `collapse`, `focus`, `context`, `like`
│   ├── Arrangement chosen by the tool; `layout` overrides it
│   ├── Fit for the whole deck: one body size, a fixed ladder, continuation slides
│   ├── Builds: `build` makes one `state` per bullet; nothing moves
│   ├── Other blocks: `stat`, `quote`, `image`, `table`
│   ├── Decks: `deck "title"`, footer, PDF pages, `outline`, `say` notes
│   └── Print: column flow, `panel`, `span`
├── EVALUATE BEFORE COMMITTING
│   ├── Poster type sizes from viewing distance
│   └── `like=` as the default after a `show`
└── LATER POSSIBILITIES
    ├── Markdown deck import
    ├── Charts from data
    └── Templates filled from a data file
```

## Behavior

| Situation                                   | Expected result                                                         |
| ------------------------------------------- | ----------------------------------------------------------------------- |
| A file has no `slide` line                  | It compiles as today, byte for byte                                     |
| A slide has text and one diagram            | Two columns; the tool keeps the variant with the largest type           |
| Text does not fit at the floor size         | A deck continues on the next slide; a poster or card reports `overflow` |
| A `show` needs more room than the slide has | `crowded-view` names the size needed and a `collapse=` to try           |
| `@id` names an object not on the slide      | `ref-missing`                                                           |
| A build step hides a bullet                 | Its space stays; no other block moves                                   |

## Examples

Accepted syntax; see [design.md](design.md) for nine full tasks.

```text
page 16:9
slide why "Orders persist before payment"
text <<MD
  - [Orders](@orders) write first, so a failed charge loses nothing
  - One [queue](@q) replaces two cron jobs
MD
node orders "Orders"
node q "Retry queue" icon=inbox
edge e1 orders -> q "retry" kind=async
build
```

## Decisions and boundaries

**Appetite:** Five milestones. The first is one slide and must stand alone.

**Key decision:** A slide shows a view of a model at slide type size. The first idea was to
scale a finished diagram into a slot; the measurement in the intent brief rules it out. The
benefit: labels stay readable, and a large system is shown in parts.

**Key decision:** The slide layer sits outside the compiler and calls it with a type size. The
204 KB `compile.ts` stays a black box for milestones 1 and 2, so today's diagrams cannot change.

**Boundary:** No font sizes, coordinates, slide masters, HTML subset, PowerPoint file, charts
or data templates. Without a `slide` line, none of the new code runs.

**First proof:** **Try:** Milestone 1 on tasks 1, 2, 4 and 7 of the design. **Observe:** How
many compile with no `layout` line, no `overflow`, and all text at 20 px or more. **Decide:**
Four of four continues to decks. Fewer means the arrangement rules or the diagram width budget
change before anything else is built.

Links: [intent brief](intent-brief.md), [implementation plan](implementation-plan.md),
[design](design.md).
