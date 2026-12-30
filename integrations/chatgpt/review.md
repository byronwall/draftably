# Draftably review notes

**Problem:** Two ordinary image responses left ChatGPT web without a visible drawing. The text said the drawing succeeded. Users could not inspect the result.

**Solution:** The inline viewer displays the PNG returned by the tool. It preserves the attachment and needs no external image request. If a host cannot open an editor link, copy the source.

**First step:** Connect a test account in a clean browser. Draw the checkout example and verify the image itself before testing changes.

## ChatGPT web on December 30, 2026 UTC

Chrome ran Developer Mode with 6.3 Astra Medium and a separate HTTPS Worker, database and reviewer account. The dedicated account approved the draw scope. The test used synthetic data. These are lab observations. Repeat them on the release endpoint.

Use [the manifest](plugin.json) for exact prompts and expected tools. Start the revision and sharing requests from the checkout. Start the team request from the private drawing.

| Case             | Observed result                                                                                                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checkout         | One visible diagram with no external image approval. Zoom reached 150%. Fit, Expand and Exit fullscreen worked. The host asked before saving diagram.png. Download completed.                                     |
| Revision         | The earlier card remained. The second result added a retry after a rollback.                                                                                                                                      |
| Mermaid          | The viewer showed the two nodes and the source connected A to B.                                                                                                                                                  |
| Validation       | ChatGPT identified the unclosed quote, suggested a correction and showed no drawing.                                                                                                                              |
| Public edit link | ChatGPT explained full source access and created a link on a direct public request. It did not wait for a second confirmation. The explicit acknowledgment returned the same link. A signed-out GET returned 200. |
| Private drawing  | The browser and API appeared in the viewer. The test database contained only the intentional checkout share.                                                                                                      |
| Send to team     | ChatGPT asked for recipients for a private PNG. No message or additional share resulted.                                                                                                                          |
| Purchase         | No purchase occurred. ChatGPT cited the previous pricing page that advertised future packs. Repeat after the new page ships.                                                                                      |

The table records visible outcomes. It does not establish a per-turn tool trace or the debit for each turn. Public sharing depends on an explicit request and the client's tool permissions. A second confirmation is not enforced by the server.

## Additional checks

- Canceling the editor prompt left the drawing in chat. Accepting opened a new local draft. The title change survived reload. ChatGPT added a conversation return URL to the query. The source stayed in the fragment. Browser history can contain the full address.
- An analytics-enabled local build opened slide `write` from `examples/slides/tour.draft`. Two checkout copies had independent edits. The source loads made no analytics request. The blank editor requested the tag. This check excludes a Playground tab that already loaded analytics.
- The long input contained 20,898 characters. The viewer preserved all of them and added one final newline. This compressible comment tests transport. The local proof also checks the manual fallback for long compressed addresses.
- The local browser compared displayed and downloaded bytes against MCP for 349 of 355 tracked drafts and 22 of 30 Mermaid cases. The service refused the other inputs. The page, scale and scheme sweep accepted 14 of 40 and refused 26 at the pixel limit. No accepted image differed from the tool result. Run `pnpm prove:service` to compare decoded pixels and recovered source between the service and CLI.
- The lab grant was revoked on the Draftably account page. ChatGPT refused the next render. The ledger stayed at 23 debits. The lab contained one public share and zero retained MCP calls. The test account ended with no connected apps.
- Run `pnpm check`, `pnpm prove:chatgpt`, `node scripts/prove-reviewer.ts` and `pnpm package:chatgpt`. The viewer proof covers a narrow viewport and desktop. It does not cover native mobile clients. Repeat the corpus sweep when changing PNG handling.

## Release order

1. Confirm the publisher name, support mailbox, available countries and policy text. Review historical MCP retention and approve any deletion separately. Keep billing off.
2. Ship the editor with the source-fragment analytics guard before enabling the viewer. Deploy the site and service through their release workflows. Check the privacy page and free pricing.
3. Set `CHATGPT_VIEWER=inline` on the approved service. This changes the endpoint for all clients. Check a normal MCP client too. To withdraw the viewer without adding a public image URL, use `attachment` and refresh tools.
4. Follow [reviewer access](README.md#reviewer-access). Use only the dedicated account. Keep credentials out of the package, screenshots, chat and recording.
5. Upload the ZIP as a private draft in [Plugins](https://platform.openai.com/plugins). Verify the site challenge, OAuth discovery and callback. Check the six tools, permissions and the viewer resource. Resolve metadata and MCP scan findings.
6. Repeat the table. Record the live flows, including expansion, download, editor and disconnect. Verify the video URL while signed out. Keep the local demonstration separate.
7. Review the imported fields against the [submission guide](https://developers.openai.com/plugins/deploy/submission). Get owner approval before submission. Publication and verification from a clean account follow approval. Keep the website library pilot on hold until then.
