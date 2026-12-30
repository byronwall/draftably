# Draftably in ChatGPT

**Outcome:** Find Draftably in ChatGPT, draw and revise a diagram, then keep an editable copy.

**Primary flow:** Connect → describe or paste → inspect → ask for changes → download or edit.

## Feature scope

```text
Draftably in ChatGPT
├── Planned additions
│   ├── Find and connect
│   │   ├── Public listing under an individual publisher
│   │   └── Account consent, visible credit terms and disconnect
│   ├── See the result in the conversation
│   │   ├── Draftably and Mermaid, including the selected page
│   │   ├── Fit, pan, zoom, reset and fullscreen where supported
│   │   └── Keyboard controls, touch, readable light and dark surroundings
│   ├── Keep or share the result
│   │   ├── Download the PNG or request an SVG explicitly
│   │   ├── Open a separate local scratch copy in the Editor
│   │   └── Create a public link only on request
│   └── Support the published integration
│       ├── Accurate privacy notice and deletion instructions
│       └── Repeatable review login, help contact and tested examples
├── After public launch on draftably.dev
│   ├── Explicit private save, list and reopen on a second device
│   └── Named diagrams, revision history, restore, export and delete
└── Evaluate in ChatGPT
    ├── Direct delivery of image bytes and large results
    └── File saving and editor links across desktop and mobile
```

## Behavior

| Situation                        | Expected result                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------- |
| Ordinary drawing                 | Show one preview. Avoid a second Markdown image or automatic share.                     |
| User changes the drawing         | Show the revision in its own response. Keep the original intact.                        |
| User zooms or expands            | Keep the same pixels and balance. Preserve page scroll outside the drawing.             |
| Invalid source or partial layout | Explain the error or show the warning beside the applicable drawing.                    |
| File includes source             | Tell the user before download. Explain who can read a shared link.                      |
| Image or viewer unavailable      | Offer the available attachment or source with an explanation. Never publish to recover. |
| Insufficient allowance           | Explain the limit and reset date. Keep validation available without a purchase prompt.  |

## Decisions and boundaries

**Appetite:** Deliver one reliable viewer and one reviewed integration. Keep editing in the existing Editor. Leave full authoring controls and automatic gallery storage for later.

**Key decision:** Start with the image the service already drew. A second layout pass could change the picture and requires another runtime. The viewer needs only a way to show and move that image. A plain attachment is the cheapest comparison and a useful fallback.

**Launch decisions.** Use existing sign-in and the free monthly grant. Pack sales never opened. Keep operational counts and error codes only. Plan historical cleanup separately. Open the Editor with source in the URL fragment. Anyone who receives the full address can read it. A private library save requires a separate action on draftably.dev.

**Boundary:** Keep authorization and explicit sharing prompts. A missing host feature can remove a control. If the widget fails, withdraw its association and keep the working tool response. Hold publication if ordinary viewing still requires an image click.

**First proof:** **Try:** Render the same small and large synthetic diagrams with the current response, an attachment alone and a minimal component. **Observe:** Record actual prompt wording, pixel output, network requests and balance changes in a fresh ChatGPT session. **Decide:** Choose the simplest path that displays one correct image without a remote image prompt. Require the component to pass before adding interactive controls. If neither path works, isolate host delivery before expanding scope.

## What makes a subscription worth renewing?

Scores estimate fit from 0 (none) to 10 (direct). Demand remains unmeasured.

| Paid offer                   | Free drawing stays useful  | Reason to renew                | Adds value beyond today’s free tools |
| ---------------------------- | -------------------------- | ------------------------------ | ------------------------------------ |
| More renders                 | 5 · heavy use costs more   | 4 · volume varies              | 2 · same output                      |
| Stable published diagrams    | 10 · snapshots stay free   | 9 · existing docs stay current | 9 · update one URL and roll back     |
| Private library with history | 10 · local files stay free | 8 · return across devices      | 7 · files and Git cover some users   |
| Review and approval          | 10 · creators keep exports | 7 · depends on repeat reviews  | 8 · feedback follows a revision      |

Extra renders fail the product requirement. Stable links serve publishers. A library serves solo authors.

[Current pricing](https://draftably.dev/pricing/) describes 1,000 free monthly credits. At current rates that covers 500 uncached PNGs or 1,000 uncached SVGs. Keep the same allowance across plans.

**Choice.** Test the private library first. [Today’s Editor](https://github.com/byronwall/draftably/blob/de8550d1c/site/docs/pages/saving.md) keeps ten recent scratch copies on one device. A subscriber can start on a phone, resume on a laptop and undo yesterday’s change. This also serves people who never publish.

**Price experiment.** Try $5 per month as a hypothesis. Ask users to recover a drawing on a second device. Look for return use and actual willingness to subscribe. Keep the price provisional until that test. Never import chat history or saved public links automatically.

[Intent](intent-brief.md) · [Implementation plan](implementation-plan.md)
