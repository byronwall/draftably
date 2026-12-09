---
title: 'Diagram feedback pipeline'
slug: 'diagram-feedback'
phase: intent
status: draft
last_updated: '2026-12-09'
---

# Diagram feedback pipeline

## My read

Many real diagrams render "not quite right", and today it is slow to turn one of them into a
fix. Byron wants a short loop: someone sees a bad render, sends the diagram with a complaint in
a few seconds, and the complaint becomes a tracked item that Byron can see and an agent can fix.

The loop has four parts:

1. **Capture.** The CLI and the draftably.dev page accept a diagram that renders badly.
2. **Explain.** The person marks what is wrong: rectangles, arrows and notes on the render, and
   if possible a "what I wanted" copy where they drag things to where they should be.
3. **Review.** Byron, as admin, sees every report in the web app.
4. **Drain.** An agent reads the reports through an authenticated API or MCP, opens issues,
   fixes them and marks them resolved.

Privacy makes the loop possible. People will only send real diagrams if the words are gone. The
upload must keep the layout, sizes and structure exactly, but replace the text with
garbled text of the same length, so the diagram still looks real and still shows the bug.

## What matters most

- **The bug survives anonymizing.** A garbled diagram must render with the same geometry as the
  original. If the garbled copy does not show the problem, the report is useless.
- **Sending a report is fast.** From the CLI it is one command; in the browser it is one button
  and a short form.
- **"Got vs wanted" is clear.** A picture of what rendered next to what the person expected
  explains a layout bug better than prose.
- **Agents can work the queue.** Reports are structured data an agent can list, claim, link to
  an issue or PR, and close.

## The experience you appear to want

A person runs `draftably` on a file and sees a crowded group. They send it from the CLI or open
the report view on draftably.dev. The page shows the diagram with garbled labels. They draw a
box around the problem, add a note ("these two should sit side by side"), and drag the two
shapes to where they belong. They send it. Byron sees the report in an admin list with the
original render, the annotations and the "wanted" version. Later an agent pulls the open
reports, groups them by cause, files issues, fixes the layout code, and marks each report fixed
with a link to the PR.

## Boundaries

### Must be true

- The text in an upload is garbled; layout, sizes, shapes, groups and connections are kept.
- Nothing the person did not choose to send leaves their machine.
- The stored report holds the diagram, the complaint and the annotations together.
- Only Byron (and agents he authorizes) can read the queue.

### Must be avoided

- A garbled copy that lays out differently from the original.
- A heavy annotation editor. Simple marks are enough.
- Requiring a perfect "wanted" layout. Edge routing will be hard to express by dragging;
  "close" is good enough.

## What seems settled

- The CLI must be able to send reports.
- The web app gets an admin view of all reports.
- Agents drain the queue through an authenticated path (API, CLI or MCP).
- Annotation is simple: rectangles, arrows, text.

## Possibilities, not decisions

- Same-length garbling. Byron suggested "same character count". Layout depends on text _width_,
  not count, so the real rule is probably "same width" (see below).
- Moving shapes to show the wanted layout, possibly reusing the editor's own drag.
- One GitHub issue per report, or reports grouped by cause first.
- An MCP server versus a CLI command for agents.

## Current reality that matters

- **draftably.dev has no backend.** It is a static site on GitHub Pages; all state lives in the
  browser. Storing reports needs a new hosted service with storage and auth.
- **Text width drives layout.** `measureText` in `src/model/fonts.ts` adds up stored advance
  widths per character from `font-metrics.json`, with no kerning. In `sans-500`, 39 of 62
  letters and digits have a width no other one shares. So a same-count random swap will change
  widths and can change wrapping and layout. A garbler must pick replacement words whose
  width matches the original. Because measurement is a plain sum, this is solvable and testable.
- **IDs leak meaning too.** `.draft` ids such as `billing-db` are text; they must be garbled
  with one mapping so edges still connect.
- **A local loop exists.** `draftably check --metrics` prints canonical geometry, so "garbled
  geometry equals original geometry" can be checked on every example in the repo.
- **Feedback today is recorded by hand.** The 23 October viewer review went from a screen
  recording to a table of requests in `docs/intent/viewer-feedback-2026-10-23`.

## What still needs your input

The product-flow questions are asked in the conversation. The three that most change the build:
who can submit, where a report starts, and what the "wanted" version is stored as.

## Next step after confirmation

Shape: pick the hosting and auth model, and prove width-preserving garbling on every example
before building any upload path.
