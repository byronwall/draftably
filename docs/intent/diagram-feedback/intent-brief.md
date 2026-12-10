---
title: 'Diagram feedback pipeline'
slug: 'diagram-feedback'
phase: intent
status: current
last_updated: '2026-12-09'
---

# Diagram feedback pipeline

## My read

Many real diagrams render "not quite right", and today it is slow to turn one of them into a
fix. Byron wants a short loop: someone sees a bad render, sends the diagram with a complaint in
a few seconds, and the complaint lands in a queue that Byron reviews and an agent works.

The loop has four parts:

1. **Capture.** Anyone, with no sign-in at first, sends a diagram from the CLI, by dropping or
   pasting a draftably PNG on draftably.dev, or with **Report a problem** in the editor.
2. **Explain.** The person marks what is wrong with rectangles, arrows and notes on top of the
   render. When they can, they also drag shapes to where they wanted them.
3. **Review.** Byron, as admin, sees every report on draftably.dev.
4. **Triage.** An agent reads the queue, groups reports by cause, and opens one GitHub issue
   per cause. Not every report earns an issue. Only Byron closes reports.

Privacy makes the loop possible. People will only send real diagrams if their words are gone.
Every label and id is replaced before upload, with real words that fit the same space, keep the
capitalization and keep code style. The garbled diagram must look like a real diagram and must
draw with exactly the same geometry, so the bug is still there.

## What matters most

- **The bug survives garbling.** Same shapes, sizes, wraps and routes as the original. If the
  garbled copy does not show the problem, the report is useless.
- **The garbled copy reads like a real diagram.** "Otter Queue" and `parseHeron()`, not
  "Xqzt Pwlm". Keywords stay; names change.
- **Sending is fast.** One CLI command, one drop or paste, or one button.
- **Agents do the sorting.** Byron sees causes with linked reports, not a pile of duplicates.

## The experience you appear to want

A person runs `draftably` on a file and sees a crowded group. They run a report command, or drop
the exported PNG on draftably.dev. The page shows the diagram with garbled words. They draw a box
around the problem, write "these two should sit side by side", and drag the two shapes over.
They send it. Byron sees the report in an admin list: the render, the marks, and the moved
version. An agent pulls new reports, finds that three of them share one layout cause, opens one
issue for that cause, and links the three reports to it.

## Boundaries

### Must be true

- Every label and id is replaced before anything leaves the machine.
- Garbled words are real words that fit the original width, keep case, and keep code tokens:
  `function`, `=>` and backticks stay; `getUserBilling` becomes something like `getOtterHarbor`.
- The garbled diagram compiles to the same geometry as the original.
- Marks are a layer on the render, stored with the report.
- Only Byron, and agents he authorizes, can read the queue.

### Must be avoided

- Random-character text that is hard to look at.
- Changing language keywords (`function` to `bunction`).
- A heavy annotation editor. Simple marks are enough.
- A report made from an already-edited diagram that no longer shows what rendered.
- One GitHub issue per report.

## What seems settled

- Anonymous reports first; accounts and CLI OAuth sign-in later.
- Three entry points: CLI, PNG drop or paste on draftably.dev, and **Report a problem** in the
  editor. The button greys out after any edit, with a tooltip that reports are only for the
  original diagram.
- Anonymous uploads have a generous per-IP cap, about 100 a day, tuned later.
- The sender sees "Thanks, sent". No link and no email; account notices come later.
- Geometry rule: node and edge positions stay equivalent, and each label keeps about the same
  size and placement. Readable words of the same length and case come first.
- "Wanted" is both: a mark-up layer, plus moved shapes when the person can get there.
- An agent groups reports by cause and opens one issue per cause.
- The closing loop is Byron's alone and can be rough on day one.

## Possibilities, not decisions

- Storing moved shapes as a second `.draft` with pinned positions.
- An MCP tool set for the queue beside the existing `render_diagram` tools.

## Current reality that matters

- **The backend exists.** `packages/service` is the `draftably-api` Worker behind
  draftably.dev: D1, KV, email sign-in, API keys, OAuth for MCP apps, short links and MCP tools.
  Reports fit there as a new table, endpoints and MCP tools. There is no admin role yet.
- **PNGs carry their source twice.** `src/model/embed.ts` writes an `iTXt` chunk, and
  `src/model/strip.ts` draws a faint, error-corrected pixel strip below the drawing that
  survives hosts which drop metadata (draftably#653). The editor reads both. `site/reopen.ts`,
  the site's drop and paste path, appears to read only the chunk. A report image must carry
  the garbled source in both places, or neither, never the original.
- **Text width drives layout.** `measureText` in `src/model/fonts.ts` sums stored per-character
  widths, with no kerning. Most letters have a width no other letter shares, so a same-length
  swap changes widths. Word choice must match width; because the sum is plain, a compile can
  check every choice.
- **There is a local check.** `draftably check --metrics` prints canonical geometry, so
  "garbled equals original" can be tested on every example.
- **The service logs MCP sources.** `mcp_calls` stores full arguments. A report tool must not
  log anything before garbling, and should garble on the client.

## What still needs your input

Nothing blocks shaping. The shape brief holds the remaining choices.

## Next step after confirmation

Shape the pipeline inside `packages/service`, and prove same-width word garbling on every example
before building any upload path.
