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
