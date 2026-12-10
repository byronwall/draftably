---
title: 'Diagram feedback pipeline — implementation plan'
slug: 'diagram-feedback'
phase: plan
status: draft
last_updated: '2026-12-09'
---

# Diagram feedback pipeline — implementation plan

## Plan at a glance

One `gh stack`, one layer per milestone. The garbler comes first because every other part sends
its output. Next is the shortest path from a bad render to a stored report: `draftably report
file.draft -m "…" --send`. Then come the admin view and agent triage, so Byron can use the loop
before any annotation UI exists. The /report page with marks and the editor button follow, and
they reuse what is already proven.

**Pushback on the shape:** the shape put the CLI's direct send under "later" and made the
browser the only way to send. This plan moves direct send first. Most bad diagrams come from
Byron's own CLI and agent runs, and a send without marks proves the store, the rate limit and
the privacy rule without waiting for a canvas tool. `draftably report` without `--send` still
opens the marks page once milestone 4 lands.

Each layer leaves a working system. The garbler is a pure dsl function with a local check. The
store is behind one setting, and the page and the button appear only when that setting is on.

## Implementation strategy

- **First proof:** `draftably report examples/checkout.draft --dry` prints the garbled source and
  "layout: same", with no network.
- **Primary seam:** `garble(source) → { source, ids, layout }` in `src/dsl/garble.ts`. The CLI,
  the site and the editor call it. Only its output crosses the network, unless the sender
  chooses to send the original text.
- **Fast local loop:** `pnpm vitest run tests/garble.test.ts` for the slot rules, and
  `pnpm prove:garble` (all tracked `.draft` files, about 16 minutes, outside CI) for the
  geometry rate.
- **Local dependencies:** `wrangler dev` with a local D1 for the service.
  `pnpm prove:service-boundary` already starts local workerd on a fresh D1. Reports join it.
- **Live confirmation:** after milestone 2 deploys, send one report from the CLI to
  draftably.dev, and read it back in the admin view after milestone 3.
- **Rollout and rollback:** `REPORTS` in `packages/service/wrangler.jsonc` vars. When it is off,
  the endpoint returns 404, the MCP tools are not listed, and the site and editor hide their
  entry points. The migration only adds tables.

## Milestone 1: The garbler keeps the layout

The core risk, already measured in the first proof: 97% of tracked diagrams keep exact geometry.
This milestone turns the probe into product code that reads slots from the parser, not by
matching strings.

- **Change — `src/dsl/garble.ts`**
  - Walk `readSource` statements with one slot table per command: which arguments and attributes
    are text, id references or keywords. Bodies go to their own grammars: code identifiers
    versus keywords, `table-rows.ts` marks and `table.column` references, and timeline dates.
  - Words: same length and case, nearest width in the faces from `scene.look`. Curated words
    first; if the layout changes, try the larger list. No letter repair: it rebuilt near
    copies in the probe ("Deploy" → "Deyoid"). Never use a word that already appears in the
    file. Renamed ids keep the originals' sort order. Drop comments. Inline `src=` code first.
  - Layout check: compile both and compare canonical geometry through the id map.
    Result: `same`, or `changed` with the moved boxes.
- **Change — the word lists in `src/dsl/garble-words.ts`**
  - A curated list of plausible words: animals, places, nature, food, objects.
  - A larger list generated once from `/usr/share/dict/web2` (public domain) by
    `scripts/garble-words.mjs`. It keeps up to three words for each length and width, so
    widths are covered in about 10,000 words. The browser loads it only when needed.
- **Change — `draftably report <file> --dry`** in `src/cli/main.ts`: prints the garbled source and
  the layout result.
- **Change — `scripts/prove-garble.ts`** (`pnpm prove:garble`): the probe from TASK-0133. It
  reports the exact-geometry rate, compile errors, and a leak check (no original word of 4 or
  more letters in a text slot of the output).

### Desired end state

- `tests/garble.test.ts` covers code keywords, table marks, timelines, legends, ids that collide
  with keywords, and case patterns.
- `pnpm prove:garble`: at least 97% exact, no compile errors and no leaks across tracked files.
- `draftably report examples/checkout.draft --dry` prints readable garbled text and "layout: same".

## Milestone 2: A report reaches the store

The first network step. It adds one dependency (D1 in the existing Worker) and one CLI send.

- **Change — migration `0006_reports.sql`**: `reports` (id, created, source, marks, note,
  version, layout `same|changed|original`, ip_hash, state `new|grouped|fixed|wontfix`, cause)
  and `causes` (id, title, issue_url, state).
