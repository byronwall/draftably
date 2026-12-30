# Draftably in ChatGPT

## My read

A person who finds Draftably in ChatGPT should be able to describe a system and see the diagram in the conversation. Today Byron can already call the tools. He still has to click through to see images. That extra step interrupts every revision. The central test is whether the next diagram appears without an external image prompt after the user authorizes the tool.

The second goal is public discovery. A person outside Byron’s account should find Draftably by name and connect it without a server URL, an API key or developer mode. Byron wants to publish as an individual. A public listing identifies the publisher. It carries no promise of placement, automatic invocation or endorsement.

Both outcomes matter. A listing can succeed while the diagram stays hidden. A private demonstration can succeed while reviewers cannot sign in. The launch succeeds when a new user can complete the journey from the public listing and the operator can support that use.

## What matters most

- Keep the diagram visible while the user asks for changes. Let them inspect details and keep a useful copy.
- Keep account consent, credit use and publication understandable. A person who asks for a drawing has only asked for a drawing.
- Give the reviewer the same product a customer receives. Use synthetic examples throughout the review.
- Keep the current editor, command line, API and other MCP clients useful.

## The experience

Imagine a user asks for a checkout flow with a web client, an API and an order store. They see the drawing. They zoom in on the write to the store. They ask for a retry path and compare the new result with the original. The earlier message still shows the original drawing.

The user can save the finished result or continue editing in Draftably. Someone who pastes Mermaid should get the same experience. A user with a slide deck should see the page they requested. If the input fails, the reply should point to the offending line. If the service gives a partial drawing, preserve its warning.

Sharing has a different audience. Someone creating a public link needs to understand that a recipient can recover the source. This matters for architecture diagrams that contain internal names. It also matters for files that carry editable source.

## Boundaries

ChatGPT controls tool consent, downloads and navigation outside the conversation. Preserve those controls. Measure the image prompt separately from tool authorization. If a user declines an action, leave their diagram and account intact.

The service owns rendering and charges. A preview should match the file the user saves. Resizing a card, switching display modes or reopening a chat should never trigger another credit debit. A request to change the diagram may require a new render. Explain how many free credits a new render uses.

Public launch includes the details users rarely see. The published privacy notice must describe actual storage, deletion and third parties. Review access must work without access to Byron’s inbox. The listing must describe functions that work in the published version.

## Current reality that matters

Draftably already accepts authenticated tool calls. The default response contains PNG bytes and can include a URL that encodes the source. ChatGPT controls how it displays each part. The reported click alone cannot identify which part triggered the prompt.

Draftably has a browser viewer and a way to open editable source in the Editor. Reuse them where they protect the user’s result. The first experiment should establish whether ChatGPT can display the existing bytes directly. A complete editor in the conversation would add work before that question has an answer.

## Release decisions

Byron chose the current account sign-in and free monthly allowance. Keep only operational counts and error codes for routine MCP diagnostics. Plan removal of legacy payloads. A deliberate public share remains a separate action. Open an isolated local copy in the Editor.

Ship the free ChatGPT integration first. Then test a monthly subscription on draftably.dev for a private library with history across devices. Byron confirmed that he never enabled pack sales or sold packs. Keep creation equally useful on both plans. The [product proposal](shape-brief.md) compares the recurring jobs. Treat the earlier time estimate as preliminary. The provider test, historical data decision and review process control the schedule.

The [implementation plan](implementation-plan.md) separates local engineering from actions that use live accounts or change public data. A plan for publication does not authorize a deployment, data deletion, submission or release.

## What seems settled

The scope runs from first use through release. The viewer needs a real ChatGPT test before a directory application can claim inline display.

## Next step after confirmation

Reproduce the extra click with a synthetic diagram. Save the prompt text and identify the client before changing the response.
