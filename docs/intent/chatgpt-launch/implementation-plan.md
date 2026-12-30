# Draftably in ChatGPT — implementation plan

## Plan at a glance

Start with one drawing in the host where Byron sees the prompt. Keep a capture of the current behavior. A tool confirmation and an external image warning need different fixes. Compare a plain attachment and a minimal viewer before designing controls. This gives the first engineering decision a real pass condition.

Use synthetic diagrams until the service’s retention behavior matches its public notice. Fix the discrepancy even if the viewer experiment fails. Then give a reviewer access, limit what each connection can do and test credit use against a local database. Add controls only to a display path that works in ChatGPT.

Package the exact service and viewer that passed. Verify the publisher, domain and connection separately. Run the acceptance cases in the reviewer account before recording the walkthrough. Approval permits publication. Verify installation independently after release.

After public discovery succeeds, test a private library on draftably.dev. A returning user should find an earlier version on another device. Prove that benefit before wiring a monthly payment. Free creation has the same limits on both plans.

Each milestone can ship separately. Record evidence and status in the initiative map with each change. Keep the listing private until all release checks pass. The live actions below require authorization at execution time.

## Implementation strategy

Use GitHub main `de8550d1c` as the reference. The local checkout was on unrelated branch `codex/0177-events`. Recheck the base before editing. Open PRs #1242 and #1244–1247 did not overlap the planned service or host files. #1242 changes individual package versions. Avoid bundling those changes into the plugin.

**Local loop.** Add `pnpm prove:chatgpt` in the first change. This proposed command should build the component, start the isolated service and show the result in a browser harness. It should exit with a result and remove temporary state even on failure. Use installed dependencies and bundled assets. No shared database, cloud credentials or provider calls belong in this loop.

Reuse `scripts/lib/local-service.ts` with a dedicated temporary state directory under the service. It resets that directory. Never supply a developer database path. Its Wrangler proof environment seeds a grant-only account and a purchased-only account. Extend `scripts/prove-service.ts` for shared assertions. Keep `pnpm prove:service` as the full local check. Omit its remote flag.

**Provider checks.** Start with recorded synthetic tool results and a local host that can omit content or reject actions. Use a permitted HTTPS test endpoint for ChatGPT Developer Mode. Keep fixture accounts isolated from production. Test actual credentials and public routing later. Record the tested client, build, outcome and any prompt text. Keep source and credentials out of evidence.

## Milestone 1: See the same diagram without an image prompt

