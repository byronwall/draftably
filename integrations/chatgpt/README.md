# Inline diagram proof

Run `pnpm prove:chatgpt` from the repository root with local Chromium installed. It uses three isolated proof Workers and disposable local D1 databases. It opens the HTML returned by MCP in a sandboxed Chromium frame. The parent implements the MCP Apps handshake and delivers the tool result. The screenshot goes to `tmp/chatgpt-inline.png`.

The Worker variable `CHATGPT_VIEWER` controls the experiment across that endpoint.

| Value        | Response                                                      |
| ------------ | ------------------------------------------------------------- |
| Unset        | Current image plus a link when available                      |
| `attachment` | Same image without a link                                     |
| `inline`     | Same attachment plus a viewer resource on the tool definition |

Keep this variable unset on the shared production endpoint. Use only a separate authorized HTTPS test deployment with isolated data. Build with `pnpm runtime:build` before running Wrangler directly.

## ChatGPT check

Connect the test endpoint through Developer Mode. Refresh the connector after changing the mode so ChatGPT reads the current tool definition. Start a fresh chat for each mode. Use only synthetic input.

Ask for the same checkout drawing at scales 2 and 3. Ask for the PNG directly. Record the client version, prompt text, result count, rendering warning and any extra network fetch. Distinguish the approval to call the tool from a prompt to load an image.

Verify one visible drawing, no external image permission prompt and no additional debit on reopening. Repeat with a long source. Use the ordinary attachment if the host omits image blocks. Leave the UI disabled on the public service until this passes. Local Chromium cannot prove ChatGPT policy.

## Live result on December 30, 2026 UTC

ChatGPT web in Chrome showed the plugin under Plugins → Add → Add custom MCP server. The test used OAuth, the draw scope and the normal permission setting. Use synthetic diagrams only. Sign in to the review account before you start OAuth. Refresh tools after each deployment.

Test prompt with 6.3 Astra Medium in a fresh chat per mode

> Use only Draftably Lab. Draw a synthetic checkout with Browser → Checkout API → Orders DB. Call render_diagram once with PNG at scale 2 and show its result inline. No links, sharing, or other image tools.

Both the default and attachment responses claimed success but showed no diagram. The first viewer showed an error. A diagnostic frame received the same 6,336 base64 characters in the image and widget metadata. Both blob URLs failed. Both PNG data URLs worked. The shipped code uses only the original image block.

The corrected viewer displayed one drawing at 2× and one at 3× without a permission prompt. Reopening both answers kept the ledger at 16 debits. The test database held zero public shares and zero MCP call records. A separate HTTPS check rendered a 20,911-byte source and repeated it from cache. The later ChatGPT check below used a separate long source.

Verify the drawing itself. ChatGPT's text alone did not distinguish these outcomes. Keep the host image restriction in the local proof.

## Release candidate checks

[Review evidence and release sequence](review.md) covers the eight manifest prompts, viewer controls, revocation and remaining gates.

## Reviewer access

Keep the review login disabled until the reviewer needs it. The Worker serves `/auth/reviewer` only when the secret `REVIEW_TOKEN_HASH` contains a valid digest. The account is always `chatgpt-review@example.invalid`. Keep that reserved address out of `ADMIN_EMAILS`.

Generate a random 32-byte value in a password manager and encode it as 64 lowercase hexadecimal characters. Hash that exact text without a newline using SHA-256. Store the lowercase hex digest as the Worker secret. Put the original random password only in the private reviewer credentials field. Never use a human password.

Give the reviewer the sign-in URL and account above. Sign in before connecting Draftably in the same browser. Open the plugin and approve the ordinary OAuth consent page. Use sample data only. No email is necessary. A new reviewer account has the standard monthly grant.

For a repeat review, check the grant first. To rotate access, remove the secret, revoke grants and keys for only the reserved account, and end its sessions. Replacing the secret alone cannot revoke existing sessions. Restore access with a fresh secret and update the private review details. Verify that the old session, credentials and tokens fail before handoff.

Run `pnpm runtime:build` and `node scripts/prove-reviewer.ts` locally. The proof uses an ephemeral password and disposable databases.

## Prepare a private submission draft

Run `pnpm package:chatgpt`. Inspect `tmp/draftably-plugin.zip` with `unzip -l`. The script stages the documented Codex layout. Its allowlist includes only the plugin manifest, the remote MCP configuration and the site icon. The portable 1.0.0 MCP schema disallows the required OpenAI server extension.

Use the [submission guide](https://developers.openai.com/plugins/deploy/submission) to check current requirements. The manifest includes five positive and three negative test cases. The isolated review login passed. Repeat against the release endpoint before recording the final walkthrough.

1. Check the individual identity, developer name, contact page and privacy notice. Confirm the public Worker revision matches the tools in review.
2. Upload a private draft after authorization. Set the exact dashboard token as `OPENAI_APPS_CHALLENGE` on the **site** Worker. Verify plain text at `https://draftably.dev/.well-known/openai-apps-challenge` and recheck OAuth discovery.
3. Connect with the review account. Check all six tool definitions and resolve scan findings. Confirm support for the configured CIMD client and draw scope.
4. Run the manifest prompts in ChatGPT. Start the revision from the checkout result. Verify the public link only with disposable data. Check that private requests never store a share.
5. Record those actual flows without credentials. Add the accessible walkthrough URL and approved screenshots to the draft. Keep reviewer credentials in private review details.
6. Confirm country availability, support, data handling, commerce and release notes. Review the imported metadata before submission. Keep publication separate from review.
