---
title: 'Slides, decks and posters'
slug: 'slides'
phase: intent
status: current
last_updated: '2026-12-08'
---

# Slides, decks and posters

## My read

Byron sees draftably as close to a general tool that turns an idea into media. Today it draws
diagrams. He wants the same text source to make a slide, then a deck, then posters and other
print pieces, and simple text content that sits in a frame or becomes an image. He said the
whole of PowerPoint is within reach.

The audience is an agent that writes the source from an idea, then reads `check` to repair it.
Byron reads the result. The output is images and PDF.

Two things matter beyond "add text boxes". The new text, container and bullet primitives must
work with the diagram features, not beside them. And other tools are context, not a model:
Byron assumes they are mediocre and wants a better answer.

## What matters most

- A slide with text and a real diagram, readable at slide size.
- An agent gets a slide that fits on the first try, or `check` says what to change.
- Text and diagram parts refer to each other.
- One slide grows into a deck with little new source.
- The language stays small and line-based.

## The experience you want

An agent writes a title, a few bullets and some boxes and lines. It writes no sizes and no
positions. The tool arranges the slide and proves the text fits. A phrase in a bullet points at
a box, and build steps walk the diagram one bullet at a time. A large system is shown in parts
that stay readable. The same file becomes a PDF deck or a poster.

## Boundaries

### Must be true

- A file with no `slide` line compiles exactly as it does today.
- Geometry stays a pure function of the source, the same in the CLI and the viewer.
- Text is measured from stored font metrics, never by a browser.
- Body text is one size across a deck.

### Must be avoided

- Font sizes, coordinates or absolute boxes in the source.
- A second layout language, or an HTML or CSS subset.
- A diagram scaled down until its labels cannot be read.

## What seems settled

- Output: SVG, PNG and PDF. No PowerPoint file.
- Agents write most source.
- Order: one slide with a diagram, then a deck, then views of large diagrams, then other
  blocks, then print.
- The language in [design.md](design.md), with its eight decisions at their defaults.

## Possibilities, not decisions

- Type sizes for a poster from its viewing distance.
- `like=` as the default for the slide after a `show`.
- A Markdown deck importer.
- Charts from data, and templates filled from a data file.

## Current reality that matters

- Scaled into a 1920×1080 slide, 3 of 40 example diagrams keep 20 px labels beside text, and
  12 of 40 do at full slide. The command is in [design.md](design.md).
- Sizes are computed from content upward in `src/dsl/compile.ts`. No pass fits content to a frame.
- `src/model/fonts.ts` holds four Latin faces. Inline bold and italic need more.
- Images are not supported. PR #28 plans them.
- `draftably pdf` already writes one page per file and per state.

## Next step after confirmation

Build milestone 1 of the [implementation plan](implementation-plan.md).
