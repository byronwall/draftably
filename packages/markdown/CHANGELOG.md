# @draftably/markdown

## 0.6.0

### Minor Changes

- 60cc6fc: A viewer of a file with slides or panels has Previous and Next buttons, and takes a `page` attribute or prop. A Markdown `draft` fence takes `page="…"`, and warns when a static image shows only the first of several pages. Italic slide prose no longer replaces the regular face in a viewer.

### Patch Changes

- Updated dependencies [3334af4]
- Updated dependencies [6569390]
- Updated dependencies [fc61ae3]
- Updated dependencies [53469c8]
- Updated dependencies [f576c75]
- Updated dependencies [9aaf5ed]
- Updated dependencies [2c3575f]
- Updated dependencies [60cc6fc]
  - @draftably/runtime@0.19.0

## 0.5.8

### Patch Changes

- Updated dependencies [063fb8f]
- Updated dependencies [1a485d4]
- Updated dependencies [dcdff4b]
- Updated dependencies [fb9a5f1]
- Updated dependencies [ea11d54]
- Updated dependencies [018a45e]
- Updated dependencies [400a38c]
- Updated dependencies [21ab542]
- Updated dependencies [bbe2ec5]
- Updated dependencies [1cc50b1]
- Updated dependencies [665727d]
- Updated dependencies [c1d7a02]
- Updated dependencies [2cd0574]
- Updated dependencies [8d75cea]
- Updated dependencies [163dfe6]
- Updated dependencies [8d8d36d]
- Updated dependencies [788838a]
- Updated dependencies [4c3d349]
- Updated dependencies [0eeee53]
- Updated dependencies [363c9db]
- Updated dependencies [9f70e4f]
- Updated dependencies [c4c30f0]
- Updated dependencies [511a497]
- Updated dependencies [9ea29c9]
- Updated dependencies [7c08598]
- Updated dependencies [6ec99ac]
- Updated dependencies [c744b02]
- Updated dependencies [a588cf5]
- Updated dependencies [5c517f8]
- Updated dependencies [7835232]
- Updated dependencies [09c5816]
- Updated dependencies [106d4a1]
- Updated dependencies [03f38f7]
- Updated dependencies [4a211bd]
- Updated dependencies [4478704]
- Updated dependencies [65c281d]
- Updated dependencies [27a4545]
- Updated dependencies [9a85fb2]
- Updated dependencies [1da411e]
- Updated dependencies [54228e3]
- Updated dependencies [0f56e37]
- Updated dependencies [c92d398]
- Updated dependencies [36b05bd]
- Updated dependencies [18d8653]
- Updated dependencies [ca59b92]
- Updated dependencies [5025a9b]
- Updated dependencies [43493e8]
- Updated dependencies [9e8cd63]
- Updated dependencies [1d06cf9]
- Updated dependencies [f0ab950]
- Updated dependencies [9328731]
  - @draftably/runtime@0.18.0

## 0.5.7

### Patch Changes

- Updated dependencies [749dc8b]
  - @draftably/runtime@0.17.0

## 0.5.6

### Patch Changes

- Updated dependencies [c19e108]
- Updated dependencies [120c422]
- Updated dependencies [c06d35d]
- Updated dependencies [ab2fc04]
- Updated dependencies [4223cd8]
- Updated dependencies [069f98d]
- Updated dependencies [befb069]
- Updated dependencies [3523604]
- Updated dependencies [bdafbc2]
- Updated dependencies [7dd4e01]
- Updated dependencies [11bd73f]
- Updated dependencies [02aae77]
- Updated dependencies [e49376e]
- Updated dependencies [f99bf31]
- Updated dependencies [46aa460]
- Updated dependencies [2e1b450]
- Updated dependencies [9e31ef7]
- Updated dependencies [7efdfdf]
- Updated dependencies [cdb393a]
- Updated dependencies [d7a9652]
- Updated dependencies [f2b457e]
  - @draftably/runtime@0.16.0

## 0.5.5

### Patch Changes

- Updated dependencies [6a5160b]
- Updated dependencies [d6cc9a1]
- Updated dependencies [e046dfe]
- Updated dependencies [8bb7b9b]
  - @draftably/runtime@0.15.1

## 0.5.4

### Patch Changes

- Updated dependencies [617459e]
- Updated dependencies [7040799]
  - @draftably/runtime@0.15.0

## 0.5.3

### Patch Changes

- Updated dependencies [2a41e83]
- Updated dependencies [2a41e83]
- Updated dependencies [c962cb0]
- Updated dependencies [e1e1531]
- Updated dependencies [29dd359]
  - @draftably/runtime@0.14.0

## 0.5.2

### Patch Changes

- Updated dependencies [6d81934]
  - @draftably/runtime@0.13.0

## 0.5.1

### Patch Changes

- Updated dependencies [0cba7b6]
- Updated dependencies [67a7555]
- Updated dependencies [b15b2f1]
- Updated dependencies [7dfc0c4]
- Updated dependencies [91bbcf3]
- Updated dependencies [a2f2e89]
- Updated dependencies [fdd349a]
- Updated dependencies [fb2a61c]
- Updated dependencies [c5ff4ae]
  - @draftably/runtime@0.12.0

## 0.5.0

### Minor Changes