- **Change — `POST /api/v1/reports`** in `packages/service/src/reports.ts`, read through
  `readBody` with the 256 KB cap. The source must compile. The daily cap is a D1 count of the
  address's reports in the last 24 hours (about 100), because the rate-limit binding counts only
  10- or 60-second windows. Store the IP hash the way `share.ts` does. Log nothing from the
  body.
- **Change — `draftably report <file> -m "…" --send`**: garble, check, and, if the layout
  changed, ask "The layout changed when we hid your text. Sorry. Send it as is, send the
  original text, or cancel?" Print "Thanks, sent." `DRAFTABLY_API` points it at `wrangler dev`.
- **Change — `REPORTS` setting** (off by default in `wrangler.jsonc` vars) and the boundary
  proof: anonymous POST, a body over the cap, a source that does not compile, the daily cap.

### Desired end state

- Against local `wrangler dev`, `draftably report examples/checkout.draft -m "crowded" --send`
  stores one garbled row.
- `pnpm prove:service-boundary` covers reports.
- After deploy, with `REPORTS` on, one live CLI send stores a row (`wrangler d1 execute`).

## Milestone 3: Byron sees reports, and an agent triages them

- **Change — admin access:** an `ADMIN_EMAILS` var. `sessionAccount` and `keyAccount` resolve
  the email; anyone else gets 403.
- **Change — `/account/reports`** (server HTML, like the account pages): a list by state and
  cause. A report page shows the drawn SVG (`draw.ts`) with its marks on top, the note, the
  version and the layout flag.
- **Change — MCP tools for admins:** `list_reports`, `get_report` (source, marks, note and a PNG
  with marks), `group_reports` (into a new or existing cause), `link_issue`, `set_state`.
- **Change — triage guide** in `skills/draftably/SKILL.md`: pull new reports, group them by
  cause, open one issue per cause with `gh`, then link it.

### Desired end state

- The boundary proof shows admin-only access (a non-admin key gets 403 from the tools and the
  page).
- With three seeded reports, an agent on local `/mcp` groups two into one cause and links an
  issue URL. The admin page shows the cause.

## Milestone 4: The /report page with marks

- **Change — site route `/report`** (`site/report/`): open from a drop or paste of a PNG, SVG or
  `.draft`, or from a URL fragment that holds the garbled source. `site/reopen.ts` also learns
  to read the pixel strip (`decodeStrip`), as `src/state/files.ts` does.
- **Change — garble in the page** and show "this is exactly what we receive". A changed layout
  opens the same apology dialog with the same choices.
- **Change — marks layer:** rectangle, arrow and text in diagram coordinates, then undo and
  delete. A note box, then Send, then "Thanks, sent."
- **Change — `draftably report <file>`** (no `--send`) opens the page with the garbled source in
  the fragment. The fragment never reaches a server.

### Desired end state

- A browser proof (`scripts/prove-site.mjs`) drops a stripped PNG, draws a rectangle, sends it to
  local `wrangler dev`, and checks that the POST body holds only garbled text. Screenshots go in
  the PR.

## Milestone 5: Report a problem in the editor

- **Change — a `report-problem` command** in `src/state/commands.ts`. It is on only while the
  session has no edits since it opened (`canUndo` is false and no save has happened). Its
  tooltip: "Reporting is only for the diagram as it was opened." It opens draftably.dev/report
  with the garbled source, from the site app and from `draftably open`.

### Desired end state

- A browser check shows the button on before an edit and grey with the tooltip after one.

## Cross-cutting verification

- The privacy rule holds at every entry point: a test per path asserts that the request body
  holds only garbled text unless the sender chose "send the original text".

## Retire this initiative

After milestone 5 lands, the same agent retires this initiative in a final stack layer:

- Durable docs: `docs/SERVICE.md` (endpoint, tables, MCP tools, limits), `docs/ARCHITECTURE.md`
  (`dsl/garble.ts`), a site docs page "Report a diagram" (what is hidden, and what the sender
  can choose), and `skills/draftably/SKILL.md` (`draftably report`, triage).
- Remove `docs/intent/diagram-feedback/` and add the closure record.

## Below the cut line

- Accounts required to send; CLI OAuth sign-in; notifying the sender.
- Moving shapes on /report to show the wanted layout.
- A report button on the playground.
- Automatic grouping by cause without an agent.
- Deleting old reports.
