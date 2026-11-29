# Bounded diagnostic capture for MCP evaluations

- Origin: repo-reading-brief
- Edition: [November 29, 2026](https://chatgpt.com/space/page_0c5859e9da248191880ed8a6a0a90f98)
- Topic: `draftably.bounded-mcp-diagnostic-capture.v1`
- Status: research proposal; no deployment or retention change

## What changed

[#733](https://github.com/byronwall/draftably/pull/733) aligns MCP check warnings with the CLI. [#734](https://github.com/byronwall/draftably/pull/734) puts finished MCP calls in a D1 table so an evaluator can inspect arguments and replies. The request event and the call table have different contracts: the [observability notes](../../packages/service/docs/observability.md) say the wide event excludes caller source while the MCP table stores it. [The migration](../../packages/service/migrations/0005_mcp_calls.sql) defines the call table and a time index; the PR records no cleanup path. [The transcript reader](../../scripts/mcp-calls.ts) groups the stored calls for display. The [November 29 Cloudflare deployment log](https://github.com/byronwall/draftably/actions/runs/46221716379/job/141217675046) confirms the remote D1 migration applied at 03:45:07 UTC and reports upload of API Worker version `fd6e3185-3d98-4e30-ace1-d02b5556521d` at 03:45:26 UTC. This verifies the rollout steps, not the currently serving version, write success, row contents, or disclosure. No hosted call or production data is needed for this study.

## What to learn from Flight Recorder

[JDK Flight Recorder's configuration guide](https://docs.oracle.com/en/java/javase/21/jfapi/flight-recorder-configurations.html) separates an economical continuous event profile from more detailed profiling. [The JDK 21 diagnostic command guide](https://docs.oracle.com/en/java/javase/21/docs/specs/man/jcmd.html#commands-for-jcmd) documents age and size bounds for disk-backed collection and a point-in-time dump while collection continues. These are mature separations of capture detail, storage lifetime, and review scope. They do not imply Java's overhead, access controls, or retention semantics apply to D1.

## Compare three capture contracts

| Candidate                            | What survives                                                                                                                    | What it costs                                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A. Current transcript, bounded       | Full recorded arguments and the current reply representation, for an explicitly short window                                     | Best chance at retrospective fidelity; widest collection scope even if expiry works                             |
| B. Metadata only                     | Tool, schema/build version, trace-local correlation, result class, counts and sizes; controlled diagnostic enums where available | Lowest exposure and simplest baseline; cannot replay actual source or adjudicate every aesthetic result         |
| C. Metadata plus bounded eval detail | B by default, plus scoped rich detail for an explicitly enabled synthetic or consented evaluation                                | Can retain ground truth for intentional evaluations; no retrospective raw trace for an unarmed ordinary session |

Prefer evaluating C against B and the current behavior before specifying policy. Do not treat reply truncation, hashes, or suppression of image bytes as guarantees of content minimization. A diagnostic message or source-derived URL can carry meaningful content; start with an allowlist of metadata fields rather than a denylist of strings. Keep “not collected,” “truncated,” “not yet available,” and “expired” separate in exports. Establish what access and deletion can be verified for the working store, dumps, and any backup/restore mechanism separately. An eval export should not silently outlive the store's capture window. Live row removal, [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) recovery, and retention of downloaded transcripts are separate; verify each separately before making any production deletion claim.

## Small evaluation

Use only synthetic sessions in an isolated local evaluation, not production call records. Prepare eight cases: validator rejects syntax; validator returns a nonblocking warning and the agent continues; agent gets a warning then abandons the call chain; valid input renders the wrong visual emphasis; valid input can only be judged by inspecting the actual layout; one reply hits the current storage representation limit; interleaved independent sessions; one detailed trace that must become unavailable at expiry. Put a synthetic source-like marker in both arguments and diagnostic text to make unintended retention testable.

For the interleaving control, use distinct fixture sessions A and B with one synthetic account and identical client strings. Feed A1 at 00:00 UTC, B1 at 00:01, and A2 at 00:02. The current reader's adjacent-row, account, client, and ten-minute-gap heuristic would display one inferred section. Compare a receipt that labels its grouping as inferred with a receipt carrying fixture-local opaque session IDs. Score correct grouping separately from the presence of raw diagram source.

Randomize the order of blinded metadata-only and rich receipts. Have two readers classify the failure boundary and pick the next evidence to inspect. Record disagreements, unsafe confidence, and how often richer detail changes the diagnosis. Report bytes stored, write overhead under a representative local load, cleanup lag, and whether the markers appear in default exports. Exercise schema/build mismatches as “not comparable,” not as missing calls.

If metadata-only classifies the routine cases reliably and correctly requests detail for the positive controls, prefer C. If the minimum field set fails on a predictable problem, add one typed, non-content field at a time before widening raw capture. If expiry cannot be verified across exports and the operational storage paths, limit the experiment to local synthetic capture. Product implementation, migration, production test, and exact retention duration are separate decisions.
