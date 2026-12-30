# draftably

## 0.32.1

### Patch Changes

- f782d44: The editor keeps separate local edits when you open two independent copies of the same diagram. Reopen the same copy to recover its unsaved edits in that browser.

## 0.32.0

### Minor Changes

- 54e593f: A new theme, bare, draws icons and words with no boxes, on quiet lines. Boxes and pills fit their words, so a diagram takes much less room, and a color still draws its box or its arrowhead. It follows a dark page. Its two new parts are settings for any theme: boxes=none and line-ends=none.

  A line that leaves a service icon downward now starts a little lower, clear of the name.

- e0b83c9: `lines=curved` on the `theme` line draws connections with wide curves in place of square corners, in any theme. The routes, boxes and labels stay where they are, and a curve opens only as far as the boxes, labels and other lines around it allow.
- 98575ed: PNG exports keep their source on X. An opaque PNG now has at most 256 colors and holds the source in its color profile, so a picture saved from X can open again, and the file is about 60% smaller. A transparent PNG, or a slide with a photo, stays full color. The `--for-posting` option, **PNG to post** and **For posting** are gone: every export does this. A slide's pixel strip now sits on the slide's own background; before, it was a thin see-through band.
- 6aebef3: A drawing can show levels without boxes. `size=large` and `size=small` set the size of a node's icon and words, `shape=dot` with `count=N` draws N small dots, and `icon=` on an edge draws an icon before its label. `stagger=on` on an `engine=tree` layout drops every other child of a wide family one row, so a tree that reads down is narrower.
- cba6d4c: A line whose `from=` or `to=` side has no clear path now uses another side there and keeps its other end, instead of drawing dashed and red through its boxes. `check` names the line (`side-ignored`), and also reports any line that still has no clear path (`edge-blocked`).
- 614b2e8: A new theme, shelves, draws icons and words on pale panels, one panel per group, with no outlines. Its two new parts are settings for any theme: group-line=none, and spacing=tight for smaller default gaps and less padding in a group. The bare theme uses tight spacing too.
- ca143af: Changing `direction=` in the text after a drag now draws the clean layout. Before, the positions saved around the drag held the boxes in the old row or column, and `check` reported nothing. Each position a drag saves now ends in `when=down` or `when=right`, and it holds only while its layout reads that way. An ignored line is named in a note, the next drag replaces it, and `format --drop-stale` removes it. A line without `when=`, which includes every drag saved by an earlier version, holds in either direction as before.
- fd45d7f: `draftably vary` now places boxes too. It tries a reading direction for one group and `near` lines between connected boxes, and adds them up while the lines get shorter and straighter. It recommends a change only when it is clearly better, so more files keep the layout they have.

### Patch Changes

