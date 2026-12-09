---
title: 'Diagram feedback pipeline — shape brief'
slug: 'diagram-feedback'
phase: shape
status: draft
last_updated: '2026-12-09'
---

# Diagram feedback pipeline — what we are adding

**Outcome:** Anyone can send a badly drawn diagram, with its words replaced, in under a minute.
Byron sees every report, and an agent groups them into one GitHub issue per cause.

**Primary flow:** Bad render → garble on the sender's machine → check the geometry → mark the
problem → send → admin list → agent groups by cause → issue → fix → Byron closes.

## Feature scope

```text
Diagram feedback
├── PLANNED ADDITIONS
│   ├── Garbler (shared by CLI and browser; nothing leaves the machine before it runs)
│   │   ├── Replaces titles, labels, notes, edge labels, footnotes, link URLs and ids
│   │   ├── Keeps keywords, the numbers and dates that place things, icons and themes
│   │   ├── Real words of the same length and case; code keeps its style
│   │   │   (camelCase, snake_case, `ticks`) and swaps identifiers only
│   │   ├── Drops comments; inlines `src=` code files, then garbles them
│   │   └── Geometry check: compile both and compare node boxes and edge routes;
│   │       retry other words; if still different, the report says "layout drifted"
│   ├── Report page on draftably.dev (/report)
│   │   ├── Opens from: drop or paste of a PNG (chunk or pixel strip), a .draft,
│   │   │   or a handoff from the CLI or the editor
│   │   ├── Shows the garbled diagram: "this is exactly what we receive"
│   │   ├── Marks on a layer: rectangle, arrow, text
│   │   └── One complaint box → Send → "Thanks, sent"
│   ├── Entry points
│   │   ├── `draftably report file.draft`: garbles, opens /report with the garbled
│   │   │   source in the URL fragment (the fragment never reaches a server)
│   │   ├── Editor: Report a problem, greyed out after any edit, with a tooltip
│   │   └── Site drop and paste also read the pixel strip (today: the chunk only)
│   ├── Report store (the draftably-api Worker)
│   │   ├── D1 `reports`: garbled source, marks, complaint, draftably version,
│   │   │   geometry result, IP hash, state, cause
│   │   └── Anonymous POST, about 100 a day per address
│   ├── Admin view (/account/reports, Byron's email only)
│   │   └── List by state and cause; one report shows render + marks
│   └── Agent triage over the existing /mcp (admin key or OAuth)
│       └── list, read (garbled source, marks, PNG), group into a cause,
│           link an issue, set state
├── EVALUATE BEFORE COMMITTING
│   └── Move shapes on /report to show the wanted layout, saved as pins in the
│       garbled source
└── LATER POSSIBILITIES
    ├── Accounts required to send; CLI OAuth sign-in; notify the sender
    └── `draftably report -m "…" --send` with no browser
```

## Behavior

| Situation                                       | Expected result                                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Garbled geometry still differs after retries    | Send still works. The sender sees "layout drifted" first; the admin list shows the flag.            |
| A PNG with no chunk and no strip (a screenshot) | "This image does not carry its diagram. Export it from draftably and try again."                    |
| More than the daily cap from one address        | 429 with a plain message. Nothing is stored.                                                        |
| The diagram was edited in the editor            | Report a problem is grey. Tooltip: reports are only for the diagram as it was opened.               |
| A report from an older draftably                | Its version is stored. The admin view and the agent draw it with the current version and show both. |
| The PNG the page renders for the report         | Its chunk and strip hold the garbled source, never the original.                                    |

## Examples

Proposed, not settled:

```text
Original                          Garbled
"Billing Service"                 "Penguin Meadows"       each word the same length and case
`getUserBilling(id)`              `getKitePelican(id)`    camelCase kept; is `get` kept? (first proof)
async function chargeCard()       async function breezeLake()
note "PCI scope ends here"        note "ELK river runs west"
```

## Decisions and boundaries

**Appetite:** One `gh stack`, about five layers. The garbler is the first layer, and the rest
depends on it.

**Key decision:** Garble the source, not the picture. An agent needs source it can compile again
with a fixed version; a picture can only be looked at. The geometry check runs at send time, so
every report says whether its garbled copy still lays out like the original. The store, rate
limit, IP hashing, admin sign-in and MCP auth all reuse `packages/service`. Nothing new to host.

**Pushback:** The service never creates GitHub issues. The agent does that with `gh`, so the
Worker holds no GitHub token, and grouping by cause stays a judgment call. Moving shapes on
/report waits until marks ship; edges will not follow drags well, and marks may be enough.

**Boundary:** Raw source never goes to a server: the CLI hands off in the URL fragment, and the
page garbles before it uploads. Reports are not public and have no share link. One setting turns
off the endpoint and hides the three entry points.

**First proof:** **Try:** a local script garbles all 321 tracked `.draft` files and compiles each
pair. **Observe:** how many match node boxes and edge routes exactly, how many labels needed a
non-word, and which constructs break (timelines, byte layouts, code, sequences); look at 10
pairs side by side. **Decide:** if nearly every file matches with few non-words, build the garbler
as shaped. If one construct breaks, keep its tokens and list them. If width-matching words fail
broadly, fall back to letters with the same widths for the words that do not fit.

**Open choice:** Should a "layout drifted" report still send with a flag, as shaped here, or be
blocked?

Intent: [intent-brief.md](intent-brief.md).
