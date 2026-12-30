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

## Reviewer access

Keep the review login disabled until the reviewer needs it. The Worker serves `/auth/reviewer` only when the secret `REVIEW_TOKEN_HASH` contains a valid digest. The account is always `chatgpt-review@example.invalid`. Keep that reserved address out of `ADMIN_EMAILS`.

Generate a random 32-byte value in a password manager and encode it as 64 lowercase hexadecimal characters. Hash that exact text without a newline using SHA-256. Store the lowercase hex digest as the Worker secret. Put the original random password only in the private reviewer credentials field. Never use a human password.

Give the reviewer the sign-in URL and account above. Sign in before connecting Draftably in the same browser. Open the plugin and approve the ordinary OAuth consent page. Use sample data only. No email is necessary. A new reviewer account has the standard monthly grant.

For a repeat review, check the grant first. To rotate access, remove the secret, revoke grants and keys for only the reserved account, and end its sessions. Replacing the secret alone cannot revoke existing sessions. Restore access with a fresh secret and update the private review details. Verify that the old session, credentials and tokens fail before handoff.

Run `pnpm runtime:build` and `node scripts/prove-reviewer.ts` locally. The proof uses an ephemeral password and disposable databases.
