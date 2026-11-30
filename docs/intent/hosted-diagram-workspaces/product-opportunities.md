# A workspace worth reopening

Imagine asking an agent, “Show me how checkout works and what changed when we added retries.” It returns one link. The overview opens first. Selecting Payments takes you to the relevant sequence. A reviewer can compare the retry path with the version from Friday. Next week, a different agent can find and update that same explanation from a fresh conversation.

Three additions make that experience possible. Each can be tested independently against the ordered-gallery proposal.

## 1. Compose a walkthrough in one operation

Give a workspace a title, an optional opening sentence and a designated starting diagram. Give each placement a short caption explaining why this view belongs here. Let a caller link an overview node to a detail diagram. The same source diagram might explain “where requests enter” in onboarding and “where retries begin” in an incident review. Keep captions and links on the placement so those explanations can differ.

Let REST and MCP accept the same compact manifest. An agent should be able to describe the arrangement in one request and receive the workspace URL, resolved diagram IDs and diagnostics. Example of a proposed authoring format:

```yaml
title: How checkout works
start: overview
views:
  - key: overview
    diagram: d_checkout
    caption: Follow an order from the gateway to fulfillment.
  - key: retries
    diagram: d_payment_retries
    caption: Inspect the retry after a payment timeout.
links:
  - from: { view: overview, node: payments }
    to: retries
    label: Follow a timed-out payment
```

Use stable view keys for repeat submissions, an expected workspace version for edits, and atomic validation before publishing changes. Return a compact manifest to MCP readers. Fetch full diagram source on demand. If a later revision removes an anchored node, identify the broken link by name and keep its destination accessible from the contents list.

**First proof.** Give a fresh agent two existing diagram IDs and a task. It should assemble the explanation in one write, retry without duplication and hand back one link. Give a human that link on a phone and ask where retries happen. Record the first click and whether the human needs the chat transcript. Compare with the same two diagrams in an ordered grid. Implement this slice first if the guided version improves navigation or explanation.

## 2. Find a diagram using the fragment you remember

People remember “the worker sends a receipt after the order event” more readily than the title an agent invented. Index parsed node labels, edge labels and endpoints alongside titles. Return a concrete reason for each match, such as “Worker → Email service · send receipt.” Selecting a result opens the relevant view with that edge in focus. MCP should return the same matched element IDs. Start with lexical matching and normalization. Measure misses before adding embeddings.

Automatic capture will also produce many similar drafts. Preserve every item while letting the gallery collapse revisions with known lineage. Show “8 revisions” with an expand action. Avoid guessing that two independently created diagrams belong to the same lineage. Support optional provenance, such as a PR URL or commit, so someone can start from the work that prompted the diagram.

**First proof.** Seed 50 diagrams, including same-title distractors and near-identical revisions. Give reviewers five retrieval tasks using remembered relationships and no titles. Compare title-only search with structural search. Proposed gate: the intended result appears in the top three for at least four tasks, and each displayed explanation points to a real element. Include one query whose words appear on unrelated edges to catch misleading matches.

## 3. Freeze the explanation someone actually reviewed

A living workspace belongs in project documentation. A PR needs a durable record of the workspace at review time. Introduce an explicit edition that pins diagram revisions, placement order, captions and links together. Later edits advance the live workspace. A reviewer reopening an edition sees the same evidence. Offer a comparison generated from stable IDs: “Added a retry edge,” “Moved the sequence before fulfillment,” or “Changed a caption.” Report ambiguous matches as such.

Start with two immutable manifests and a text change summary. Side-by-side images can follow. Publication is a separate permission decision; an edition initially inherits private account access. Make the historical guarantee explicit before adding public links or promising permanent retention.

**First proof.** Pin the checkout walkthrough, change the retry edge, rename a node and reorder two cards. Reopen the old edition and verify its diagram sources and layout manifest. Have a reviewer identify the behavior change from the comparison. This requires revision storage beyond the current latest-source plan.

## Where to invest after those proofs

| Candidate                 | What would justify building it                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coordinated comparison    | Two diagrams share element IDs and reviewers repeatedly lose their place switching between them. Test linked focus on a single payment path.            |
| Portable workspace bundle | A second account or local CLI needs to reproduce a whole explanation. Round-trip the manifest, sources and links with external IDs remapped.            |
| Saved searches            | Teams repeatedly gather the same cross-project set. Start with “diagrams mentioning Payments updated since Friday” and show why each matched.           |
| Guided presentation       | Readers use one workspace to teach a process. A next/previous path and deep link to the current view may meet the need without a separate slide editor. |

## Open decisions

1. **First use case.** A. Explain a system to a new reader (recommended first proof). B. Review a change. C. Recover earlier work. The choice determines whether composition, editions or search leads implementation.
2. **Who opens the first shared walkthrough?** A. Its signed-in owner (recommended for the proof). B. An invited reviewer. C. Anyone with a snapshot link. External readers bring publication, revocation and retention decisions forward.

Free text: name one real group of diagrams and the question a reader should answer from it.