- 65ef4e3: The Mermaid importer reads frontmatter: `title` becomes the diagram title, `config.theme: dark` becomes `theme blueprint`, and other settings are ignored with a warning. Before, any frontmatter block was refused.

### Patch Changes

- Updated dependencies [2370558]
- Updated dependencies [21cbcff]
  - @draftably/runtime@0.11.1

## 0.4.0

### Minor Changes

- ae3414b: New releases use the Functional Source License, FSL-1.1-MIT, in place of MIT. You can use, change and redistribute the code for any purpose except a competing commercial product or service. Each release becomes MIT two years after its release date. Versions already on npm (0.10.0 and older) stay MIT.

### Patch Changes

- Updated dependencies [7b61ef4]
- Updated dependencies [7b61ef4]
- Updated dependencies [ae3414b]
  - @draftably/runtime@0.11.0

## 0.3.1

### Patch Changes

- Updated dependencies [25852bf]
- Updated dependencies [76fe166]
- Updated dependencies [bb96cfe]
- Updated dependencies [61825b7]
- Updated dependencies [7704141]
- Updated dependencies [86a9834]
- Updated dependencies [9e31121]
- Updated dependencies [dc93b3f]
  - @draftably/runtime@0.10.0

## 0.3.0

### Minor Changes

- 4073fa0: Add timelines: `layout <group> timeline` places nodes on a real date axis as rows in bands, with open, unknown-start and partial-step spans, milestone rules, a today rule, a generated legend and an optional zoom panel. A timeline sits beside ordinary boxes, and lines join its rows to them.

  Mermaid `gantt` charts and dated `timeline` charts now import as native timelines: `draftably import`, `draftably migrate` and the `@draftably/mermaid` drop-in keep Mermaid's computed dates and draw `after` dependencies as arrows.

### Patch Changes

- Updated dependencies [3f77d2b]
- Updated dependencies [caca35c]
- Updated dependencies [c34d585]
- Updated dependencies [6c536fe]
- Updated dependencies [b7f43ad]
- Updated dependencies [4073fa0]
- Updated dependencies [443cceb]
  - @draftably/runtime@0.9.0

## 0.2.6

### Patch Changes

- Updated dependencies [609b3d7]
- Updated dependencies [2821fb9]
- Updated dependencies [4703419]
- Updated dependencies [424d4f6]
- Updated dependencies [58f2712]
- Updated dependencies [dc74563]
- Updated dependencies [f7e76e2]
  - @draftably/runtime@0.8.0

## 0.2.5

### Patch Changes

- Updated dependencies [884a002]
- Updated dependencies [ad2c8a9]
- Updated dependencies [6a0cd1e]
- Updated dependencies [57965e9]
- Updated dependencies [43dd8ff]
  - @draftably/runtime@0.7.0

## 0.2.4

### Patch Changes

- Updated dependencies [df6625b]
  - @draftably/runtime@0.6.0

## 0.2.3

### Patch Changes

- Updated dependencies [10e1ade]
- Updated dependencies [7ac4e4c]
- Updated dependencies [d003c4b]
- Updated dependencies [db18254]
  - @draftably/runtime@0.5.0

## 0.2.2

### Patch Changes

- Updated dependencies [34c0845]
- Updated dependencies [f98d285]
- Updated dependencies [e539e30]
- Updated dependencies [c0f7e7c]
- Updated dependencies [7348833]
- Updated dependencies [0f0df75]
- Updated dependencies [54a5098]
- Updated dependencies [45923b9]
- Updated dependencies [65a875e]
- Updated dependencies [7af26f5]
- Updated dependencies [dd3ee13]
- Updated dependencies [bc0a6e5]
- Updated dependencies [acbd88f]
- Updated dependencies [e46dd29]
  - @draftably/runtime@0.4.0

## 0.2.1

### Patch Changes

- Updated dependencies [544be76]
- Updated dependencies [2f625b2]
- Updated dependencies [da6799e]
- Updated dependencies [dbf251a]
- Updated dependencies [f170a08]
- Updated dependencies [9260ac2]
- Updated dependencies [7259d8c]
- Updated dependencies [1ff30f9]
- Updated dependencies [e8754d1]
- Updated dependencies [3eba208]
- Updated dependencies [b4a84ab]
  - @draftably/runtime@0.3.0

## 0.2.0

### Minor Changes

- 98664eb: Add shared file assets and one-call Markdown rendering
- d8f89ef: Add an async markdown-it adapter and an opt-in viewer client entry. Static
  Markdown continues to render an accessible SVG image without client code.
- 3f04900: Add the shared Markdown core and async remark adapter for static SVG diagram assets.
- 4ad188c: New `mermaid: 'convert'` option for the remark and markdown-it adapters. A `mermaid` fence that holds a flowchart or sequence becomes the same static SVG image as a `draft` fence, with no Mermaid in the browser. Pie, gantt and every other Mermaid family stay code blocks for the site's Mermaid setup.

### Patch Changes

- fe01bb5: The guides for every package moved to draftably.dev/docs, and each package README now links there. The Emphasis states page draws each state live.
- Updated dependencies [3b77f78]
- Updated dependencies [fe01bb5]
- Updated dependencies [ba5f518]
- Updated dependencies [b05bb95]
- Updated dependencies [a0786b0]
- Updated dependencies [fdb759b]
  - @draftably/runtime@0.2.0