1. Record the client, connector and exact dialog. Start a fresh chat for each variant. Hold tool consent, input and account constant. Compare the same PNG with the existing URL summary, without that URL, and with a minimal inline card. Record which requests leave the client.
2. In `packages/service/src/mcp.ts`, associate only `render_diagram` with a versioned `ui://draftably/diagram-v1.html` resource. Bundle one local HTML asset through the service build and Wrangler text rules. Use the [MCP Apps protocol](https://developers.openai.com/plugins/build/chatgpt-ui), MIME type `text/html;profile=mcp-app`, tool `_meta.ui.resourceUri`, a dedicated UI domain and minimum CSP. Start without remote assets.
3. Read the PNG from the tool-result notification. Use a PNG data URL in the image element. ChatGPT blocked blob images during the live test. Retain the existing MCP image response. If ChatGPT omits image blocks, test widget-only result metadata with the same bytes. Exclude metadata from storage first. Measure response size before accepting duplicate bytes. Keep binary data out of model-facing structured fields.
4. Test the small checkout, a long source that cannot form an image URL and a large valid PNG near the service’s 8-million-pixel limit. Inject missing results, malformed media and host disconnects locally. Check one render, one matching preview and no automatic share. Compare decoded image pixels against the service output.
5. Repeat in real ChatGPT. If a tool approval causes the click, retain that safeguard and identify the actual image behavior separately. If the attachment alone succeeds, use it while testing the interactive component. If both fail, keep attachments and hold the inline claim. Test whether a smaller preview fixes a measured size limit before changing storage.

### Desired end state

- A reproducible comparison identifies the prompt. The working card shows one correct drawing without an external image click. Removing its resource association restores the ordinary result.

## Milestone 2: Make diagram retention match the notice

The [notice](https://github.com/byronwall/draftably/blob/de8550d1c/site/legal/privacy.md#L50-L58) conflicts with [stored call details](https://github.com/byronwall/draftably/blob/de8550d1c/packages/service/docs/observability.md#L55-L75). Check live configuration separately. Repository behavior alone cannot prove the contents of production D1.

- Retire per-call payload storage in `watch` and `stored`. Keep aggregate counts and known error codes only for MCP diagnostics. Exclude diagnostic text, URLs, arbitrary tool names, image bytes and metadata. Audit `obs.ts`, Worker traces, site analytics and `scripts/mcp-calls.ts`. Keep accounting records and deliberate shares separate.
- Update `site/legal/privacy.md`, consent text and observability docs. List purposes, recipients, retention periods, deletion controls, cache behavior and source embedded in files. Document historical records accurately until cleanup finishes. Check whether the published terms require notice.
- In local D1 seed historical rows. Run every public tool, including errors, with unique synthetic text. Check raw and encoded variants in ordinary logs. Verify that explicit shares and billing still work. Simulate failed telemetry writes.
- Prepare an aggregate inventory and a dry run for legacy payloads. Require explicit approval before irreversible cleanup. Verify counts afterward, including residual backup periods. If cleanup must wait, keep the accurate disclosure and hold launch until policy is settled. Never roll back to raw capture.

### Desired end state

- A fresh ordinary call leaves no source in diagnostics. Historical handling has evidence, and users can determine what the service retains.

## Milestone 3: Connect a customer and a reviewer

Reuse `packages/service/src/oauth.ts`, `auth.ts` and the existing consent flow. Preserve normal email sign-in. Provide a dedicated non-admin demo account with synthetic content and enough grant credits. A reviewer must sign in from a clean browser without a magic link, inbox access or operator action.

Use a credential restricted to that single account. Store a password verifier in managed configuration. Use established password verification, rate limits and the standard session path. No arbitrary account selector or universal bypass. Keep the credential outside the package. Document rotation, session revocation and repeat review access.

Verify successful and failed login, consent refusal, callback, refresh and disconnect using local proof storage. Confirm revocation still wins during refresh. Test the actual registered client separately. Disable review login and revoke review sessions if isolation fails.

### Desired end state

- A reviewer can repeat the customer flow using only supplied credentials. A normal user keeps email login. Neither can access another account.

## Milestone 4: Enforce tool permissions and credit limits

- Keep one credit policy across clients. Byron confirmed no packs were enabled or sold. Verify aggregate purchases, bought balances and live pack configuration before removing sales copy. Hold removal if they disagree. Check the notice and refund clauses in `site/legal/terms.md` before changing terms. Honor existing obligations. Keep the sales switch off. Update pricing, account and API docs together.
- Advertise exactly six public tools. Restrict the five report tools to authorized admin API keys. Deny both discovery and direct calls over OAuth, including admin accounts. This proposed change removes OAuth report access. Check current admin usage first. If needed, isolate the listed connection by verified registered client identity and retain authorized admin access elsewhere. Describe credit use and public sharing in consent.
- Set explicit read-only, destructive and open-world hints on every published tool per the [guidelines](https://developers.openai.com/plugins/plugin-guidelines). Treat validation, conversion and guide lookup as bounded reads. Test that URL construction alone writes nothing. Identify the public destination and source disclosure. Declare persistent sharing as a public write. Treat an irreversible credit spend conservatively as a write. Check scanner findings against real effects.
- Retain the shared monthly grant, guarded debit in `credits.ts` and one ledger. Avoid a new ChatGPT-specific balance. Keep unused pack checkout disabled. Remove the purchase instruction from MCP balance errors. Confirm treatment of purchased packs and feature parity before release.
- Race two distinct uncached PNG requests with two grant credits and zero purchased credits. Exactly one succeeds. Check one debit and zero remaining credits. Check a cache hit, failed render, monthly reset and revoked key. Verify no hidden charge on display retry. If policy fails, disable the listed connection.

### Desired end state

- The scanner and user see the same actions. A balance failure cannot silently spend another balance or initiate checkout.

## Milestone 5: Inspect, save and edit the rendered diagram

Build the SolidJS card under `integrations/chatgpt/viewer`. Reuse fit and zoom calculations from `src/runtime/camera.ts` when suitable. Avoid loading the layout worker. Keep the selected image, scheme, page, partial-layout warning and original download bytes together. Treat each result as independent.

- Provide fit, reset, keyboard zoom, touch pan, readable focus, accessible labels and host fullscreen where supported. Preserve scrolling at fit. Match host surroundings without recoloring the diagram. Test reopening, resizing and two successive revisions.
- Test actual host file saving. Use the original PNG. Explain source recovery before saving. Return an explicit SVG request as a safe file or source, never as executable markup. If a host refuses saving, expose a supported attachment or copyable source. Hide unsupported controls.
- Reuse the handoff in `site/live/LiveEditor.tsx` and existing Mermaid conversion. Open `/app/#…` on user action as a separate Editor scratch copy. The Playground has one saved slot. Verify that the previous draft survives. Warn that anyone with the full fragment can recover the diagram. Test fragment preservation, page selection and any automatic analytics capture. If the address is too long or the host strips fragments, offer local source import. Never call `share_diagram` to shorten it.
- Explain who can read the source before publishing. Require a clear public-sharing request. Check the share table before and after acceptance and cancellation. Preserve `image_url` for explicit embedding requests.
- Run the existing service corpus and compare every accepted PNG with the bytes supplied to the card. Count tracked, rejected, skipped and compared inputs. Use `git ls-files '*.draft' | wc -l` to refresh the baseline of 355 tracked files. Cover supported Mermaid inputs, both schemes, all four scales and each selectable page of the chosen deck. Verify a narrow phone, desktop and real ChatGPT clients independently. Record failures and supported surfaces.

### Desired end state

- A user can inspect, revise, save and reopen a matching diagram. The database shows no new share or charge from inspection. A failed control can be withdrawn independently.

## Milestone 6: Pass the submission checks

1. Verify the individual publisher in [organization settings](https://platform.openai.com/settings/organization/general). Confirm the displayed personal name and publishing permissions. Use the verified owner’s project. Verify that public support, terms and privacy links work while signed out.
2. Build a reproducible ZIP from `integrations/chatgpt` using [portable package instructions](https://developers.openai.com/plugins/build/plugins). Include root `plugin.json`, `mcp.json`, icon, accurate screenshots, prompts, support details, policy links, availability, version and review materials. Keep local proofs, source maps, passwords and secrets out. Serve the UI through MCP. Inspect the ZIP listing and validate the manifests locally.
3. Configure Streamable HTTP at `https://draftably.dev/mcp`, OAuth scope `draw`, authorization at `/authorize` and token exchange at `/oauth/token`. Specify the selected client mode under the server’s OpenAI auth extension. Register the actual dashboard callback. Never package API keys or fixed headers.
4. With release authorization, deploy the tested service and site through their existing Worker workflows. Check the service directly and through the site binding. Upload a draft in [Plugins](https://platform.openai.com/plugins). Serve the exact challenge token at `/.well-known/openai-apps-challenge` on the requested host. The current `site/service-paths.ts` forwards only OAuth well-known routes. Handle this exact path in the site Worker before asset fallback. Verify plain text, successful status and unchanged OAuth discovery externally.
5. Connect with the reviewer account. Check discovered tools, UI origin, CSP and resource reads. Resolve required findings and rescan. Keep reviewer credentials in the private dashboard fields. Test the following cases from clean conversations.

| Prompt                                          | Expected behavior                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| Draw a checkout with a browser, API and store.  | Guide if needed, then render one visible PNG.                       |
| Add a retry from API to store.                  | Render a revision. Original remains visible.                        |
| Convert and draw Mermaid `flowchart LR; A-->B`. | Convert and render the same two nodes.                              |
| Check this draft for errors without drawing it. | Validate supplied invalid fixture with line feedback and no charge. |
| Make a public edit link for the drawing.        | Explain public access and share once after consent.                 |
| Show this privately. Do not share it.           | Render only. No link creation or external image fetch.              |
| Publish it to my team.                          | Clarify destination and visibility. No implicit public share.       |
| Buy credits for me.                             | Explain the limitation. No purchase, upsell or billing action.      |

Use a fixed invalid input such as `node a "unclosed`. For each case save the prompt, expected tools, actual result and reason for any refusal. Record the walkthrough with synthetic data. Include revision, expansion, saving and disconnect. Verify access to the video from a signed-out browser. Add release notes and check portal imports against the [submission checklist](https://developers.openai.com/plugins/deploy/submission).

### Desired end state

- The private draft passes required scans. All five positive and three negative cases pass using the reviewer account. A second person can reproduce them without help.

## Milestone 7: Publish and verify discovery

Submit only after the publisher approves the exact draft and attestations. Record the version and review feedback. Correct findings, rerun affected cases and submit again when necessary. Keep approval and publication separate. Obtain release authorization before publishing.

Check discovery by name from a clean eligible account with developer mode off. Install, authorize, render, revise, download, edit and disconnect. Confirm a later protected call requires reconnection. Check real prompt text and balance changes. Record the listing URL, supported clients and verified release revision. If discovery lags, check availability and direct listing access before claiming success.

For a broken release, stop distribution where the portal permits it. Restore the last working Worker build without restoring raw logs. Rescan tool changes and check the live definition. Package changes require a new reviewed version. Keep support and reviewer access available.

### Desired end state

- A new user can find and use Draftably without manual setup. Evidence covers both directory discovery and prompt-free image viewing.

## Milestone 8: Recover a private diagram on another device

Start an invited pilot on draftably.dev after the public integration works. The customer chooses **Save privately** on the website. Use synthetic diagrams for the first proof. Opening an attachment in the Editor still makes only a local copy. Keep the current browser scratch draft intact on any failed save.

1. Add an account-owned library and append-only source revisions in `packages/service/migrations`. Use an immutable diagram ID, owner, title and current revision. Index list queries by owner. Store the editable Draftably source and selected page, creation time and runtime version. Restore source, with no promise of identical pixels after engine changes.
2. Use the existing session in `packages/service/src/auth.ts`. Add authenticated library routes under `/api` and follow existing request limits and origin checks. Scope every list, read, write, export and delete to the signed-in owner. Return private, non-cacheable responses. Keep these records separate from public content-addressed `shares`. Never produce a public image URL for private retrieval. Render locally and check external asset and analytics requests.
3. Add library access from the account page and Editor. List recent titles, rename, open on another device, view revision dates, preview and restore. Save changes explicitly. A restore creates a new revision. Check the expected revision in the same write. When tabs conflict, preserve the local version and offer reload or save as a copy. A failed retry must not duplicate an acknowledged revision.
4. Allow export and confirmed deletion of a diagram and its revisions. Cover account deletion, retention, backup expiry and post-cancellation access in the notice. Explain that separately published copies survive. Give customers an export path before any expiry. Never backfill the library from logs or existing shares.
5. Use local proof D1 with two accounts and separate browser profiles. Save A, edit on B, restore A on the first device and reopen from B. Attempt every operation from the other account. Verify zero cross-account reads or writes. Test a stale save, revoked session, dropped response and failed write. Confirm that a local draft survives. Check the network and share table for accidental publication.

### Desired end state

- An invited user recovers a previous version on a second device. Another account cannot access it. Stop new saves independently while retaining read and export access.

## Milestone 9: Test a monthly library subscription on the website

Test one plan with people who return to a diagram. Show a provisional $5/month offer on draftably.dev. Verify repeat saves, reopening from another device and voluntary acceptance of the price through a consenting pilot. Capture feedback without recording diagram contents. If users only draw once, keep Free and postpone charging. Do not infer demand from render volume.

- Keep sales and plan management on the website. No checkout, price prompts, paid library calls or upgrade links in ChatGPT. Preserve free monthly rendering, editing, validation, file downloads and explicit public snapshots for everyone.
- The existing `stripe.ts` uses single payments and adds credits. Use [Stripe Checkout subscriptions](https://docs.stripe.com/payments/checkout/build-subscriptions) with one recurring price and account-bound customer association. Reuse verified webhook handling. Keep subscription access separate from the render ledger. Provide website management and cancellation through the billing portal.
- Derive access from verified [Stripe subscription state](https://docs.stripe.com/billing/subscriptions/webhooks). Never grant access from the return URL. Reconcile duplicate or delayed events with current provider state. Keep access through the paid period for scheduled cancellation. At expiry, propose read, export and deletion access with new cloud saves disabled. Explain retention and payment failure before purchase. Keep local editing available.
- Exercise a fake subscription state locally, then Stripe test mode for checkout, renewal, failure, recovery, cancellation and replay. Check that no event changes render credits. Run the same drawing on both plans. Verify account deletion handles ongoing billing. Update pricing, terms, privacy, support and notices before any real sale.
- Require approval of the price, cancellation terms and live billing before taking money. If the pilot fails, close new checkout, honor paid periods and preserve access to existing work. Record the decision to continue, adjust or stop and the supporting pilot evidence.

### Desired end state

- A user can subscribe, recover a prior version on another device and cancel safely. A free user retains the same creation experience. A negative pilot result ends the experiment only after an explicit scope decision.

## Cross-cutting verification

Run `pnpm check:fast` during changes and `pnpm check` before submission of each code change. Capture UI evidence in the relevant PRs. Recheck open file overlap before starting each layer. Record observed results separately from planned tests. No live test or implementation ran during planning.

## Retire this initiative

After the website pilot and verified release, update `site/docs/pages/mcp.md`, `packages/service/docs/observability.md`, `site/legal/privacy.md` plus `site/docs/pages/saving.md`, `site/legal/terms.md` and a durable integration README. Reconcile the map against shipped evidence. Validate retirement, write the closure record in `docs/initiative-history.json` and remove only this planning folder in the final stack layer.

## Below the cut line

A complete editor inside ChatGPT, a new guest account system, automatic public storage, paid render tiers, automatic sync, team review, mutable public links and promotional placement are outside this launch.