- 65df833: **Release all** in the editor now resets a hand arrangement completely. It removes box sizes, group `min-width` and `min-height`, line sides (`from=`, `to=`) and `align` lines along with the positions (and a group's `flow` or `column` line that held only a size), so the diagram goes back to automatic layout. It says what it removed, one Undo restores it, and it is offered when only sizes or sides are left.
- 36b5fce: Tail marks (`tail=arrow`, crow's feet and the rest) now point the right way in PNG output.
- bae5b02: Two lines that go there and back between two boxes no longer cross when one box is dragged to the side. The router now moves both lines together, so each one turns on its own corner. `check` no longer warns about the sides of such a pair.
- ead8faf: `draftably vary` is faster, and recommends the same layouts. It does not route a move whose boxes are too close together. The compiler also reuses a layout that the engine has already worked out for the same input.

## 0.31.0

### Minor Changes

- c49d025: Dark cards: `theme cards canvas="#0B0B0F"` now draws dark cards and frames with pale text. Any light theme with a dark `canvas=` does the same. Before, the boxes stayed white on the dark page. No box moves.
- 552a2f3: Vendor icons draw on draftably.dev. A diagram that names an icon from any Iconify set, such as `icon=logos:aws-s3` or `icon=k8s:pod`, now shows it in the Playground and the hosted Editor. The browser asks Iconify for those icons by name. The CLI and `draftably open` still read installed sets only and fetch nothing.
- 6a17f3e: Use your own SVG files as icons: `icon=./icons/alb.svg` works on nodes, groups and legend entries. An exported SVG, PNG or PDF carries the drawing in its source as an `icon` line, so the picture opens again with its icons on a machine that has none of the files. draftably refuses an SVG with a script, an event attribute or a link to another file.
- bc08cb1: Post a diagram on X and people can open it. `inspect --png --for-posting`, **PNG to post** in the Playground and **For posting** in the editor's export dialog write a PNG of at most 256 colors with the source in its color profile. X keeps both, so a picture saved from the post opens again. The picture has no visible band.

  The site, the editor and the CLI now open `.jpg` and `.webp` pictures that carry their source.

- 4705f22: A slide or page can be exported for posting too. It keeps its page size, and the picture opens again after someone saves it from X.
- 0c8cda6: Service icons for cloud diagrams: `shape=text icon-pos=top` draws an icon with its name under it, and lines now meet the icon. Before, they stopped at a wide invisible box around it. The node is as wide as its name, so a file that already uses this pair is laid out closer together.

### Patch Changes

- 049b4c7: Drop a file anywhere in the web Editor to open it. A diagram or an exported picture dropped on the start screen or a side panel now opens. Before, the browser left the Editor to show the file.

  Color icons in the Editor match the exported picture. Before, the Editor drew a dark outline over them.

- 9dfbfeb: A folded group that holds other groups now makes room for the lines that run back to its second row. Before, some of those lines had no clear path and drew as red dashes through the group's title. It showed most with `group-title=border` and the themes that use it.

## 0.30.0

### Minor Changes

- f9e8400: A new theme, cards, draws compact left-aligned cards with icon tiles, boxed line labels, dashed group frames with the title on the frame, and a dotted page. Each part is also a setting for any theme on the theme line: icon-style=tile, title-align=left, edge-labels=pill, group-line=dashed, group-title=border, grid=dots and detail-font=. The Appearance menu in the editor lists them.

### Patch Changes

- 910a318: The outline of a drag in a row, a column or swim lanes now comes from the layout of the file that the drop saves. It is in the right place when a connection has a label. Boxes dragged from two rows show an outline in each row they reorder. A swim lane dropped on another lane takes a place beside it, and no longer goes into it.
- 2686e5c: `pdf` and `pptx` read the source in a PNG, SVG or PDF that draftably exported. Before, they stopped with a quote error.
- 809da9a: A container that you collapse or expand while a layout pass runs on a file keeps that state when the pass ends.
- 7d7900d: A label beside an upright line now gets room across the flow. When labels on upright two-way links stood far from their lines, the layout moves the columns apart so each label sits on its own line.
- 2583c57: The outline of a drag in a row or column is now the room the saved boxes take. Two boxes with another box between them are outlined side by side, and a tall box is outlined at the top of its row. A small move in a row whose `order` line lists only some boxes no longer rewrites that line. A pinned box and a free box from two rows stay together. A collapsed soft group and a box can be dropped between two pins. A swim lane dragged out of the line no longer adds position lines to the file.
- f912bc1: `draftably pptx` runs faster. The picture of a slide's own marks, such as its footer, now covers only what it draws, not the whole slide. A slide with no marks gets no such picture.

## 0.29.1

### Patch Changes

- 8f5a004: A layout of a drawing with a collapsed group now lines its neighbors up with the group's card. A group around it grows only to fit what it shows. Before, both followed the hidden contents. In the editor, a group that you expand also makes the groups around it grow when it does not fit.

## 0.29.0

### Minor Changes

- 5eff31d: Check whether one slide fits and inspect verified alternatives with `inspect --try-layouts`. The command never edits the draft.
- a283c8c: Use `inspect --max-pages` to locate the first block beyond a document's page budget and inspect every panel and table row.
- 9938cff: Measure the smallest exported text by role at a requested display width with `inspect --at-width`.
- 66d119b: `inspect` on a slide now exits 1 and lists `errors` in its JSON when `check` rejects that slide, for example when it fails `config fit=strict`. It exited 0 before, so a script that reads the exit code can now fail. `--svg`, `--png` and `--clipboard` still write the drawing and exit 0, with the error on stderr.

### Patch Changes

- c4b1bbe: Export the whole diagram by default when one object is selected. The last shape or line you draw stays selected, so Export PNG showed only that piece. With two or more objects selected, Only the selection is still on.
- 8a4e842: Make the first diagram easier to start: a click in the middle of an empty canvas places the shape, the picked tool keeps its icon, a new diagram asks first only when there is work to replace, and a diagram from the Playground is called a draft, not an example.
- 3ff6b13: The editor's panels, menus and start screen show less: section labels are in sentence case, a file's age shows only when it changed after you opened the page, and the version is in the Help menu.
- 813870b: Say how to write a connection when a line uses a bare arrow. `Browser -> API`, an edge without an id, and an unknown node now each show the line to write.
- b9c39aa: Fix `inspect --clipboard` drawing a blank area for a WebP image, and `pptx` writing an empty file for a diagram.
- 66cdd22: The label of a short dashed line that leaves a group now sits beside the line. Before, it covered the group's frame and the start of the line.
- 6858b89: A drag in a row or column now saves what its preview showed. A collapsed group between two pinned boxes is refused or saved the same way in both. A pinned box and a free box dragged together keep their distance. A dragged pair lands in the slot the preview drew, and a drag that keeps the order shows no slot. In swim lanes, a pinned lane can be dragged to a new place, and a drag that does not pass another lane saves nothing.
- 79c1b16: The Connect button waits for both shapes. It used to start from the selected shape, so the first connection after drawing a box pointed backwards. The C key still starts from the selection.
- 2ff870c: `fit=` no longer picks a drawing more than twice as large as another one with nearly the same shape. A 19-box graph with `fit: "wide"` went from 4426×2102 with 10 blocked lines to 2170×1194 with none.
- 47919ea: The draftably skill now requires a legend on every diagram where color carries meaning. It says so at the start, when the file is written and when each export is checked, and it shows a complete example.

## 0.28.0

### Minor Changes

- efe4903: Edit unit grids, capacity, occupants and waiting counts in the file inspector.
- 18a9e11: Show counted objects, occupancy and waiting items in native diagrams.
- cecf173: Explain icons and embedded pictures with labeled entries in a diagram key.

### Patch Changes

- 4f0c348: Releasing the frame's edge no longer writes over a frame width another editor saved during the drag.
- 2ebe4ae: Escape during a frame edge drag now puts the width back, and a plain click on the edge no longer clears a saved width.
- 5e182a7: Wrap titles to the current frame during resize and keep the same lines in comparison exports.
- d3b53ad: Escape drops a picked slide block even while a heading save redraws.
- 5d8da82: The editor's save, reload and conflict state now runs on one state machine; nothing changes on screen.
- f923889: A print panel's diagram that is too large for its panel draws smaller to stay inside it, and check says the label size it draws at
- b69d296: Changing the whole diagram's layout type or direction keeps the nudges and other refinements inside a nested group that has its own layout line.
- 7922d56: Keep exact position works in a diagram file again, and never saves into another file opened after the drop
- 7f8420b: The Editor opens a .draft file, and pasted draftably source (a diagram or a deck) opens as a diagram instead of a list of shape titles
- a4cca38: A continued slide's key lists, on each part, only the colored lines that part draws
- 78ac91a: Duplicate or Paste while another editor's change is still drawing now lands on that change and selects the copy.
- 29718cf: compare and vary refuse slide and page files with their own message; inspect --clipboard copies a deck's slide or page; the render-markdown Action takes page= and warns when a fence draws only the first of several pages
- f3a11f1: Two editors with the same text no longer change each other's icons, folded groups or lanes when one redraws.
- ea310ef: check prints a crowded-view fix only when its slides fit at slide type; when none fits, it says so
- 6ac8685: An open Code or label draft no longer saves onto a different object that took its object's id after the file removed it.
- 55227b6: A line's label gets room where the drawing left none: the layout now measures labels on the routed drawing, moves a crossed or stranded label to a clear spot beside its line, and widens only the gap of a label that still has none.
- d4c1db6: A file edit that is not on disk is always kept: an empty held edit can be saved, Source text with an error blocks leaving the file, Back over a held edit keeps the file's address, and closing the page asks first.
- a189ccc: An Arrange setting the language refuses, such as Columns=2 on cells with a marker, now says why instead of doing nothing.
- d7d4d81: A file whose first source has an error opens with nothing drawn and the error named, instead of the previous diagram; an edit on the canvas while the source has an error is put back
- 2426b3c: Learn how to draw checkout capacity, boarding queues and release checks with six unit chart examples.
- bbebc9a: A timeline row deleted while the last edit still compiles leaves the drawing at once, with its bar, title and links.
- 296fb66: Editor copies of a diagram keep IDs such as **proto** and constructor as plain keys, as a loaded file does.
- e4e8c4c: Add legend row with a colored line selected adds a line row in that line's color.
- 2581784: A save in one editor tab now reaches every other tab open on the same file, and never echoes back to the tab that saved
- ccc4429: Holding Space in one editor and then pressing in another no longer leaves the first editor in pan mode.
- f51c5be: A late reply from the file server no longer puts an older file or picture on screen: a save's answer after a newer picture, a reconnect read after Undo, or a re-read after Save my edit.
- ef276d9: In a layout preview, the Arrange list no longer shows boxes you already released.
- a03a7be: A document diagram that moves to the next page takes its heading with it
- a3c2059: Duplicate or Copy of a whole timeline keeps the dates on all its rows and milestones, and its dependency lines.
- c5b7174: Keep on a layout preview no longer saves over a change made to the file meanwhile; the preview closes instead
- 6d01012: In the editor, a `build by=block` step that hides a slide's diagram now hides it on the canvas too, with its hit targets, as the CLI and the export draw the page.
- eafbdd1: Try interactive unit charts for checkout capacity and boarding priority in the diagram guide.
- b74da5d: In a `cells` group with an empty slot, a cell above the empty slot now takes its lines through its bottom side. Before, its line started outside the group's outline at another cell's port, and every line into that cell came back blocked.
- 362f678: A long `cells` group header now wraps to the width of its cells, up to three lines, instead of widening every cell to fit it on one line.
- 982f228: `check` and the exports now count a slide's images from one place. A print page's PNG counts its panels' images against the 200-megapixel decode budget (before, it counted none and decoded them all), and `check` reports that page. A PNG cut short is an error in `check` and in every export, instead of an image the PDF drops with a stderr line.
- caebd9c: Rebuilding a group that may not grow no longer puts a collapsed subgroup outside the frame. The rebuild's reorder now measures the collapsed card, not the subgroup's expanded size.
- e83c5ac: On a compact drawing, a line now takes a clear shortcut instead of a detour more than 1.3 times as long, even when the shortcut saves less than half the default crossing cost. The saving a shortcut needs now shrinks with the gap between the line's two boxes.
- 74faf09: In a Compare of an org chart or mind map, each panel now draws a line's arrowhead as that version's own file does. A line that becomes or stops being a reporting line or branch keeps its old head in Before. A labeled second line beside a mind-map branch stays a cross-link, as in the newer file.
- eb63967: Keep copied fields, code ranges, sequence replies and group connections intact. Report duplicate results after saving.
- 039de86: A drawing whose detour pass shortens a line routes faster: the label check finishes the run without that pass from the routes it had before the pass, instead of routing every line again. Drawings do not change.
- 5836fb9: A shortcut found by the detour pass no longer runs a line through another line's label. When the shortened routes cross a label, the drawing keeps the routes without the detour pass if those cross fewer labels.
- 6c71690: Dragging a box past a pinned sibling in a row or column now keeps the pin in place and saves the order shown during the drag.
- 6f6cfd9: Shortening a continued slide until the part on screen goes keeps the editor on that slide's last part, not the deck cover.
- 69e6ca2: Two editors on one page no longer share SVG ids: each draws its own dot grid, arrowheads, image clips and icons.
- e5f461c: `mv` points `[x](@id)` references in slide text at the new id, and `rm` keeps only their words.
- 6ffbc98: An edit made on the last file's drawing while the next file opens is refused, not saved to the next file.
- bee33ff: A `{#k}` inside a fenced code sample in a slide text block is sample text, not an anchor, so two of them are no longer a duplicate-anchor error.
- 35dbd7a: A folded flow no longer pushes a late input forward to the next band when the box it feeds is pulled back to the band before. The input now stays beside that box, and its arrow no longer runs backward across the fold.
- dbc4a9e: A line into a group member no longer runs down the inside of the group's frame, beside its title, a few px from the border.
- f52e971: `draftably report` hides a bare `count=` word such as `count=many`, the way it hides label text.
- 5f57929: Under `engine=grid`, a chain of boxes too long for one line now folds into rows that each read left to right, the way `layered` folds, instead of stepping down the page as a staircase.
- a00e544: A step dropped outside every swim lane now stays in its original lane. Drag it into another lane to move it.
- 21b5776: Under a `maxRouteWork` limit, the search for a detached label's leader now charges the label share of that limit. Once the share runs out, a label is drawn without a leader and the render reports rough routing. Drawings without a limit do not change.
- 99d53d3: Swimlanes with no `direction`: a line from the lane above into a diamond now enters the diamond's near tip, as it does with `direction=right`, instead of looping round through the lane below.
- c9bf440: `check`, `inspect` and renders in Node finish sooner on drawings with a long arrangement: the layout yields with `setImmediate` there, so each yield no longer waits a millisecond. Drawings do not change.
- b032c63: "Add legend rows" now writes a color row at the shade the colored objects draw, so a family the file defines only at another shade (for example `basil shade=600`) gets a row the file accepts.
- 465b938: A timeline milestone's tag now starts at its rule, with a thin pole joining them, so each tag reads as its rule's even when milestones are a few days apart. Tags that would cover another tag's pole move up a rail.
- 71f12cd: A box placed `near` another keeps the wider label gap when a held box beside the pair is no nearer at the wider gap than at the plain one. A label on that line stays on its arrow after a drag moves another box beside the pair.
- 1b40d69: An inline edit of a note, footnote or legend row now saves when another writer deletes a different row between two identical ones.
- 15dd5f9: An inline edit of a note, footnote or legend row is refused, not saved onto the wrong row, when another writer pastes a copy of that row above it during the edit.
- 8b68df5: A drag released or canceled after another editor saved the file no longer writes over that save or draws the older version back. The editor shows the file as saved and asks you to drag again.
- 3a10924: In an org chart, a tall label on a reporting line into a row, a compact stack, or a row under assistants now sits on its own line, and no other line runs through it.
- ae7051f: Internal: the wider group-title obstacle from #1079 now follows the title-band setting, so the engine parity check against the v7 reference passes again. Drawings do not change.
- 425bb45: Pasting objects that use a file-defined color (`theme-color basil shade=600 …`) into a file that does not define it now adds the `theme-color` line with the objects, in one undo step, instead of refusing the paste with "Unknown color basil".
- a26f96b: `draftably pdf` over several decks now counts their images against one 200-megapixel decode budget for the whole run, not one per deck. A run whose decks together pass it is refused before any image is decoded, and the error names the deck that passed it.
- 53fba4e: A plain line whose route crosses a dark group fill now gets the canvas casing a colored line gets there, with its arrowheads and label plate, so it and its label stay readable. Lines on light fills do not change.
- 119b07b: Two Release clicks in quick succession now release both boxes. Before, the second click could put the first box's placement back.
- df4af2d: Report a problem now checks a deck's layout with the pictures on screen. Before, a picture that changed while a save was in flight could make the check say the layout was unchanged when it had changed.
- 73587e9: A reported diagram whose sender moved only a line's label now marks only that label on the report image, not the whole unmoved line.
- 0f175c2: `draftably report --mark <id>` boxes an object of a `compare` diagram, where its first panel draws it.
- 55b2270: A link between two rows on the same side of one card is no longer drawn as blocked when another card stands closer than a stub and a clearance. When the gap holds a clearance, the line's U runs midway between the two cards.
- ada1d0a: When a file changes during a sequence drag, the message stays between the two events shown in the preview. The editor cancels the drop if that gap closes.
- 77696ee: Arrows from slide text to a box now spend from the deck's `maxRouteWork` limit, as the deck's diagrams do. A deck whose arrows run past the limit reports unfinished routing. Drawings without a limit do not change.
- 45d9f67: A label on a line between two soft groups stacked down the page now fits between their tints: the gap grows by the label's room instead of sharing it with the tints.
- 1f75de1: A hub box that fans out to a group in a row or column now also grows to the group's size when a short item with no lines stands between them, or when the hub is pinned and the grown box overlaps no other pinned box. Its lines then run straight.
- 6382b04: A line to a slide's context stub stays faded on a build step whose state focuses it, instead of drawing at full strength.
- 34046fb: The editor no longer ignores file changes after `draftably open` restarts with a clock set back. Each report now names the server run, and a report from a new run always applies.
- 7bce180: Exporting a selection from a slide with Transparent on now leaves out the slide's page color, as a whole-page Transparent export does.
- 765168c: In a mind map or org chart, Reconnect onto a topic that keeps its parent now saves the line as a cross-link (`constraint=false`), and Quick extend writes an older plain cross-link into the extended topic as `constraint=false`, so neither edit takes a topic from its branch.
- 91fcec1: `vary --apply` with no `--out` refuses when a later run wrote to another folder, and names that folder.
- 0b9e6e0: A viewer opened at a slide's build step (`page: 'why@1'`) now walks that slide's steps with Next and Previous before it turns to the next slide. The render result gains `steps`, the drawn page's build step count. A deck opened without a step turns whole slides, as before.
- 5c0f508: Internal: routing, label placement and the CLI's image decode limit now count work through one `Budget` object. Drawings, checks and exports do not change.
- acc6b01: Write every SVG and page through one XML escape that drops control characters, so a code body with ESC or backspace exports an SVG that opens. A slide table row wider than its header is now an error.

## 0.27.0

### Minor Changes

- fc61ae3: Draw QR codes: `qr="text"` on a node draws a QR code of the text over its label, dark on light in every theme, and `qr-ecc=L|M|Q|H` sets its error correction.
- 90650ba: `draftably pptx deck.draft -o deck.pptx`, and **Export PowerPoint** in the Editor's Export menu, save a deck as a PowerPoint file that Keynote and PowerPoint open and edit. Titles, subtitles and text blocks are text boxes with their bullets, bold, italic, links and colors; each diagram, stat, quote, table and image is a picture at twice the page size; `say` lines are the speaker notes.
- 9aaf5ed: QR codes for real uses: `qr=href` encodes a node's own link, `qr-wifi=` with `qr-password=` joins a Wi-Fi network, and `qr-contact=` makes a contact card, with no hand-built payloads. `qr-size=` sets the square, `qr-style=dots` rounds the modules, and `qr-icon=` puts an icon in the middle. A node's `color=` tints its code while it keeps 7:1 contrast. Slides and poster panels take a `qr` block that lays out like an image, and the Inspector has a QR code section.
- 2c3575f: A deck's PDF opens on its title slide: each slide prints once, whole, with no contents page and no bookmark sidebar forced open. `draftably pdf` and the Editor's PDF export share new options: `--contents` adds a contents page (it no longer comes with `--title`, which now only names the PDF), `--builds` adds a page per build step (the old default), and `--notes` prints notes pages, each slide above its `say` lines on Letter or A4. A slide's QR code of a web link is a link in the PDF and SVG, and a document's contents and bookmarks name each page by its panels.

### Patch Changes

- 3334af4: A compare diagram in a poster or document panel draws as one merged drawing, as the editor shows it, unless the panel fits Before and After side by side at the same label size. A compare line with direction= keeps its panels.
- 3066584: Mounting and removing the editor no longer leaves two `window` listeners (`resize` and `scroll`) and the editor's session behind each time.
- 6569390: On a poster or document, a click on a panel's diagram makes it editable in the editor: its boxes select, drag and take Inspector edits, as on a slide. The other panels draw as they print.
- 53469c8: The runtime draws slide decks, posters and documents. `renderSvg` draws one page, the first unless `page` names another, and returns every page's name in `pages`. `validate` checks such a file as `draftably check` does, where before it reported an error. A viewer shows the first page.
- f576c75: On a poster or document in the editor, a click on the title or subtitle picks the title band: the Inspector edits the deck title and its subtitle lines.
- 0b74274: Report a problem from the Playground or an edited scratch copy or file without saving first. Reports carry the current drawn source with words hidden by default; confirming opens the prepared report page without waiting for link compression.
- cb318d3: `draftably url` takes `file.draft#page` for a file of slides or panels, and the hosted service draws it: its image URLs, short links, REST API and MCP tools show the first page, or the one `page` names.

## 0.26.0

### Minor Changes

- ea11d54: The editor edits a slide's text, stat, quote, table and image blocks, its title, subtitle, speaker notes, steps and arrangement from the Properties tab.
- 665727d: Edit a slide's diagram in the editor: select, move, connect, rename and arrange its boxes, and each edit is written into that slide's section of the deck.
- 788838a: New `draftably reports list|show|group|link|state`: triage diagram reports as an admin from the shell, with an admin API key in DRAFTABLY_API_KEY and no MCP connection.
- 0eeee53: Report a problem on a slide: `draftably report deck.draft#why@2` sends one page, the editor reports the page on screen, and the report page draws a deck with a Page list.
- a588cf5: The editor edits print pages: click a poster or handout panel, or a block in it, to change it in Properties. Export of a deck page (SVG, PNG) now draws the page as draftably inspect does, images included.
- 5c517f8: The editor opens a deck, poster or document: it draws each slide at its page size, as draftably inspect draws it, with a Slides list in the sidebar, the build steps over the canvas, PageDown and PageUp between slides, and the slide in the URL.
- 27a4545: Edges take a color: `edge d1 saving -> conflict "second change" color=rose` draws the line, its arrowhead and its label in that family, and `shade=` picks the shade. `legend line solid "Failure path" color=rose` draws a colored line in the key. `check` warns `legend-missing` for an edge color with no key row, counts edge colors toward `many-colors`, and warns `line-color-in-diff` when a file with change marks or a `compare` line ignores an edge's color. Each line's paint is decided once (status, then a ring, then a fade, then its color) and every reader draws it: the export, the viewer, timeline links and slides. A timeline link now takes a ring and a change mark's color as a routed line does. Where any fill a colored line's route passes over would hide it, the line, its end marks and its label sit on a canvas casing. A slide keeps a colored line row when a line on the slide or on any of its build steps draws in that row's ink, so the key does not change between steps, and the viewer's deck page now draws a view's `focus=` and its faded stub lines as the export does. A collapse keeps a merged line's color only when every merged line wears it. `compare` drops a removed line's color when the newer file no longer defines it, instead of refusing both files.
- 36b05bd: Boxes you drag stay put. **Lay out again** now keeps them and says so: a bar reads "Kept 3 boxes where you dragged them", and a dashed outline shows where the layout alone would put each one. Click an outline to release that box, or **Release all**. The Arrange panel lists the boxes placed by hand, with **Release** for each one.
- 5025a9b: A report keeps the bug the sender saw. It now carries the sender's drawing (each box and line, under the hidden ids) next to the hidden source, and the editor's Report a problem sends the editor's own drawing, so a bug in the editor's layout or one keyed on ids reaches triage. `report --keep-ids` keeps ids as written (off by default; the page has a "Keep IDs" box). `report --mark <id>` boxes a node, edge or group by your own id, with or without `--send`; on the page, a click with the Rectangle boxes what it hits. `report --dry` and the editor's dialog name the layout the check used (`layout: same (CLI layout, curated words)`), and the dialog says what the editor draws elsewhere than a fresh draw.
- 43493e8: Report polish. The page and `report --send` show the report ID (`Sent: <id>`). Hiding words now keeps each number as long as it was, and the copy says the numbers in your text are replaced. `report --dry` prints the copy alone on stdout (layout line on stderr), with `--json` (copy, layout, id map) and `--write <file>`. `report` exits 2 on an unknown option and names the closest one. The report page has − / + zoom buttons and keeps its zoom after a mark. In the editor, Report a problem works again after a save.
- 9328731: A title wider than the drawing now wraps to the drawing's width, at 2 lines at most, so a long title no longer sets the drawing's width. A title that fits stays on one line. SVG, PNG and PDF exports and the editor's frame wrap it the same way.

### Patch Changes

- 063fb8f: Swimlanes: in a chain of out-and-backs, each leg keeps room for its label, so no label covers the leg before it.
- 1a485d4: Swimlanes: a skip pinned to the track side (from=top) runs on its own track with room for its label, so its label no longer sits on another skip's track.
- dcdff4b: An edge label keeps off the corners of its own line, and its text off other lines' corners, where it can, so the reader sees where each line turns (#907).
- fb9a5f1: Editor: a group wider than its siblings, dragged past one in a row or column, saves as a new order instead of a position nudge
- 018a45e: `vary`'s warnings column now counts what `check --metrics --fit <shape>` prints, including `stranded`, `crossing` and `aspect`, and `stranded` and detours count against a variant. A variant never writes `direction=` and `fit=` on one line. Clearing a fault justifies at most 1.5 times the area.
- 400a38c: A `links.resolve` callback that calls `route()` or `layout()` during a render with `maxRouteWork` no longer inherits the render's routing limit, and its routing no longer changes how the render reports its own routing ended (#757).
- 21ab542: A detached edge label gets its leader on a dashed line with a bend, and on a solid line whose nearest attachment point is blocked: the leader attaches further along, or to the middle of a painted dash (#878).
- bbe2ec5: The router keeps a clearer route it finds for a line crowded against a box, instead of dropping it for the crowded one (#749).
- 1cc50b1: `route()` strict mode now holds back a line whose rounded corner enters a card by any amount, not only by more than half a pixel (#754). At a corner radius up to four times the clearance (16 at the smallest clearance), no line changes.
- c1d7a02: Viewer: a timeline link that shares its id with a row activates as the link, and a body slot for the row keeps the link's label
- 2cd0574: A box with three or more lines into a column group beside it in a row grows to the group's height, and each line leaves it straight, level with its target (#850).
- 8d75cea: Swimlanes: a line between two lanes stays inside the lane frames. It crosses the lanes between its ends, and a lane grows when the line needs room, instead of the line going round the lanes.
- 163dfe6: Swimlanes: a line from the lane above into a diamond no longer bends outside the lane frames when the diamond's own input and a skip take its near tips; the skip takes the far tip.
- 8d8d36d: Marks on a report may sit outside the drawing: the /report page has a margin around it and grows as you draw, and the maintainer's picture grows to hold them.
- 4c3d349: Editor: Quick extend on a mind-map branch or reporting line keeps both halves in the tree, and Connect to a topic that has a parent saves a cross-link
- 363c9db: Editor: a selected shape shows four 8px corner squares and edge strips for resizing, and its connection ports sit inside the box as rings that grow into a + (click adds a connected shape, drag connects). Hover shows an outline only.
- 9f70e4f: A label on a short dashed line steps beside it, so the dashes and the arrow show instead of reading as a solid line (#880).
- 23e5bfe: `vary` prints `--out` in its Apply line when the run used it, and `--apply` that finds no variants says to pass the same `--out`.
- c4c30f0: A box whose side faces more lines than it has room for grows along that side, so every line meets it there instead of looping round a group to another side (#849).
- 511a497: `check` warns `empty-group` for a group nothing names with `in=`, and `indent-ignored` for an indented `node` or `group` line under a group with no `in=`. `format` keeps that indentation until the line says `in=`.
- 9ea29c9: Swimlanes: when three skips and the normal input meet one diamond, the extra skip ends on the diamond's side with its own arrowhead instead of sharing one.
- d6b0744: Editor: a note, footnote or legend row edit is not saved onto another row when a row above it, or the row itself, was removed meanwhile
- 7c08598: An edge label in a gap too tight for it no longer sits across its group's frame: it takes the nearest clear spot inside the group, or just outside it (#755).
- 6ec99ac: Compact resize no longer runs slower than fresh routing on isolated row pairs: it skips the shared grid when every line is already as short and clear as rounding allows, and gives way to fresh routing past a grid setup budget (#753).
- c744b02: A line no longer circles a group or the drawing to dodge a crossing, at the default crossing-penalty or a raised one: past 1.3 times a clear route that crosses, the line takes the crossings (#879).
- 7835232: Org charts: a reporting line label of three or more lines stays on its own line. A drop straight down leaves room for the tallest label, and stacked leaves with labels sit far enough apart that two labels never read as one.
- 09c5816: An SVG now draws a line the router could not clear of other shapes dashed red, with a red arrowhead, as the editor does. It was solid gray.
- 106d4a1: The editor now draws an object whose ID is `prototype`, `constructor` or `__proto__` where the CLI draws it. Before, it drew the object at the top left, and Tidy failed.
- dc61e90: Editor: Connect between two table rows that share a row line draws one line at once, not two until the redraw
- 03f38f7: A line that leaves past the end of a folded row, to a box below its source in the same column, now turns into its target at the near corner. It no longer jogs right, drops and jogs back (#851).
- b375903: `draftably compare` reads a `src=` code file only when the first file's own source names it. A second source taken from a PDF or an image can no longer pull in other files from your folder.
- 4a211bd: A pin, stay or nudge on one box no longer turns off the extra label room of a near hint elsewhere in its group; dragging a box keeps its neighbours' labels on their arrows.
- 4478704: A link between two rows on the same side of one card now routes as a U outside the card instead of coming back blocked (#750).
- 65c281d: A report names the app that made it. The CLI's and the editor's report link carries `cli 0.25.0` or `editor 0.25.0` to the page, which sends it with the report; a file opened on the page is `site <release>`. The service stores it (migration 0008) and shows it in get_report and the admin page.
- 9a85fb2: The editor's Layout picker now highlights the active type and names an engine that drives the layout. A drag after you delete every refinement by hand reuses the `# Layout refinements` header. A new user sees the inspector open on a wide window.
- 05aab83: `format --write`, `set`, `rm`, `mv` and `vary --apply` now refuse a PDF. Before, they wrote the `.draft` text inside it over the PDF.
- 1da411e: A line between two cells of one `cells` group leaves one cell by a free side and goes round the outline to the other, instead of running back through the cells (#905).
- 54228e3: Org charts: Compare draws each line as the version that holds it does. A changed link keeps its arrowhead, and a second line between two people stays a link.
- 0f56e37: Flow: a box with no inputs now sits one rank before the first box it feeds, not in the first rank, so its line no longer runs across every rank before its target. When a fold would end a band with such a box and start the next band with its target, the box moves to the next band, before its target.
- c92d398: `engine=grid`: boxes joined by directed lines now take their places from the order of the lines, so a chain draws on one line instead of a staircase. Under any engine, a group with its own layout line (such as `cells` or `column`) moves as the box that layout draws: the engine no longer lays out its children at a size the drawing never has.
- 18d8653: A Mermaid syntax error now names the line of the text you sent, past any frontmatter. It named the line counted from the diagram, which is lower.
- ca59b92: `validate` takes the `links` policy `renderSvg` takes, so its drawing checks see the document as rendering does, with the links it drops removed. A host that renders and then validates the same source with the same policy routes it once, not twice.
- 01ebc6a: The agent skill offers a report after two failed layout fixes: one line with the `--dry` preview,
  sent only on a yes, with the problem marked by `--mark`. A new guide, "Report a badly drawn
  diagram", says what is hidden, the three ways to send, what `layout: same` and `changed` mean and
  what happens after; the README, `report --help` and the report page link to it. The note that an
  installed skill differs now names the parts the newer skill adds or changes.
- 9e8cd63: Routing: drawings with many lines route faster, and every line keeps the route it had.
- 1d06cf9: `check` on a dense slide deck is faster: label placement tests each spot only against the lines near it. Every drawing stays the same.
- f0ab950: `engine=compound-spring`, `compound-flow` and `boundary-align`: the boxes of a group with no lines between them now start in the order of the boxes they link to outside the group, not in ID order. One-to-one lines between groups no longer cross where a matching order draws them with none.

## 0.25.0

### Minor Changes

- 6a7be3a: Add `draftably report <file>`: it sends a badly drawn diagram to draftably with its words hidden on your machine. `--dry` prints the hidden copy and whether the layout changed; `--send -m "note"` sends it. Your own text is sent only with `--original`.
- eec4576: Report a badly drawn diagram from draftably.dev/report: drop an export, mark what is wrong and send it with its words hidden on your machine. `draftably report <file>` opens that page, and the editor has **Report a problem** in Help for a diagram as it was opened. Dropping a PNG on the site now also reads its pixel strip.

### Patch Changes

- 749dc8b: Keep the viewer on the newest navigation and the live file: a file that answers late no longer replaces the file Back returned to or the start page, a late failure no longer reloads the page, a reconnect that answers late no longer clears Disconnected, a pasted object's draft never saves onto another object that took its temporary id, and a renamed or deleted timeline row leaves the drawing at once.

## 0.24.0

### Minor Changes

- c19e108: The Appearance menu sets a diagram's corner radius, title and annotation fonts, and canvas, text and connection colors.
- 120c422: Add slides: a file with a slide line is a deck. check reports each slide's arrangement and overflow, and inspect file.draft#slide draws one slide.
- c06d35d: While a box is dragged in a row, a column or across swim lanes, a mark shows where it will land.
- c19e108: A cell of a cells group can become a marker from the Inspector's Shape list.
- ab2fc04: In a diagram file, the Editor can add a note, a footnote and a legend row, and the layout notes can add legend rows and remove stale lines.
- 4223cd8: Drag the handle at either end of a selected connection onto another shape to reconnect it, in files and in the Editor alone.
- befb069: The Inspector now sets a shape's link, count and change mark, a container's frame and fold, and a connection's ranking, and saves each to the file.
- 3523604: The Arrange panel switches a group or the whole diagram between layout types (Flow, Row, Column, Cells, Lanes, Mind map, Org chart) with a live preview.
- 7dd4e01: A drag in the Editor that reorders a row, a column or swim lanes, or moves a box to another container or lane, is saved as an order line or in= with no position lines.
- 11bd73f: In a sequence diagram file, drag a message up or down to reorder it, group selected messages as a phase, and delete a phase from its label's Inspector.
- c19e108: With nothing selected, the Inspector edits the diagram's title and subtitle and links to Arrange and Appearance.
- c19e108: The Arrange panel sets a cells layout's unit, unit width and ruler, and a flow's gap and long-run folding.
- e49376e: Add `stat`, `quote`, `table` and `image` blocks to slides. Stats make a row, a lone quote or stat row centres, a table continues with its header repeated, and an image sits beside text or fills the page behind the title with a scrim. Image files stay inside the served folder, are at most 10 MB and embed in every export; an SVG with a script or event attribute is refused. check warns `image-alt`, `image-dpi`, `image-contrast` and `image-format`.
- f99bf31: Slides become a deck: one body size on every slide, a long slide continues on the next one, build steps, numbered references between text and objects, text-line anchors, a footer, speaker notes, `config fit=strict`, `pdf deck.draft`, `inspect --sheet`, `inspect deck.draft#slide@step` and `outline`. check adds many-points, long-point, title-wraps and ref-missing.
- 46aa460: Add print pages. `page a1 portrait columns=3` makes a poster whose `panel` sections flow down balanced columns, with `span=` to cross columns, a title band and a footer; `page a4 document` makes a document whose sections run onto the next pages without splitting a diagram, image, stat row, quote or table row. Each page kind has its own type scale in points, with a floor it never goes under: a poster that does not fit is an `overflow` error. The PDF page has the true paper size, `inspect --png` takes `--dpi` (150 by default), `outline` lists panels, and `image-dpi` warns under 150 dpi at the printed size. A social card now reads at 630 px high, so its text fills the card.
- 2e1b450: Show views of a model on slides: node, group and edge lines above the first slide are a model, and `show ids...` draws part of it on a slide, with `collapse=`, `focus=`, `context=`, `state=`, `like=` and `map=on`. check warns `unshown` and `crowded-view`, and set, rm and mv on a model object change every slide.

### Patch Changes

- 069f98d: Arrange: switch layout type with arrow and number keys, Keep or Discard in the panel, reasons and parser errors shown inline, swim lanes take no layout type, tighter Appearance menu.
- bdafbc2: Dragging boxes in a row, column or lanes opens the slot as you drag: siblings slide apart, the dragged boxes lift, and a block of boxes shows its slot. A drop the file would refuse says why while you drag. Connect rings the shape under the pointer like reconnect. Toasts name boxes by label.
- c3acca1: Keep an unsaved edit safe across file conflicts: a held edit never follows you to another file, a Source draft typed against an older version is held instead of saved over the newer one, and the file banner shows its conflict actions beside a source error.
- 7ae5873: Inspector: shapes show label, shape, container, color and position first; icon, link, count and change fold until used; Add note sits with the selection; ports say where a line leaves and enters; Auto color shows as chosen; Escape reverts a field; the layout note for a missing legend color has an Add legend rows button
- 02aae77: Copying a shape, container or connection in the Editor now keeps its link, count, icon, frame, fold and change mark.
- af2c3f3: In a diagram file, gestures that cannot be saved (bends, label drags, start and end marks, images) are no longer offered, a new connection opens its label for typing, and ports and resize handles are easier to grab.
- 9e31ef7: Give each of two swimlane skips into one diamond its own tip: the shorter one now arrives at the far tip on a track below the cards instead of sharing an arrowhead with the normal path.
- 7efdfdf: Keep a swimlane feeder inside the lanes when a label needs the room it would slide into: the next cards move on instead of the feeder detouring round the lane frames.
- cdb393a: Keep both labels of a swimlane out-and-back handoff on their own arrows: the gap between the two cards in one lane now holds each leg's label run.
- d7a9652: Give a labelled swimlane skip's track room for its label, so in vertical lanes a long skip label no longer covers the next arrow.
- f2b457e: Plan a swimlane skip past an authored port on another side of its cards, so a shortcut no longer runs through the cards between its ends; skips from one diamond fork from its track tip, and a skip whose port does not fit on a card's side goes to the router instead of onto another arrowhead.

## 0.23.2

### Patch Changes

- 6a5160b: Compact single handoffs across swimlanes while preserving spacing for cards and labels in the same lane.
- d6cc9a1: Show a selected object's relative placement rule in the editor, including which object it refers to
  and whether the layout had to relax it.
- e046dfe: Keep swimlane steps inside their final frames and leave a clear track for same-lane skips and their cross-lane handoffs.
- 8bb7b9b: Connect clear detached edge labels to their lines with curved leaders and make modest room for labels on preferred nearby nodes.

## 0.23.1

### Patch Changes

- cb75d5c: The agent skill no longer links to a file that an install does not copy
- bb29e2b: Keep a held conflict, a failed save and Offline when another file event arrives, and never save one file's held edit into another file
- 617459e: validate now gives the same notes as draftably check: layout warnings such as overlaps and links that leave a box against the flow
- 7040799: Add a `maxRouteWork` limit to `renderSvg` and `validate`: routing counts its work and, past the limit, returns a rough or partial drawing with a `DRAFT_ROUTE_UNFINISHED` warning. Edge labels on large drawings are placed faster, with the same results.

## 0.23.0

### Minor Changes

- 2a41e83: Reuse clear fixed-row routes after card resizes and check crowded layouts against fresh routing.
- 2a41e83: Add an opt-in compact search grid for fixed-row schema resizes. Use full routing on small drawings and shorten detours through the gaps between cards.

### Patch Changes

- 0bacc3a: Agent skill: say which groups need frame=box, use color only to accent, and name invented notation.
- c962cb0: Route lines about twice as fast in full quality, with the same drawings.
- e1e1531: Leave room for labels when overlapping siblings move apart.
- 29dd359: Mark edge strokes, marker outlines, and projected nodes so border audits check the drawing.

## 0.22.1

### Patch Changes

- 6d81934: Fix a rare crash in the router's corridor pass when an earlier move had reshaped a line, and keep a blocked line from a code range on that range's row.

## 0.22.0

### Minor Changes

- a2f2e89: A label on a mind-map branch or an org-chart reporting line no longer takes that line out of the tree. The line keeps its place and draws its label between the columns, so the topics or people under it stay in the chart. A label never changes which lines form the tree: write a dotted-line report or a cross-link with `kind=async`.

### Patch Changes

- 0cba7b6: When a generated lane is blocked, retry its entry and exit so the arrow can clear the boxes.
- 67a7555: Keep edge labels on short arrows when the label fits between the two boxes.
- b15b2f1: Give an arrow room beside a box or group when the surrounding space is open.
- 7dfc0c4: Keep arrowheads visible beside short labels when the text fits with less padding.
- 91bbcf3: Reserve room for return arrows inside folded groups and keep a clear approach through their turns.
- fdd349a: Incoming and outgoing edges can exchange ports on the same box side to avoid a crossing. A straight connection can slide with both ends aligned when the other box has room.
- fb2a61c: Give a crowded arrow another route when it can clear a box or frame without increasing the routing cost.
- c5ff4ae: Keep live edge labels and routes aligned when fonts, group titles, or code captions change.

## 0.21.0

### Minor Changes

- 65ef4e3: The Mermaid importer reads frontmatter: `title` becomes the diagram title, `config.theme: dark` becomes `theme blueprint`, and other settings are ignored with a warning. Before, any frontmatter block was refused.

### Patch Changes

- 2370558: PNG export now goes through the same SVG-to-PNG function as the render service. The output does not change.
- ae52127: The code Editor keeps a change the file made to another field while it was open, and saves your edit on top of it. It still refuses a save when the file changed the same field.
- 4678867: A Code editor save made while the file is still redrawing now waits for the new version and applies to it, so it no longer writes over a change the file made meanwhile. A pasted table keeps its editor draft when it gets its name from the file, and a save goes to the file the edit was made in while another file opens.
- 21cbcff: The Editor draws a mind map's branches and an org chart's reporting lines as the saved file draws them after a rename, reverse, delete or quick extend. It refuses to delete a line that stands in for a table row's `->` line, and says to remove the `->` from the table's body. Timeline links on the chart now carry their edge's `data-id` in the export and the Editor, so a host can find them.
- 48bc8d6: `draftably url` prints image URLs on `https://draftably.dev/api`. The render service no longer answers on `api.draftably.dev`.

## 0.20.0

### Minor Changes

- 9d8883d: New `draftably url <file>` prints an image URL that draws the file on the hosted render service (SVG, or PNG with `--png`). The URL holds the source in the mermaid.ink `pako:` form.
- ae3414b: New releases use the Functional Source License, FSL-1.1-MIT, in place of MIT. You can use, change and redistribute the code for any purpose except a competing commercial product or service. Each release becomes MIT two years after its release date. Versions already on npm (0.10.0 and older) stay MIT.

### Patch Changes

- 7b61ef4: PNG scaling and font naming now live in one shared module, so the hosted render service draws the same pixels as `draftably inspect --png`. Output is unchanged.
- 7b61ef4: Note and footnote links now go through `links.resolve` like node links, so a host resolves every link the same way. A long-lived host keeps at most 64 palettes for custom canvas colors.
- 8753fa9: `draftably import` reads a Mermaid file whose first line is a bare `flowchart` or `graph` (no direction) as Mermaid.
- 8753fa9: Mermaid import reads labels with linkedom as well as with a browser or JSDOM document, so the hosted render service can import Mermaid.

## 0.19.0

### Minor Changes

- 25852bf: PNG exports and copies carry the .draft source as a faint strip of pixels below the drawing, so the source survives sites that strip PNG metadata. Pasting such a PNG into the app, or reading it with the CLI, opens the source from the pixels. Turn it off with --no-source-strip or the export dialog's "Also as a pixel strip" box.
- 76fe166: Draw database tables: a group body lists its columns, `layout g table` draws keys and types, and `-> table.column` draws a crow's-foot line. Adds the line ends `one`, `many`, `zero-or-one`, `zero-or-many` and `one-or-many`, and `head=`/`tail=` on `legend line`.
- bb96cfe: Draw mind maps: `layout root mindmap root=<id>` puts a topic in the middle with its branches left and right. Each branch takes a color, branch lines draw without arrowheads, and labelled edges stay as cross-links. `layout <group> mindmap` draws one inside a group.
- 61825b7: Put icons in boxes: `icon=database` draws a Lucide icon before a node's label, `icon-pos=top` draws it as a large tile over the label, and `icon=` also works on a group's title band and a legend entry. `prefix:name` (`logos:aws-lambda`) reads any installed `@iconify-json/<prefix>` set. One-color icons follow the theme's text color. `draftably icons <word>` finds names, and `check` suggests a close name for an unknown one.
- 7704141: Edit code tables in the Editor: double-click a code node to edit its body on the canvas. A `table=on` node opens as a grid of cells, with Tab and Enter moving between cells and a spreadsheet paste filling them. Paste spreadsheet cells or a Markdown table on the canvas to add a table node. Code tables also read pasted Markdown and psql tables with their `:---:` alignment and `(3 rows)` footer, the header rule is softer and ends at the last column, and a code caption band has a light tint.
- 9e31121: Draw org charts: `layout root orgchart root=<id>` places people top down, with one bus line per manager and no arrowheads. Rows of leaf reports stack into columns while the chart is wider than `fit=` asks (`leaves=auto|stack|split|row`). `role=assistant` hangs a report beside its manager's stem, and `role=vacant` draws an open role with a dashed outline.
- dc93b3f: Code range labels now sit outside the box's right edge, just above a leader from a dot inside the edge, all at the same x. The labels count as part of the node, so layouts, lines and bounds keep clear of them. A line that leaves a labeled range on the right leaves along its leader, and no line crosses a label or a leader. `labels=inside` on the code node keeps the labels in the column inside the box.

### Patch Changes

- 86a9834: Code tables are read once into a table model that the drawing and the Editor share. An alignment you choose in the Editor now stays when the column's values change, and a saved table always reads back to the same cells.

## 0.18.0

### Minor Changes

- c34d585: Add table=on to code nodes: a header rule, aligned columns and right-aligned number columns, with no boxed cells.
- 4073fa0: Add timelines: `layout <group> timeline` places nodes on a real date axis as rows in bands, with open, unknown-start and partial-step spans, milestone rules, a today rule, a generated legend and an optional zoom panel. A timeline sits beside ordinary boxes, and lines join its rows to them.

  Mermaid `gantt` charts and dated `timeline` charts now import as native timelines: `draftably import`, `draftably migrate` and the `@draftably/mermaid` drop-in keep Mermaid's computed dates and draw `after` dependencies as arrows.

### Patch Changes

- 3f77d2b: PNG and PDF exports draw arrows, geometric shapes, box drawing and check marks (→ ← ◆ ◇ ✓) instead of empty boxes. The bundled fonts now carry these symbols.
- 85c279d: `vary` offers `compound-flow right` for an unbranched chain through groups and ranks a variant that removes the bends first; `check --metrics` names that line when it draws the chain straight.
- caca35c: `vary` ranks a much tighter variant with no more bends and shorter lines first, so two groups feeding one get the stacked compound flow; the editor's **Compare** cards also name a narrower or wider drawing.
- 6c536fe: Code nodes draw the characters as typed: `==`, `!=`, `>=` and `->` no longer turn into ligatures in the viewer, SVG, PNG or PDF.
- e8b7d7d: `vary` offers `cells columns=2` for a group of three or more boxes that no edge starts or ends on.
- b7f43ad: A group whose title needs a wider frame than its content now centers the content, so the left and right insets match. Before, all the extra width went to the right side.
- 443cceb: A code range's label no longer covers code. When a range has a label, the code node keeps a label column on its right: the code wraps before it, and every label starts at the same x, level with its range's first line. Labels on next-door or shared lines stack onto free rows, and a label longer than about 170px ends with `…`.

## 0.17.0

### Minor Changes

- 609b3d7: check warns on a line break escaped twice (`literal-newline`), names the order that turns backward edges in a row or column (`order-backward`), suggests cells for a long row of boxes with no edges (`pack-cells`), and under --metrics suggests the other root direction when it removes most bends (`direction-bends`).

### Patch Changes

- 2821fb9: Lines leave and enter a box square, never along its border. A line to a table meets it on the header band, several lines into one group fan out round the middle of its side, and the router prefers a forward exit and facing bottom and top ports over a loop round the outside. Two lines out of one side that cross just past it swap ports.
- 4703419: `color=amber` draws a clear warm yellow instead of ochre. Amber 400 and 500 are lighter and keep their full color, and the pale amber shades are a little lighter to make room. Text on amber stays above 8:1 contrast. Orange, red, stone and the other families do not change. A theme's gold `secondary` (Signal, Blueprint) keeps its anchor shade, and its other shades follow the same lighter amber ramp.
- 8f209cc: The editor's Import text diagram opens a dialog to paste Mermaid, DOT or D2 text. It draws the result and lists what the import changes as you paste. The empty canvas offers Paste Mermaid or DOT and Write source, and the toolbar Source button shows its name.
- 424d4f6: Keep a group's fill inside its border where a line crosses it, and draw touching parts of a soft group as one seamless tinted region.
- a33dc44: Copy image in the editor puts only a PNG on the clipboard. Pasting gives the rendered diagram and never SVG markup as text. Copy SVG markup still copies the markup.
- 58f2712: A long group title wraps to the content width when no word would break, so the frame no longer widens to 240 px around a narrow column. A folded flow puts sibling branches that wrap into the next row last, so their wrap lines cross no sibling edge. draftably vary offers compound-flow for a grouped spring or grid root, and ranks a variant first when it removes most bends at a similar width or is much smaller with shorter lines.
- dc74563: Edge labels keep clear of soft-group titles. A label that would hide other lines in a bundle wraps narrower or takes a clear pocket on its own route.
- f7e76e2: Lines keep clear of group titles and sit in the middle of narrow gaps. A line into a member's top passes beside its group's title instead of round the group, so a chain of single-box groups reads straight down. No line runs through a soft group's title text. A lone line between two group borders runs down the middle of the gap. `check --metrics` notes `crossing-detour` when a raised `crossing-penalty` sends a line on a long detour to avoid one crossing.

## 0.16.0

### Minor Changes

- 884a002: Add code nodes: shape=code with a <<TAG heredoc body, drawn in JetBrains Mono with exact indentation, sized to the listing, with wrap, line numbers and check notes for long or cut-off lines.
- ad2c8a9: Color code nodes by language: `lang=sql`, `python`, `ts`, `js`, `json`, `yaml`, `sh` and `diff` color keywords, strings, numbers, comments and names in each theme's own colors at 4.5:1 contrast, and diff lines get green and red bands.
- 57965e9: Name line ranges of a code node with `range sql.copy1 lines=3-6 "label"` or `match="regex" span=n`. A range draws a tinted band, a margin bar and a label without moving anything, and `sql.copy1` works in `edge` (the line meets the range's middle line), `note near=` and `state`.
- 43dd8ff: Read a code node's body from a file with `src="queries/orders.sql#L10-L40"`, relative to the `.draft`. `lang=` and `start=` default from the file, the viewer redraws when the file changes, and every export inlines the code so an exported image opens on its own. The static app draws a placeholder that names the file, and `check` reports a missing file, a range past its end and a path outside the served folder.

### Patch Changes

- ff50b9a: PNG export now draws each theme's own fonts: mono and serif titles and labels no longer fall back to Inter.
- 6a0cd1e: Document code nodes on every docs surface: a Code page in the docs sidebar, a "Code behind a step" recipe, the `src=` safety limits, and a `code-review` example with SQL, a diff, named ranges and edges that end on a range. The docs site's `.draft` highlighter now reads a code node's body as text, not as statements. The `code-wrap` and `code-clip` warnings now read "1 line wraps" and "1 line is cut off". A refused `src=` path in the CLI now names the `.draft` file's git root (or its folder) instead of "the folder draftably serves".

## 0.15.0

### Minor Changes

- df6625b: The Mermaid sequence import writes what each message is: a solid arrow is a call, an open arrow is a send, and a dotted line is a reply that names the call it answers. It turns activation bars on when each bar in the source runs from a call to its reply, and it no longer writes kind=async for a sequence.
- df6625b: Sequence diagrams say what each message is. An edge takes message=interaction, call, send, reply or outcome, answers= makes an edge a reply to the message it names, and an action line draws work one participant does as a box on its lifeline. The drawing adds a key for the marks in use. Headers are compact, a label between distant participants sits in one gap clear of every lifeline, and a long phase label wraps. `layout root sequence activations=on` draws an activation bar on a participant from each call to the reply that answers it; bars are off by default. Every sequence says under its drawing that rows show order, not elapsed time. A note on a message stays inside the phase band of that message. In the editor, Tab and Shift Tab insert a message, Alt with an up or down arrow moves one, a selected call shows its reply, and the Inspector has a switch for activation bars.

### Patch Changes

- 1ae7385: The editor works out the frame round the drawing once per change, however many parts of the canvas read it. A glide or a drag placed the notes three times a frame before.
- 9f233d7: A click activates its canvas even without a pointerdown or focusin before it, so with two editors on a page, Enter on one editor's focused Fit button no longer fits the other.

## 0.14.0

### Minor Changes

- 10e1ade: Diagrams now follow a dark page. On a page whose `color-scheme` allows dark, `<draft-diagram>`, `mountViewer`, `<draft-editor>` and `mountEditor` draw a source in the default theme (no `theme` line, or `theme drafting`) in a dark variant of the default theme: graphite surfaces, light text and lines, and the same color families stepped for a dark page. It has the default theme's type and spacing, so every box stays in place. A change of scheme, such as a class on the page that sets `color-scheme`, switches the drawing at once. The viewer draws nothing again: its SVG holds both schemes as `light-dark()` colors. The viewer's frame defaults follow the scheme too, and so do the editor's controls (panels, menus, the zoom control) unless the element sets its own `data-theme`.

  A page that declares no `color-scheme` stays light, also on a dark system, so a light-only site never shows a dark diagram. A dark-mode site opts in with one line: `color-scheme: dark` on its dark class, or this to follow the system setting:

  ```css
  :root {
    color-scheme: light dark;
  }
  ```

  To keep a diagram light on a dark page, set its scheme:

  ```css
  draft-diagram,
  draft-editor {
    color-scheme: light;
  }
  ```

  Another theme in the source (`fieldnotes`, `signal`, `ink`, `blueprint`), a `theme-color` line, or a color on the `theme` line keeps the file's colors everywhere. The editor no longer adds a `theme drafting` line on its own. `renderSvg` still draws light by default; its new `colorScheme` option takes `'dark'`, or `'auto'` for `light-dark()` colors.

### Patch Changes

- 7ac4e4c: `<draft-editor>` now sends `draft-update` for its first source and for each source update, as `<draft-diagram>` does. Its result is an `EditorUpdate`: a commit has no `value` or `diagnostics`, and a source that does not parse is an `error` with a `DRAFT_PARSE` diagnostic. The element's `status` is then `error`. The editor's `draft-diagnostics` now holds that parse error too, before its slot warnings.

  The editor also sends a cancelable `draft-link` when the user presses a link mark, with `{ itemId, href, target: '_blank' }`. Call `preventDefault()` to open the link yourself. The editor sends no `draft-render` or `draft-itemactivate`: a press selects an item, so listen for `draft-select`. The events table now says which element sends each event.

  A slot name with an unknown prefix, such as `bdy:api`, now adds `DRAFT_SLOT_UNKNOWN` and shows nothing. Before, its content drew over the item.

  Breaking for TypeScript: `HostEvents['update']` is now `UpdateResult | EditorUpdate`. On a commit, `value` may be `undefined`: check it, as in `detail.status === 'committed' && detail.value`.

- d3dd542: A press on the editor's drawing now moves focus into the editor. Before, a focused field outside it, such as a `data-draft-input` field in a `<draft-diagram>` slot, kept the focus: Backspace and Delete edited the field, not the selected node. A press on a field, or on content marked `data-draft-input`, still keeps its own focus.
- 912a4f5: The agent skill has a section on embedding diagrams in a web app: the route by who draws, the
  install line, `host.css`, the Vite 5–7 setting, event props, content on nodes, server rendering,
  and the no-bundler and CDN route.
- db18254: The framework components pass every other attribute, such as `data-theme`, `id` or `aria-*`, to
  their element. Before, React, Solid and Svelte dropped them with no warning, so
  `<DraftEditor data-theme="dark" />` stayed light.

  The Svelte components no longer write `options="[object Object]"` on their elements in server
  HTML. `DraftEditor` sets its other attributes in the browser, so its server HTML has none.

  Event props can cancel. `onLink` and `onContextmenu` (`@link`, `onlink`, …) receive the event's
  `detail` with a `preventDefault()` that cancels the DOM event, so
  `onContextmenu={e => e.preventDefault()}` stops the browser's menu with no listener on the
  element. `@draftably/runtime/host` exports `hostDetail(event)` and the `HostEventDetail` type for
  the same purpose.

## 0.13.0

### Minor Changes

- f98d285: Draw group members that inherit the group's color as pale cards, and key their legend swatch to match
- e539e30: Draw the lines after a node title's first line break as a smaller, muted detail line
- 7348833: Give the boxes in a column layout the widest one's width, so the column's edges line up
- e46dd29: `size id width= height=auto min-height=N` puts a floor under a node's auto height, for a host that puts more than the title in a node. It works for boxes, diamonds and `cells` members, and an editor resize that changes only the width keeps `height=auto` and the floor. The editor's scene draws its lines unfilled and its labels centred without the editor's stylesheet, and its link marks no longer load the editor's state.

### Patch Changes

- 34c0845: Keep near-fitting group titles on one line, and stop a dashed side input from ranking a box a solid edge already places
- c0f7e7c: Nest the ports of lines that share a box side, so a fan in or out does not cross itself
- 244f9e3: Correct the SVG link docs: exported links show no tooltip
- 0f0df75: Draw notes and sequence panels on a dark panel in dark themes, so their text reads
- 54a5098: Keep each edge label on its own line, sliding along it first, and step beside it only when another line or label would crowd it

## 0.12.0

### Minor Changes

- 544be76: `layout` and `route` from `@draftably/runtime/graph` take React Flow and Svelte Flow graphs under `reactFlow` and `svelteFlow`, and return them in the same shape: nodes with positions relative to their group and sizes, edges with routed paths and label boxes in `data.draftably`. `route` routes the lines again where the nodes are now, so lines follow a dragged node.
- dbf251a: Add drop-ins for other layout libraries to `@draftably/runtime/graph`: `DraftablyELK` takes and returns ELK JSON like elkjs's `ELK` class, `dagreLayout(g)` lays out a graphlib graph in place like `dagre.layout(g)`, and `draftablyLayout` registers a Cytoscape.js layout. `layoutSync` lays out without a promise, and `fold: 'never'` keeps a long drawing in one row.
- f170a08: A large `flow` (40 or more forward lines) now lays out and routes like a layered layout: each line that skips ranks gets its own corridor between the boxes of the ranks it passes, and every forward line follows a planned route, out of the bottom (or right) of its source and along its own track in each gap. `layout()` on a new 100-node graph with 127 lines takes about 20 ms instead of 280 ms, with fewer crossings and bends, and full routing of the same graph about 0.1 s instead of 2.6 s. A flow whose ranks cross more than twice per line keeps the router's searched routes, which cross less there. Smaller diagrams draw as before.
- 9260ac2: `flow` lines each object up with what it connects to in the rank before, and widens a gap between ranks until each line that turns in it has its own lane. Trees and dense graphs draw with far fewer crossings and bends, and route several times faster: a 63-node tree has no crossings and lays out in about 0.3 s instead of 5 s. The router's grid search is also about a third faster, with the same routes.

### Patch Changes

- a998382: `draftably pdf` and the viewer's PDF export no longer start Chrome. PDFKit draws each page from the same SVG, with the bundled fonts, selectable text, working links, bookmarks and attached sources, so PDF export needs no browser. A contents page now holds only the rows that fit, so `--page fit` and `--page slide` covers no longer cut off the last entries.
- 2f625b2: Route lines faster, with the same routes as before. The router skips line pairs that are too far apart to meet, compares segments as plain numbers, scores a candidate against other lines only while it can still win, and counts totals once per pass. A 100-node chain routes about 7 times faster, a 60-node tree and a 100-node DAG about 5 times faster, and a node with 16 children about 2.4 times faster.
- 6a10c1e: PNG export (`inspect --png`, `compare --png`, `--clipboard` and `vary`) no longer starts Chrome. The CLI draws PNG files itself with resvg and the bundled fonts, so the export works with no browser installed and no Chrome window flashes open.
- 7259d8c: `flow` orders the objects in each rank so fewer lines cross. It sweeps down and up the ranks and swaps neighbours while a swap removes crossings, as layered layouts do. A 100-node graph with 127 lines now draws 77 crossings instead of 113.
- c3e8f25: New app icon: two nodes joined by an elbow edge, which reads clearly at favicon size.
- 1ff30f9: The router skips detours that must cross other lines sooner. It counts the crossings a detour cannot avoid before it scores the detour, so `layout()` on a new 100-node graph with 127 lines takes about 30% less time again, with the same lines.
- e8754d1: The router draws the same lines faster. It tries candidate paths best first, builds a side's detours only when they can still win, and stops scoring a path once it has lost. `layout()` on a new 100-node graph with 127 lines takes about 40% less time.
- 3eba208: Route fresh graphs faster with the same drawings. The router reuses crossing bounds for each port pair and counts crossings once per search grid line.
- b4a84ab: `layout({ svelteFlow })` keeps each node's CSS `style` string and takes Svelte Flow's own `Node` and `Edge` types. Before, it spread a style string into an object, and Svelte Flow lost the node's style. The `@draftably/react` README now links to the drop-in layout guide.

## 0.11.0

### Minor Changes

- d31241d: The editor selects, edits in place and saves every piece of canvas text: sequence message labels, notes, legend rows, phase labels and soft group titles. Drag a note beside another shape, container or message to move it; the file gets its new near= and side=.
- a337f9d: The editor shows the open file's .draft source in a Source tab beside the canvas. It follows moves, Tidy and inline edits, and has Copy all.
- e935ae2: New `footnote` statement: a block of entries under the drawing, above the legend, with optional markers that labels point at as [1]. Notes and footnotes take [label](href) links that join config link-base= and stay clickable in the Editor, SVG and PDF.
- 0eaa8ac: The Source tab is editable. A valid edit redraws the canvas and saves the file; an invalid line keeps the last valid drawing and shows its error at the line. Press ` to open the tab.
- eb75538: New `draftably migrate <files|folder|glob>` rewrites flowchart and sequence `mermaid` fences in Markdown as `draft` fences. Other Mermaid charts stay. It prints a dry run with the importer's warnings; `--write` applies it, and `--accept-lossy` also converts fences with warnings.
- b03caa4: Add a native asynchronous SVG runtime facade with structured diagnostics, detached diagram summaries, validation, bounded resource overrides, cancellation checks, and XML text validation. Shared CLI rendering remains the current SVG writer.
- 652ec7c: Share the native SVG writer with the runtime. Add scoped inline IDs, safe HTTP(S) links, optional source metadata, and bounded SVG output. Version font family names by their bundled files and metrics. CLI exports keep authored links and embedded fonts.

### Patch Changes

- 2eb469f: Flow edges leave boxes on the right or bottom and enter on the left or top in a directed layout. Lines into members of a group that another line targets are no longer drawn along the member's border. A line to a group meets the group's side near its own line. A line out of a group crosses the title band when the way round reads backwards. `check` warns when a line has to leave or enter by a backward side.
- e063456: The viewer's editor state is per diagram, and an embeddable editor (mountEditor) can put several live canvases on one page.
- 29effde: Selecting a diagram, object or layer no longer changes its text weight, so long titles keep their wrapping and the list does not move.
- fe01bb5: The guides for every package moved to draftably.dev/docs, and each package README now links there. The Emphasis states page draws each state live.
- ba5f518: A line that runs between two sides, such as a container wall and a box or two container walls, now runs midway between them. Before, it could hug one side. Two lines on one side of a box, pill or circle now sit evenly about the side's middle more often, also when one of them is a straight line to another box.
- 81e76a8: `@draftably/editor` now holds only the editable canvas. It no longer bundles the Mermaid and D2 importers, the import dialogs or the app's panel state, so the package drops from about 20 MB to 1.7 MB unpacked. Importing it no longer reads the window size or writes to localStorage. A mounted editor keeps its canvas shortcuts; app-only shortcuts, such as the command palette, stay in the app.
- ae7bf20: An edge label too long for the gap between two boxes now stays inside their group and clear of other lines, instead of sitting on the group's border where another line crosses it.
- 5e6adc4: SVG exports name the drawing for screen readers: the root `<svg>` has `id="draft-svg"`, `role="img"` and `aria-labelledby` pointing at its title. Layout and embedded source are unchanged.

## 0.10.0

### Minor Changes

- 7a7ad49: check warns when a drawing is too wide to read in a page column and suggests fit=slide; vary ranks such a file for --fit slide. A layout line now ignores a setting it does not take, and a repeated layout line replaces the earlier one; both are warnings instead of errors. The agent skill says where diagrams are read.
- 127d456: The Editor's layout buttons say what they do. Improve is now **Tidy**, and **Lay out again** (Shift L) sits at the top of the Arrange panel and in the Layout menu. It replaces "Reset to the recipe" and "Rearrange from scratch".

### Patch Changes

- 2279452: A skip line that arrives at a diamond whose facing point already holds another line now comes down onto the diamond's top point, so the two lines no longer cross or loop over the diamond.
- 3fd351d: check warns when direction= on the layout root line keeps fit= from turning a drawing that stays too wide, and says to remove direction=.
- 6adc664: Under compound-flow and layered, a tall group that only receives lines no longer stacks on the group that calls it and leaves half the drawing empty. Two lines from one group to different targets are now routed instead of drawn straight through other boxes.
- 3e723ee: A node title with explicit line breaks now widens its box so each line fits on one row, instead of wrapping again into ragged lines. Wrapped node and group titles break into near-equal lines, and a short token such as the unit in `< 5 s` no longer sits alone on a line.
- 3849923: Edge label backgrounds match the surface under them. A label is one card in the fill under its center, and it no longer keeps the group fills of an earlier layout or file, so it never shows as a gray or split box.
- c498d06: Lay out again on a file with a `legend line` entry. Improve, Reset to the recipe and resize relayouts no longer fail with "Legend entries need a color family."
- ec02aa6: draftably is now released under the MIT License. The package includes the LICENSE file and sets `"license": "MIT"`.
- 8621133: Remove hover tooltips from the editor and exported SVG. Shapes, connections, ports, handles, link marks and the file list no longer show a tooltip or card on hover. Accessible names stay on `aria-label`.
- c45aa8c: Layout notes wrap inside their panel instead of scrolling sideways, and a toast shows centered so it no longer covers the right panel.
- d7dc128: A shape resize in the Editor no longer writes `stay` lines for the objects around it. The layout moves them to make room, and no "gave way" layout notes appear right after the resize.

## 0.9.0

### Minor Changes

- ce7f656: Open DOT, Mermaid flowchart and D2 files as editable native diagrams in the browser.
- 066a132: Add a read-only DOT import command that creates native diagram files and reports unsupported meaning.
- 43791be: Edges take `head=` and `tail=` with `arrow`, `none`, `triangle`, `open-triangle`, `diamond`, `open-diamond`, `circle` and `cross`. The canvas and the CLI draw the same marks. The inspector has a control for each end. Mermaid `--o`, `--x` and `<-->`, DOT `dir=` and `arrowhead=`, and D2 `<->` and arrowhead shapes now import as these marks instead of a refusal.
- 2c8e51c: The Editor's Layout lab and routing menu are now one Arrange tab beside Properties. Direction and Format show what the file says and preview a change at once, with no engine to pick. Every engine and routing value stays under Exact layout and Exact routing. Line corners moved to Appearance, the Layout menu is shorter, and Enter keeps a preview.
- 1ed934b: Press ⌘K in the editor to search every command, the folder's diagrams and the examples by name or
  by what they do, and run one with Enter.
- 3b78d10: Compare opens on the current drawing beside up to three alternatives that really differ, chosen from every engine. Each card says what it gains and costs in measured terms, repeats are dropped, and a drawing with a blocked line or an overlap comes last. Connections compare exact routing values, each card fits its own view, and method lists and parameter grids moved behind the options button.
- 0537b28: The editor has a menu bar: File, Edit, View, Layout and Help. File changes with where you are. With
  a folder open it creates diagrams in that folder, lists recent ones and exports the folder; without
  one it opens and saves files. Examples and every layout tool have one named home, the toolbar keeps
  only drawing tools and Tidy positions, and Edit disables commands that need a selection. ⌘O goes
  to a diagram when a folder is open.
- 791dd10: The editor's sidebar and inspector can be resized: drag the edge, use the arrow keys, or
  double-click to reset. The width is remembered. Diagrams and Objects now share one sidebar as tabs,
  so they no longer take two columns.
- 360d66e: A Before panel now draws the old shape, count and message order. `draftably compare` writes `was-shape=` and `was-count=` on `~` lines and a `was-order` line in a sequence, and `check` validates them. An image with panels lists any change it can't draw beside the Before label.
- 722777d: Wrap long connection labels in flow diagrams at about 140px, and start a new line at each `\n`. Gaps grow to fit the wrapped label, so a diagram with long labels draws narrower and a little taller.
- 47b1fa6: A long subtitle now wraps to the drawing's width (360px to about 70 characters) instead of widening the frame. `check` warns `heading-prose` on a subtitle that wraps and on a note with no `near=`.
- 5379c8a: The legend can now explain line styles with `legend line dashed "meaning"` and `legend line solid "meaning"`. The key runs left to right under the drawing and wraps only when it passes the drawing's width. `check` warns `legend-missing` when a legend leaves an accent color without a row, and notes `legend-lines` when dashed and solid lines appear with no line row. A diff legend counts shapes and lines apart: `5 added · 5 lines`, not `10 added`.
- 74c452a: Import Mermaid flowcharts and D2 graphs into new native files from the CLI.
- c1e3d86: `draftably import` and the editor's text import now read Mermaid sequence diagrams. Block branches become phase bands, with a warning, and notes anchor to their message.
- 9ddd801: A sequence `note` can now anchor to a message with `near=<message id>`. `side=right` (the default) and `side=left` place it in the margin level with the row, and the panel grows round it. `side=above` and `side=below` look for a clear spot along the row. A note never moves a lane or a row. Deleting a message or participant keeps the note's text and moves it under the subtitle.

### Patch Changes

- 54f4ee7: Show only the fields that apply when a sequence participant is selected in the Inspector.
- a8cd3de: Draw straight lines between two columns of grouped boxes. When each box faces one box in the group beside it, the box moves to its partner's line.
- f1bdf2e: The docs now say when to pick each layout engine, add a Fix a layout path, and match the Editor's routing menu names.
- 2f210ce: Use lowercase draftably in documentation, the website, editor labels, and CLI messages.
- c55b150: Make room for an old line label in a flow comparison, and draw it on its own line in Before.
- ff5e015: The editor toolbar and start screen now show the draftably logo, which links back home, and the site's Playground, Docs and GitHub links. The landing page offers to continue the diagram kept in this browser.
- 51e4a7e: Keep a short marked line whole where another line crosses it.
- 466766a: Make room for an old message label in a sequence comparison, and draw it above its line.
- 2483e83: Stop layout passes, the timeline and the brush from writing positions into a sequence.
- 0b35a7c: The Arrange panel answers a click at once on slow drawings, keeps its buttons at full height, and explains its buttons with their shortcuts. Its counts read correctly for one crossing or bend, and picking a format no longer moves the controls below it.
- f6bca86: `vary --try direction` works on a file with no `layout` line. `check` no longer warns about a cell
  marker, and `check --metrics` counts every warning that it prints. The parser now refuses
  attributes that had no effect: `kind`, `detail` and `priority` on nodes and groups, `importance` on
  edges, and `kind=data`. The hosted Editor no longer offers Export PDF.
- c607e0e: An unquoted URL such as `href=https://example.com/path` now keeps its path. Before, the `//` started a comment and `check` reported nothing.
- b82d70d: Keep Playground edits on immediate reload without overriding incoming shared links.
- 058fd34: Clarify that returning to Playground opens its separate copy.
- c647624: Compare fits a phone with Close always in reach, and tooltips now appear inside it and every other dialog. Cards name each method once, reserve Apply while drawing, and show cut-off text on hover. Enter applies a focused drawing, and the sidebar uses plain words.
- 55c445c: The editor's Compare sheet computes its candidates in parallel, so a full sheet finishes in about a quarter of the time.
- 18d3956: Compare now counts label collisions. A candidate with a connection label on another label, a shape, a group title or a line, or a title too long for its shape, says so on its card, marks the spot on the drawing, and ranks behind a candidate without one.
- 90647fa: `draftably compare` now marks a line when any attribute changes. It also lists changes with no old version to draw, such as a new shape, a changed layout or a new message order, instead of printing `No changes.`
- 648bbc1: Compare no longer moves cards under the pointer while results arrive, and the grid keeps its columns. Overlay offers Apply only for a drawing that can change, numbers its layers in order, and returns the sidebar to how it was.
- 900da88: Add D2 graph mapping to validated native source. Runtime controls and import entry points follow in a later change.
- 6d9ef67: The CLI reference in `draftably docs` uses commands that a reader can run, and the Examples section lists every example.
- c13e879: The language guide in `draftably docs` has headings for notes, links, shades, the legend and side-by-side panels. It lists the values and ranges of more attributes, and its Refinements and Emphasis states samples run as whole files.
- 931f8fb: Arrange now hides tools a sequence or cell diagram can't use, previews connection presets alongside direction and format, and can return a line from an engine to its built-in recipe.
- 97c2f02: The editor's diagram list is denser: one line per diagram, folders that fold, and search that
  marks the matching words. The full path shows on hover, and the folder name above the canvas links
  back to all of its diagrams.
- f14d9b8: Tighten the editor: a denser Inspector, one tooltip everywhere, folders first and remembered in the diagram list, a Save as file command for examples, and a toolbar that stays on two rows at 800 px.
- 8efddd0: The editor's buttons, menus and form controls have a new look: graphite keys with a pressed state,
  tighter corners and softer shadows. Violet now marks only what is selected on the canvas.
- 562e9b5: Properties now offers only what the open diagram can keep. In a file, it hides emphasis, bends, label positions, icons, start and end, and container settings that were refused after a click, and Snap no longer says it was not saved. Alignment is one row of icons, a group links to Arrange, and the toolbar has one sidebar button.
- 6972e2b: Toolbar buttons in the editor now show an instant tooltip with their name, shortcut and what they
  do, on hover and on keyboard focus.
- 978c451: Changing a layout engine keeps the line's `fit=` and `direction=`. A `direction=` beside `fit=` now holds, so `fit=` only tries folding. The layout preview shows the line that Keep will save and how many hand placements it removes. Compare no longer offers settings that a diagram file ignores.
- d72e684: Drop the empty side margin of a message note from comparison and state panels.
- 506ff0e: Hovering a diagram in the files list now opens a card to the right of the sidebar, so it never covers the list. It waits about half a second, then shows the full title, the subtitle, the path and when the file changed. Moving to the next row switches the card at once. Leaving the list, scrolling or pressing Esc closes it.
- 7d03d01: The hosted Editor no longer requests a local workspace that does not exist there.
- 869fc25: Add the first DOT import adapter and native source validation. The import command and editor controls follow in later changes.
- 425f0ae: Slide a bend when no straight run of a flow line is wide enough for its label, so a long label sits beside one straight run instead of across a corner.
- 624fafc: Layout actions in the Edit menu state what they change, with the scope from the live selection, and how to reverse them. The Layout tools docs compare them.
- e8c972a: Add Mermaid flowchart parsing and conversion into validated native diagram source. Import controls follow in a later change.
- 7a76d11: The Editor shows where work is kept on phone-width screens.
- d973a6b: Native edge declarations accept directed=false for undirected connections. Formatting, visual edits, comparison, layout projection, and SVG output preserve the flag.
- cfa1f11: New from an example opens one blank draft from every entry point. The draft has its own name and no longer promises a browser save it does not make.

  The start dialog opens at once. Example thumbnails draw one at a time as they scroll into view.

- 54d916b: Removed objects in a diff now stay readable: a paler red fill, a dashed red border and a − disc on the corner, with no strike-through. Set `config strike-removed=on` to strike removed titles through again.
- 6b6151f: Draw sequence diagrams on colored lanes without canvas-colored patches. Line breaks, message label cards and participant headers now take the lane color under them, and the outer frame is gone when lanes already hold every participant.
- 3fae469: Sequence diagrams now draw what the file says. Root and group `order` both apply. A phase must be a run of consecutive messages, a message must end on a participant, and a band needs a participant. Distant labels and self-messages get their full room, and plain headers get a visible outline. Deleting a message or participant cleans its phase, and a drag saves a lane order. Changing the theme keeps the subtitle, notes, legend and states. In any diagram, the editor can now delete a selected connection while the Inspector is open.
- 61ccd09: Space activates a focused Editor button again. Space-drag still pans on the canvas and after a toolbar click.
- 1819b87: The Editor's start dialog names `npx draftably open`, the command a visitor can run.
- f0777d2: The Editor status bar shows the running Draftably version.

## 0.8.0

### Minor Changes

- 304a7b2: The viewer draws the export frame: the title and subtitle above the drawing and the legend under it. Double-click the title or subtitle to edit it, and drag the frame's right edge to widen it; the width saves as diagram width=N. A first open in a small window now fits the diagram.
- 51dd609: The viewer copies a diagram to the clipboard: Copy image (⇧⌘C, the export menu and the canvas right-click menu) writes PNG, SVG, HTML and SVG text in one copy, falling back to what the browser accepts, and the toast names the formats. With something selected it copies only the selection. Copy as gives SVG markup, the .draft source or a link. One export dialog for PNG, SVG, PDF and Copy shows a preview and remembers scale, background and heading. `inspect --clipboard` puts a PNG and the SVG text on the macOS clipboard.
- ce5b6ae: Viewers from draftably open stop after 2 hours with no open tab or when their folder is deleted, and the CLI notes on stderr when npm has a newer version (checked once a day; DRAFTABLY_NO_UPDATE_CHECK=1 skips it).
- 1ea8aca: draftably docs prints the language guide that ships with the CLI: its contents, one section (docs legend), or all of it.
- 4393e15: New `draftably pdf <files|folder> -o out.pdf` writes one vector PDF of a diagram set: a page per diagram (or per state with `--states`) with its heading and key, `--page fit|letter|a4|slide`, `--order given|name|title`, a cover and contents with `--title`, bookmarks, and each file's source attached. `check`, `extract` and `open` read a PDF's sources back (`out.pdf#name.draft` names one). The viewer has Export PDF… in the export menu and a PDF button in the files panel to pick, order and export several diagrams.
- 59d0134: New `note "…"` statement: a sentence on the diagram that never moves the layout. Without `near=` it sits in the frame under the subtitle; `note "…" near=id side=below|above|left|right` places it beside an object in free space after layout. Notes wrap at 280px (`width=` changes that) and draw in the viewer, `inspect --svg` and exports. `check` warns `note-overlap` when an anchored note has no clear spot.

### Patch Changes

- 666998f: The viewer shows the draftably mark on its start screen and in the browser tab.
- 337c0c7: The editor keeps unsaved edits to an example or a Playground diagram in browser storage. A reload brings them back and says so.
- cc8fcb7: A layout preview that does not fit the visible canvas is now fitted, so the whole result shows next to the layout panel.
- 74994ef: The viewer opens source shared from the playground in a #s= link as a scratch copy.
- 15cd3ac: The editor's File menu starts with New diagram and lists the same curated examples as the Playground. The layout test cases move to a closed section at the bottom.
- 93ffbae: The language guide's Rules table renders as one table, and its full examples are tagged `draft` so the site draws them.
- ec1bff2: `count=` takes a short symbol as well as a number: `count=N` draws a `×N` badge on the stack, for "one per item" when no real number fits.
- bb573bf: Routing is about twice as fast on large diagrams: each line searches near its two boxes first and the whole drawing only when that fails. Some lines take slightly different paths.
- bcae043: A node dropped in the viewer keeps the place it was dropped. It is saved `near` a neighbour it lines up with, and a node under another in a layout that reads down is saved below it, not beside the node across the gap. When that `near` would draw it somewhere else, the drop saves a `stay` at the exact point instead, and the saved message offers "Keep exact position".
- c064b52: The viewer now calls itself draftably in the page title and start screen.
- 60d4b2b: The viewer's debug API waits for the canvas before exporting, and adds ready().
- a2760db: The editor's File menu and shortcuts dialog link to the Docs and open the current source in the Playground. An example opened from the Playground offers Back to Playground.
- 432ceea: check warns when a legend swatch's shade matches none of its family's nodes, and names the shade to add (legend-shade).
- 80485f5: In a compound-flow layout, a group member with no edge to another member now sits across where its outside neighbours are. Two outcomes fed by one node in another group sit together on that node's side, and their return lines run side by side.
- 698b1e9: A bare quote inside a quoted string now fails with its line and column and suggests `\"`. The language guide and agent skill list the escapes: `\"`, `\\` and `\n`.
- be079ef: Diamonds are always square. A long question grows the square and wraps wider, a `size` line keeps the larger side, and `check` notes a diamond much larger than the shapes around it.

## 0.7.0

### Minor Changes

- 79bb1f2: `check --metrics` prints what `vary` measures (size, aspect, crossings, bends, line length, warnings) and warns on crossing edges, detours, stranded nodes and an extreme aspect, or one far from `--fit <shape>`. `inspect --json --metrics` adds the same numbers as a `metrics` object.
- 4b813f2: Add `draftably set <file> <id> key=value…` (change a declaration: `label=` or any attribute, `key=` removes it), `rm <file> <id>…` (remove nodes, groups or edges with their edges, refinements and state mentions; a group's members move to its container) and `mv <file> <old> <new>` (rename an id everywhere). Each rewrites the file through the formatter and runs `check`.
- 5e128e4: `check` takes several files or a folder, prints each line with its file, and exits 1 if any file fails (before, it checked only the first file). Every command prints its own help with `--help` instead of running (`open --help` no longer starts a server), and `--version` prints the version. `check --quiet` leaves out info notes. `inspect --png` and `compare --png` print the image size, and `--max-width <px>` caps the image width.
- 233cee3: `edge … constraint=false` draws and routes an edge without letting it rank or order anything, so a feedback edge no longer pulls its target's section below its source.
- 52206a5: In a grouped `layered` or `compound-flow` layout reading down, a group whose chain is at least 1.5 times as tall as every other column folds into side-by-side columns when that makes the drawing smaller. `fold=never` on the `group` line keeps it in one column.
- 53c4885: An edge may end on a boxed group: `edge e owner -> questions "owes"` draws the line to the group's frame and ranks the group like any other end. A soft or frameless group, or a group around the other end, is still refused with a reason.
- 28303e7: `layout root … fit=wide|slide|square|page|tall` aims the drawing at an image shape: compile also lays it out reading the other way and with folding on and off, keeps the layout closest to that shape (the file as written wins a tie), and names the choice in an `info` note.
- 9301ac2: `near id ref` accepts a `ref` inside a sibling group: `id` goes beside that group, lined up with `ref`. An edge to a group now names the group's members to connect to instead.
- 6213217: `draftably open` reuses a viewer that already serves the folder: it prints that viewer's URL and exits instead of starting a second one. `open --status` lists running viewers (URL, folder, version, pid), and `open --replace` stops a viewer, for example one left from an older version, and starts this one. Viewers register in `~/.draftably/viewers`.
- b839b0e: Sequence diagrams draw on a framed panel with outlined participant headers and a thin color stripe instead of solid fills. A top-level `group` now gathers participants into a light column band (before, groups were an error), and a new `phase id "label" message ids…` statement draws a run of messages as a row band with its label in a tab at the left.
- 037a92d: Sequence diagrams take about a quarter less room: message labels wrap to about 170px and sit just above their arrow in a slightly larger type, participants are spaced for the wrapped labels, short participant titles get narrower boxes, and rows are tighter. A self-message's label sits beside its loop.
- be1527d: `check` warns (`[relaxed]`) when a `near`, `stay` or `nudge` gives way by 16 px or more, instead of an `info` note. `format --drop-stale` removes those refinements and stays the arrangement outgrew. `size id width=… height=auto` fits the title's height at that width, so a size line survives label edits.
- 8ce5b22: `config link-base=` may be a URL, such as source pinned at one commit: relative `href`s join it, open as web links in the viewer and are written that way into SVG and PNG exports.
- 10c63e1: `vary` prints a line per variant to stderr as it finishes and takes `--budget 60s` to stop trying new variants and rank the ones found. On a `lanes` root, `--grid` and `--try engine=…` now try engines (the lanes stay as `v0`) instead of refusing. `vary --help` prints help instead of reading `--help` as a file.
- 03d0d78: A long group title wraps to its members' width (up to three lines) and its title band grows taller, instead of the title setting the group's width on one line.

### Patch Changes

- 5cd00ce: Routing a busy diagram is about 40% faster: the crossing repair stops after four tries, where every repair that helped in the test diagrams was found.
- bd8086f: Opening, reloading or switching back to a diagram you have opened before is near instant: the viewer keeps each compiled file and its routes in the browser across reloads and tabs.
- afab665: Route connections about 2.8 times faster on large diagrams, with identical lines: one search where a short one used to fail and start over, and each step checks only what lies on its grid line.
- e908dc6: The viewer no longer routes a large diagram file on the page itself: it draws quick routes at once and shows the full ones from the engine worker, routing each change once. Grid view and returning to a drawing reuse routes already computed.
- da8dbbf: Dragging a box in a nested group no longer freezes for a second: a quick route could escape round the router's group walls, millions of pixels out, and placing its label along that line stalled the page.
- 2994cbf: A change to a large diagram file shows in a fraction of a second: the viewer draws the new layout with quick routes as soon as it is laid out, then the full routes.
- bcc0116: The link mark on a `diamond` or `circle` sits against the shape's top-right side instead of floating at the empty corner of its bounding box.
- 6b2019e: An edge's canvas-colored halo is drawn only where it crosses another line or a group's frame, not along its whole length, so lines inside tinted groups no longer look doubled. Edge labels keep their own background.
- 9934574: The viewer's Grid view of emphasis states pans and zooms: the wheel zooms and a drag pans every panel together, so the same region is compared across states. A click without a drag still opens a state, and **Fit** shows the whole panels again.
- 676e340: Engine layouts no longer depend on how objects are named: where the connections leave a choice, file order decides, so renaming an id no longer moves it (or the groups around it). A scope's `order` line now overrides file order under engines too; before, `order` did nothing under `engine=layered`.
- b2e1b81: The viewer marks a box placed by a `near`, `stay`, `nudge` or `pin` line with a small pin inside its corner (filled when pinned) instead of a "Manual" or "Pinned" text tag above it. Hovering the pin names the line that placed it.
- 8176e1b: Routing is about twice as fast with identical results (a 28-shape diagram drops from 9.1 s to 3.8 s in `inspect`), which speeds up `check`, `inspect`, `vary` and the viewer's first draw. While dragging in the viewer, quick routes reuse each line's sides from the previous frame instead of searching every line again.
- 9356ccf: The agent skill says when lanes, sequence diagrams, cells and emphasis states fit and when they don't. `check` notes on stderr when an installed copy of the skill (in `.claude/skills`, `.agents/skills` or `~/.claude/skills`) differs from the one this version ships, with the command to update it.

## 0.6.0

### Minor Changes

- 143251a: Cells can form a table: `columns=N` fills rows of N cells with shared column widths, and `span=N` covers several columns. Lines meet a cell on its outer side, and reach a cell inside a grid across the cells around it, ending in a dot.
- bd419ad: Add `layout <group> cells`: a group's nodes touch edge to edge under a title band, for sequences such as the parts of a request. `shape=marker` marks a seam between cells, and lines can end on any cell.
- e688453: `check` reports drawing conflicts as warnings: a line through a box or a group title, overlapping boxes, a label on a box or another label, and a box outside its group. Each warning names the refinement line that caused it and a fix. `check --hints` shows how far each refinement moved its target, and `inspect --json --hints` adds the unrefined `raw` position of every moved node.
- c44e1d0: New theme palettes. `drafting` is the new default: navy ink on cool paper with drafting blue and marker gold. `ink` replaces `mulberry`, `blueprint` replaces `midnight`, `fieldnotes` now pairs indigo with terracotta, and `signal` uses Okabe–Ito's color-blind-safe hues. Rename `theme graphite`, `theme mulberry` and `theme midnight` lines to `drafting`, `ink` and `blueprint`. Amber and orange stay bright with dark text at shades 400–500, and change marks differ in lightness so they read for red-green color blindness.
- 2ff30bc: PNG and SVG exports carry their `.draft` source. `draftably extract` reads it back, the other commands accept an exported image in place of a `.draft` file, and the viewer opens a dropped or pasted export as a diagram. `--no-source` and an export menu checkbox leave the source out.
- 28a96a0: A `config` line holds file settings: `link-base=` sets where relative links start, and `editor=` picks the editor file links open in (`vscode`, `cursor`, `zed`, …). `check` warns about a file link that does not exist and suggests the path it probably meant.
- d41d3fe: `inspect --svg --states` (and `--png`) draws every emphasis state as its own labelled panel in one aligned grid.
- d713423: The viewer shows a file's emphasis states as chips over the canvas. Pick one, or step with `[` and `]`, to draw it in place; **Grid** shows all of them side by side. The chosen state is kept in the URL (`?state=`), never in the file.
- 2fa4dd6: `state id "label" ids…` lines name emphasis states: the listed nodes, groups and connections draw in focus and the rest fades (`rest=plain` keeps it and rings the focus instead). `inspect --svg --state id` draws one state. States never move anything.
- 2f58775: `inspect --svg` and the viewer's SVG export draw the link mark, give each link a tooltip and a hover outline, and tag each object with `data-id`. File links become paths from the diagram's folder; the viewer's SVG export now keeps links at all.
- 51edc02: Linked nodes and containers show a ↗ mark. In the viewer the mark opens the link: a URL in a new tab, a `.draft` in the viewer, or a file path in VS Code, with `path:42` opening at that line. Relative paths start at the diagram's git root.
- 0d84670: Cells can draw byte and bit layouts: `unit=byte` or `unit=bit` gives every unit one width, so `span=N` is a field's size. A ruler numbers the units, long fields run on into the next row, and `span=var` draws a field of variable length.
- 8c8f18e: Add sequence diagrams: `layout root sequence` puts every node in a row of participants with dashed lifelines and draws each edge as a message on its own row, in file order. Adds the `login-sequence` example.
- e9a1f93: Add `frame=soft` and `frame=none` on groups. Members lay out as if the group line were not there, and the group draws as a light tint behind them (soft) or not at all (none). `check` reports `soft-overlap` when a tint covers an object outside its group.
- 1a86116: Add swim lanes: `layout root lanes` makes each top-level group a lane and ranks every step across the whole drawing, so one rank is one column across all lanes. `direction=down` sets the lanes side by side. Adds the `support-lanes` example.
- 61405c6: `vary` also suggests dropping refinements that `check` blames for conflicts, drawing change marks as `compare` panels, and softening groups for fewer containers. `check` no longer reports `node-overlap`, `outside-group` or `edge-through-title` for soft and frameless groups, whose tints lines may cross.
- b5cb444: Add `draftably vary`. It tries layout and routing variants that suit the diagram's shape, measures each one (crossings, bends, size, warnings, movement) and ranks them against the file as it is. It writes a contact sheet, one PNG per variant and `variants.json`. `--apply <id>` (or `--apply best`) writes the chosen variant's lines into the file and checks it.

  `vary --try key=a,b` sweeps exact settings (two `--try` make a grid; `--try key` alone uses the viewer Compare's steps), `--grid` sweeps the main engines in both directions, and `--scope <group>` varies one group's layout line.

  `vary --fit wide|slide|square|page|tall` aims for an image shape, `--prefer compact|stable` changes what ranks first, and `--from <id>` searches around a variant from the last run.

### Patch Changes

- 0441ade: In the viewer, dragging a cell among its group's cells reorders them and writes the group's `order` line, and the inspector has a Span field for cells.
- cb66113: A layered or flow run that fits the canvas without its edge labels no longer folds when the labels make it slightly longer.
- 89d4771: Layered and compound-flow layouts no longer rank a group past a node that its members feed and that feeds them back. The group now sits where its first member ranks.
- 7ded53c: A compare panel now trims each container to its remaining members on every side, so a container that lost its top members no longer keeps an empty band above them.
- 5738658: Switching between open diagrams no longer routes connections twice, so a file opened before shows at once. A hovered file link starts compiling before the click.
- 942f8d5: Keep a soft group's members side by side in each rank, leave room for its tint and label, and draw the tint as one rectangle when it covers nothing else, or as the members joined by strips. `check` notes `soft-split` when members cannot be joined.
- 91675cd: Select a soft group in the viewer by clicking its tint, and drag the tint to move its members; each member gets a `stay` at its new place.

## 0.5.1

### Patch Changes

- ead0b11: `draftably compare` now keeps a node that moved to another container in its old container in the older panel: the old node and its lines are removed under `<id>-was`, and the new ones added, so the merged drawing shows the move.

## 0.5.0

### Minor Changes

- 2172d0b: compare takes direction=right|down to set panels side by side or stacked, and otherwise picks the arrangement nearest aspect= (1.6).
- c9266f2: draftably compare old.draft new.draft prints one file holding both versions, with + - ~ change marks; --write saves it and --svg draws it.
- b20773e: A compare "before" "after" line draws a marked file as two aligned panels in exports, with every unchanged object at the same place in both.
- 1f74e5b: inspect and compare take --png <file> [--scale N] to save a PNG, rendered by an installed Chrome or Chromium.
- 25599b3: Exports draw the diagram title, and a new subtitle line, above the drawing so a copied image stands alone.
- 370f54b: Nodes take count=N to draw as a stack with a ×N badge, and nodes and groups take href= to link from exported SVGs.
- 6dcb3dc: Mark node, group and edge lines with +, -, ~ or . to draw a change: added, removed, changed or context, with matching legend rows.
- 9176af7: New `legend family "meaning"` statement (optional `shade=`): one row of a color key per line, in file order. The viewer shows the key in the canvas corner in the diagram's own colors, and `inspect --svg` and the editor's SVG and PNG exports draw it under the drawing. A legend never moves anything. The agent skill and the language guide ask for one legend line per color used.

### Patch Changes

- 73d9931: Comparison panels now reuse the merged drawing's line routes, so every line both versions keep runs in the same place in each panel. The change key is one row with counts (`3 added · 1 changed · 2 removed`), and `draftably compare` prints the same counts on stderr.

  `draftably compare` now splits an edge that joins different objects into a removed and an added line, so the older panel draws the line it had, and it names nodes or groups that moved to another container.

- 8d708e6: In a downward engine layout, boxes in one rank now share their top, so wrapped titles or a taller theme no longer leave a row with ragged tops.
- e480e9b: Side-by-side panels shrink to fit their own version: containers that lost members get smaller, and nothing moves out of alignment.
- da925dd: Layered layouts keep the declared order within each rank unless reordering clearly removes crossings, so adding a node no longer reshuffles the rest.
- 2be823d: Viewer stays that no longer fit a grown diagram (two anchored boxes now landing on each other) are ignored with a stale-stay note, instead of sliding one under the other.
- 2f9cd29: A gap inside a group widens where a line leaving or entering the group would otherwise turn through the label of an edge crossing that gap. It gets a standoff each side, 20px per extra line through it and, between rows, each label's height, so the line passes clear of the label.
- 969908b: A collapsed container keeps its title where the open frame had it, with the shape count under the title. In a diagram file, collapsing or expanding is a view change: it no longer runs as an unsaved edit (and no longer shows "That change is not saved to diagram files"), draws at once with quick routes and swaps in full routes from the worker. The frame grows or shrinks over 200ms and revealed shapes fade in, unless the system asks for reduced motion.
- 801e458: After an edit in a diagram file, the viewer compiles and routes the new version in a long-lived engine worker instead of on the page, and keeps quick routes on screen until it arrives. A drag no longer freezes the page for the layout and routing of the whole file.
- 2e69ef1: The router repairs crossings between pairs of lines after routing: it reroutes one line with the
  other as a wall, or routes them in the other order, and keeps the pair when the drawing costs less
  and no line comes to enter from below, by a far side or with a U-turn.
- 21ff8fb: Lines meet a diamond at its four vertices, one line per vertex, leaving a full standoff out
  before they turn; a further line takes a free side vertex instead of a slanted face. A fan out of
  one side with more lines than full-gap ports spreads on that side at a 12px pitch, where that
  makes room, before it opens a second side, nested so the lines don't cross. Lines fanning out of
  or into one side may run 10–16px apart in the gap beside it, so a tree's third child no longer
  pulls its line out of the parent's side.
- 8056067: Nested groups of one color family are drawn in stepped shades (100, 200, 300; 900, 800, 700 in Midnight) instead of one repeated fill, and a node whose shade is within two steps of its own-family container moves three steps past it. `check` notes more than four accent families (`many-colors`) and members that repeat their container's family (`color-matches-container`). The language guide and the agent skill give concrete color rules: two to four accent families with a role each, no red-next-to-green, color the outer group and let members inherit.
- 00c1762: Connections draw over a canvas-colored halo, so where a line crosses a container border (or an earlier line) the border breaks and the connection reads as the stronger mark. Container borders are thinner and partly transparent (1px at 65%); a selected or hovered container still shows a full border.
- f15a642: Edge labels are placed together once every route exists, instead of one by one as routes are
  drawn. A label keeps clear of lines drawn after it, of other edges within 8px, and of other labels
  within its own height; labels that have a clean spot are placed first, then one repair sweep
  moves each to its best spot given the rest. On an upright segment a label can shift off-centre
  to clear a parallel line while its own line still crosses it.
- 62f6397: A folded flow keeps a side branch with its source. A box that would start the next band only
  because its source ends the band before (such as an "on failure" upload after the last proof)
  now sits at the end of its source's band, lined up with it, when that shortens its lines and the
  band still fits. Cuts are also scored by how far the edges they create run back along the gap,
  not only by how many there are.
- b7dc866: When a served folder has diagrams in sub-folders, the start page and the diagrams panel offer a **Folders** order that groups diagrams under their folder, nested folders indented beneath their parent.
- bbfe27d: Shapes, containers and lines show on hover that they can be dragged or picked: a shape lifts with its ring, a container's border and a line take the accent colour.
- df57bb2: Editing a title in place now happens on the object itself: the editor takes the shape's face (or a container's title band, or a connection's label) with its fill, text color, font and line height, grows with the text instead of scrolling, and hides the drawn title underneath. Below about 12px text it draws larger around the same center so it stays legible.
- cd65cea: Connection labels keep about 10px clear of boxes when their line offers such a spot, so a label no longer sits pressed against a shape it doesn't belong to.
- c33439d: A connection between a box inside a container and something outside it now leaves (or enters) the container by the short way and runs outside, instead of travelling along the container's inside: the router charges a line's run inside a container that holds only one of its ends, beyond the shortest way out.
- 29704d4: A packed drawing (`compound-flow` or `layered` with groups) no longer flattens into a strip. When it is wider than the canvas and more than five times longer than it is deep, its longest group folds into rows, one group at a time, so the groups keep their order; only when no group can fold do the groups wrap into rows like text. A group that only receives lines, such as an upstream API, now sits beside the group that calls it instead of in a rank of its own past it. `fold=never` on the root engine keeps one line.
- b6c4a15: Connections follow the reading convention more often: arriving on a box's bottom costs extra (right side and leaving by top or left slightly), and a route that enters or leaves by a side facing away from the other end also pays for the loop it draws. Lines that went round a group to come into a box from below now come in from the top or left.
- 03333c7: A return or skip lane no longer turns through another edge's label. When the label in the gap
  beside its target reaches across the turn (down a column), the lane arrives square on the target's face toward
  the lane instead of running through the label's text.
- 4ab72dd: A flow orders each rank by where its connections point: siblings, groups included, sit in the
  order of their neighbours in the rank before, as `layered` orders nodes, instead of in declaration
  order. A group fed by another group sits on that group's side.
- bf4994e: Pressing or clicking a shape no longer redraws every connection: quick routing starts only once a drag actually moves, so lines stay put while you select.
- d8495cc: Opening a diagram from the start page or the diagrams panel, going back to the start page, and the browser's back and forward buttons switch files in the page instead of reloading it, so the screen no longer flashes blank. A pending save finishes first. Files changed in the last week show the day and time instead of only the date, so a Recent list of same-day files reads in order.
- bcaeab1: A line may now cross a group's title band straight across, into any member, when going round the
  group would make it more than 1.75 times as long. It still never runs along the band or through the
  title. A line that leaves or enters by a side facing away from its other end is routed again once
  the edges after it have settled, so it takes a facing side that has since come free (state/ →
  model/ in a stress layout no longer climbs over its neighbours).
- d137202: The mouse wheel zooms the canvas around the pointer without a modifier, in steps of about 18% a notch; Shift + wheel pans and a pinch still zooms. Holding Cmd while moving the mouse no longer zooms. Fit leaves the drawing about 92% of the stage and never zooms past 100%.

## 0.4.0

### Minor Changes

- 22883f0: Edges keep a 20px standoff from box sides and stay off group borders, and stacked neighbours in a tight gap connect through their facing sides instead of hooking round. New `routing standoff=` setting (0 turns the band off).
- 1966827: `flow` keeps a loop along its direction: only the edge that closes the loop runs backwards,
  instead of the whole loop collapsing into one column or row. A long run of ranks in `flow` or
  `engine=layered` now folds into rows (or columns) that each read from the start once it is wider
  than the canvas and more than three times longer than it is deep. `fold=never` keeps one line.

### Patch Changes

- fc4cbe6: Routes look drafted on purpose: ports on a shared side sit symmetrically about its centre, and fans out of one side turn on one line where that keeps lines apart.
- d0755d3: Edge labels stay on their own edge: flow, column and engine layouts widen a gap to fit the labels that cross it, and a label no longer lands on another edge, a group border or far from its line.
- f521a91: Folded flows read like wrapped text: a fold keeps each decision with its branches and each loop whole when a cut of similar balance allows, and the edges from one band into the next return along evenly spaced lanes in the gap between them instead of looping separately.
- 0ad8d64: Ports on a side now centre about its middle even when a straight line has to slide with them: the
  tidy pass accepts the small standoff cost of the shift, turns the other lines a full standoff out
  from the side instead of hugging it, and never trades the move for a new hug.
- 803f062: Groups now fit their contents with the same padding on every side, instead of a 260px minimum width that left wide gaps on the right. A group still grows to fit its title, and `min-width`/`min-height` still win.
- 594ccde: Frame the whole drawing in `inspect --svg`, workspace thumbnails, SVG and PNG exports, and fit to
  content. Connections that loop outside the shapes, their arrowheads, and their labels no longer get
  cut off at the edge.
- 9d79011: Groups arranged by `compound-flow` or `layered` are packed tight. Members of a group rank by the connections between them, so a chain inside a group reads as one straight row or column instead of stepping diagonally across the drawing's rank columns. Each rank still keeps the engine's order. Sibling groups keep one gap across the drawing, wide enough for the lines that pass between them.
- edf45e6: Adding a side exit or note beside a step no longer refolds a long flow. A node with no way out that shares its rank with another is left out when the fold decides how many bands to cut, so the bands, cuts and order of everything already there hold.
- 00eea33: Labelling or relabelling an edge no longer refolds a long flow. The fold's rows and cuts are planned without edge labels, so every object keeps its row; labels only widen the gaps they need, and a row is added only when the labelled rows run more than a quarter past the canvas.
- 759f230: Labelling an edge that turns between two rows no longer widens its gap when the label fits on the edge's run between the rows, clear of every box. Only the gaps whose labels have nowhere else to go widen.
- 6cc8a26: Returns and skips in a flow take planned lanes outside their row (or column): out of the side
  facing the lane, along it, and into the target's side that faces back toward the source, one port
  gap off centre. The router also prefers a line into a perpendicular side over a U-turn into the
  same side it left from.
- 334a496: Groups grow a routing channel where lines have to travel inside them (a member boxed in by its
  neighbours, or a link between children that can't go straight across), so lines run a full
  standoff from members and borders instead of squeezing through the inset. Lines no longer
  cross a group's title band except straight into or out of a top member, and the router's
  search now keeps its standoff from boxes and borders.
- 28ff13b: Fans stay on the side that faces their other ends: a node's second and third connections to one side spread along it instead of looping round to a far side, and an edge arrives on a target's far side only when the facing sides are blocked.
- db2e7fa: Lines keep the full `standoff` from group borders instead of half of it, and only a group's title blocks its header band. A line between stacked groups now drops straight in beside the title instead of riding the border 10–15px away.
- 7678890: Routes no longer carry tiny steps. A step under 12px between two parallel runs straightens by sliding one run onto the other's line, moving its port when the side has room, and a fold's wrap edge now runs straight out to its lane instead of stepping 7px past its stub.
- d62e85a: A line that leaves a box and turns to run alongside it turns a full `standoff` out instead of at the 13px stub, so it no longer hugs its own box.
- 63635a8: In a layout with a declared `direction`, forward edges leave and enter along it: a downward tree's edges run from a parent's bottom into each child's top, turning on the rank gap's midline, instead of arriving on a child's side.
- 3c06939: Switching the theme no longer moves the drawing. Nodes are laid out on slots measured in the default theme and drawn at the theme's size in their slot, so rows, order and positions hold; a slot grows only where the theme's node is larger than the gap around it can absorb.
- 0306b95: Node titles no longer break in the middle of a word. A long identifier breaks where its parts meet (`annotation` / `Commands`, `src/` / `viz/`, `code-` / `annotations.md`), and a node without a `size` grows wider, up to twice its default width, so a word with no such break (`installed?` in a diamond) stays whole.

## 0.3.1

### Patch Changes

- 2e4409a: Close live file-update streams when leaving a diagram and reconnect when a cached page is restored. This prevents rapid diagram switching from exhausting browser HTTP connections and stalling navigation.

## Unreleased

### Patch Changes

- Close live file-update streams when leaving a diagram and reconnect on cached-page restoration, preventing rapid switching from exhausting browser HTTP connections.

## 0.3.0

### Minor Changes

- d4019cb: draftably open puts your diagrams first: the start page shows every diagram in the folder as a live thumbnail (examples move to a closed section once you have files), and the editor has a Diagrams panel (F, ⌘P to search) for moving between files. Both lists pick up files the CLI or an agent writes without a reload.

## 0.2.0

### Minor Changes

- 57c021f: Add an agent skill for writing `.draft` diagrams. `draftably skill install` copies it into
  `./.claude/skills/draftably` (`--global` for `~/.claude/skills`, `--dir` for another skills folder,
  `--force` to replace a copy), and `draftably skill print` prints it. The repository's `skills/`
  folder also lets `npx skills add byronwall/draftably` install it.
- 22a53ba: Diagrams have themes. A `theme` line picks Graphite (the default), Fieldnotes, Signal, Mulberry or
  Midnight and can override padding, corner radius, title and annotation fonts, and the canvas, text
  and connection colors. Colors come in families with numeric shades from 50 to 950 (`color=blue
shade=800`); `theme-color` lines adjust built-in shades or define new families such as `brand`.
  Titles wrap with bundled font metrics, so the viewer, `inspect` and both SVG exports agree, and
  exported SVG files embed the fonts they use. Explicit `size` lines are now kept exactly; a title
  that no longer fits is reported instead of growing the node. `teal` and `orange` are now their own
  colors rather than aliases of `mint` and `amber`.
- Diagram files use the `.draft` extension, and the bundled example is `examples/checkout.draft`.
  The file contents are unchanged, so rename existing `.meld` files to keep using them.
- 0b071ae: A `.draft` file can arrange a scope with one of the editor's layout engines
  (`layout root engine=layered rank-gap=96`) and set the router with a `routing` line. Engines run
  from scratch on every compile, so the same file always draws the same diagram.
- The viewer's layout tools work while a `.draft` file is open, and their results are saved to the
  file. Rebuild and Compare write the scope's `layout … engine=` line, and the routing menu writes
  the `routing` line. Improve, timeline steps and brush strokes save the new positions as `stay`
  lines.

### Patch Changes

- 56bded1: `draftably open` now uses the first free port from 5180 instead of failing or sharing a port with
  another `localhost` server. An explicit `--port` that is already in use, on IPv4 or IPv6, is an
  error, and `--port 0` picks any free port. The `Viewer:` line always shows the actual URL.
- c6545c1: Keep the first title entered for a new connected shape. Make New diagram open the creation screen in file mode and name the save and export menu for assistive tools.
- 11d137d: Place connection labels clear of nearby shapes when the line is too short. Dock layout and property panels so Fit uses the visible canvas and layout previews keep their camera controls available.
- 73edb51: Separate Tidy positions from Automatic layout, add diagram type choices, and put engine tuning under Advanced layout settings. On phones, keep Add, Connect, Properties, Fit, and More visible. Show properties below the canvas and keep one panel open in smaller windows.

## 0.1.0

### Minor Changes

- Publish the draftably CLI with a bundled viewer and two-way diagram file editing.
