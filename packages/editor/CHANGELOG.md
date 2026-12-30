# @draftably/editor

## 0.23.1

### Patch Changes

- f782d44: The editor keeps separate local edits when you open two independent copies of the same diagram. Reopen the same copy to recover its unsaved edits in that browser.

## 0.23.0

### Minor Changes

- 54e593f: A new theme, bare, draws icons and words with no boxes, on quiet lines. Boxes and pills fit their words, so a diagram takes much less room, and a color still draws its box or its arrowhead. It follows a dark page. Its two new parts are settings for any theme: boxes=none and line-ends=none.

  A line that leaves a service icon downward now starts a little lower, clear of the name.

- e0b83c9: `lines=curved` on the `theme` line draws connections with wide curves in place of square corners, in any theme. The routes, boxes and labels stay where they are, and a curve opens only as far as the boxes, labels and other lines around it allow.
- 98575ed: PNG exports keep their source on X. An opaque PNG now has at most 256 colors and holds the source in its color profile, so a picture saved from X can open again, and the file is about 60% smaller. A transparent PNG, or a slide with a photo, stays full color. The `--for-posting` option, **PNG to post** and **For posting** are gone: every export does this. A slide's pixel strip now sits on the slide's own background; before, it was a thin see-through band.
- 6aebef3: A drawing can show levels without boxes. `size=large` and `size=small` set the size of a node's icon and words, `shape=dot` with `count=N` draws N small dots, and `icon=` on an edge draws an icon before its label. `stagger=on` on an `engine=tree` layout drops every other child of a wide family one row, so a tree that reads down is narrower.
- cba6d4c: A line whose `from=` or `to=` side has no clear path now uses another side there and keeps its other end, instead of drawing dashed and red through its boxes. `check` names the line (`side-ignored`), and also reports any line that still has no clear path (`edge-blocked`).
- 614b2e8: A new theme, shelves, draws icons and words on pale panels, one panel per group, with no outlines. Its two new parts are settings for any theme: group-line=none, and spacing=tight for smaller default gaps and less padding in a group. The bare theme uses tight spacing too.

### Patch Changes

- 65df833: **Release all** in the editor now resets a hand arrangement completely. It removes box sizes, group `min-width` and `min-height`, line sides (`from=`, `to=`) and `align` lines along with the positions (and a group's `flow` or `column` line that held only a size), so the diagram goes back to automatic layout. It says what it removed, one Undo restores it, and it is offered when only sizes or sides are left.
- 36b5fce: Tail marks (`tail=arrow`, crow's feet and the rest) now point the right way in PNG output.
- bae5b02: Two lines that go there and back between two boxes no longer cross when one box is dragged to the side. The router now moves both lines together, so each one turns on its own corner. `check` no longer warns about the sides of such a pair.
- ca143af: Changing `direction=` in the text after a drag now draws the clean layout. Before, the positions saved around the drag held the boxes in the old row or column, and `check` reported nothing. Each position a drag saves now ends in `when=down` or `when=right`, and it holds only while its layout reads that way. An ignored line is named in a note, the next drag replaces it, and `format --drop-stale` removes it. A line without `when=`, which includes every drag saved by an earlier version, holds in either direction as before.
- ead8faf: `draftably vary` is faster, and recommends the same layouts. It does not route a move whose boxes are too close together. The compiler also reuses a layout that the engine has already worked out for the same input.

## 0.22.0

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

## 0.21.0

### Minor Changes

- f9e8400: A new theme, cards, draws compact left-aligned cards with icon tiles, boxed line labels, dashed group frames with the title on the frame, and a dotted page. Each part is also a setting for any theme on the theme line: icon-style=tile, title-align=left, edge-labels=pill, group-line=dashed, group-title=border, grid=dots and detail-font=. The Appearance menu in the editor lists them.

### Patch Changes

- 910a318: The outline of a drag in a row, a column or swim lanes now comes from the layout of the file that the drop saves. It is in the right place when a connection has a label. Boxes dragged from two rows show an outline in each row they reorder. A swim lane dropped on another lane takes a place beside it, and no longer goes into it.
- 809da9a: A container that you collapse or expand while a layout pass runs on a file keeps that state when the pass ends.
- 7d7900d: A label beside an upright line now gets room across the flow. When labels on upright two-way links stood far from their lines, the layout moves the columns apart so each label sits on its own line.
- 2583c57: The outline of a drag in a row or column is now the room the saved boxes take. Two boxes with another box between them are outlined side by side, and a tall box is outlined at the top of its row. A small move in a row whose `order` line lists only some boxes no longer rewrites that line. A pinned box and a free box from two rows stay together. A collapsed soft group and a box can be dropped between two pins. A swim lane dragged out of the line no longer adds position lines to the file.

## 0.20.2

### Patch Changes

- 8f5a004: A layout of a drawing with a collapsed group now lines its neighbors up with the group's card. A group around it grows only to fit what it shows. Before, both followed the hidden contents. In the editor, a group that you expand also makes the groups around it grow when it does not fit.

## 0.20.1

### Patch Changes

- c4b1bbe: Export the whole diagram by default when one object is selected. The last shape or line you draw stays selected, so Export PNG showed only that piece. With two or more objects selected, Only the selection is still on.
- 3ff6b13: The editor uses sentence-case labels, drops the left accent bar on selected rows, and has one filled button in the Arrange panel.
- 8a4e842: Make the first diagram easier to start: a click in the middle of an empty canvas places the shape, the picked tool keeps its icon, a new diagram asks first only when there is work to replace, and a diagram from the Playground is called a draft, not an example.
- 813870b: Say how to write a connection when a line uses a bare arrow. `Browser -> API`, an edge without an id, and an unknown node now each show the line to write.
- 66cdd22: The label of a short dashed line that leaves a group now sits beside the line. Before, it covered the group's frame and the start of the line.
- 6858b89: A drag in a row or column now saves what its preview showed. A collapsed group between two pinned boxes is refused or saved the same way in both. A pinned box and a free box dragged together keep their distance. A dragged pair lands in the slot the preview drew, and a drag that keeps the order shows no slot. In swim lanes, a pinned lane can be dragged to a new place, and a drag that does not pass another lane saves nothing.
- 79c1b16: The Connect button waits for both shapes. It used to start from the selected shape, so the first connection after drawing a box pointed backwards. The C key still starts from the selection.
- 2ff870c: `fit=` no longer picks a drawing more than twice as large as another one with nearly the same shape. A 19-box graph with `fit: "wide"` went from 4426×2102 with 10 blocked lines to 2170×1194 with none.
- 09716db: Include the available space in slide overflow measurements. Distinguish column overflow from individual block overflow.

## 0.20.0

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
- f3a11f1: Two editors with the same text no longer change each other's icons, folded groups or lanes when one redraws.
- ea310ef: check prints a crowded-view fix only when its slides fit at slide type; when none fits, it says so
- 6ac8685: An open Code or label draft no longer saves onto a different object that took its object's id after the file removed it.
- 55227b6: A line's label gets room where the drawing left none: the layout now measures labels on the routed drawing, moves a crossed or stranded label to a clear spot beside its line, and widens only the gap of a label that still has none.
- d4c1db6: A file edit that is not on disk is always kept: an empty held edit can be saved, Source text with an error blocks leaving the file, Back over a held edit keeps the file's address, and closing the page asks first.
- a189ccc: An Arrange setting the language refuses, such as Columns=2 on cells with a marker, now says why instead of doing nothing.
- d7d4d81: A file whose first source has an error opens with nothing drawn and the error named, instead of the previous diagram; an edit on the canvas while the source has an error is put back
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
- 5c0f508: Internal: routing, label placement and the CLI's image decode limit now count work through one `Budget` object. Drawings, checks and exports do not change.
- acc6b01: Write every SVG and page through one XML escape that drops control characters, so a code body with ESC or backspace exports an SVG that opens. A slide table row wider than its header is now an error.

## 0.19.0

### Minor Changes

- fc61ae3: Draw QR codes: `qr="text"` on a node draws a QR code of the text over its label, dark on light in every theme, and `qr-ecc=L|M|Q|H` sets its error correction.
- 90650ba: `draftably pptx deck.draft -o deck.pptx`, and **Export PowerPoint** in the Editor's Export menu, save a deck as a PowerPoint file that Keynote and PowerPoint open and edit. Titles, subtitles and text blocks are text boxes with their bullets, bold, italic, links and colors; each diagram, stat, quote, table and image is a picture at twice the page size; `say` lines are the speaker notes.
- 53469c8: The runtime draws slide decks, posters and documents. `renderSvg` draws one page, the first unless `page` names another, and returns every page's name in `pages`. `validate` checks such a file as `draftably check` does, where before it reported an error. A viewer shows the first page.
- 9aaf5ed: QR codes for real uses: `qr=href` encodes a node's own link, `qr-wifi=` with `qr-password=` joins a Wi-Fi network, and `qr-contact=` makes a contact card, with no hand-built payloads. `qr-size=` sets the square, `qr-style=dots` rounds the modules, and `qr-icon=` puts an icon in the middle. A node's `color=` tints its code while it keeps 7:1 contrast. Slides and poster panels take a `qr` block that lays out like an image, and the Inspector has a QR code section.
- 60cc6fc: A viewer of a file with slides or panels has Previous and Next buttons, and takes a `page` attribute or prop. A Markdown `draft` fence takes `page="…"`, and warns when a static image shows only the first of several pages. Italic slide prose no longer replaces the regular face in a viewer.

### Patch Changes

- 3334af4: A compare diagram in a poster or document panel draws as one merged drawing, as the editor shows it, unless the panel fits Before and After side by side at the same label size. A compare line with direction= keeps its panels.
- 3066584: Mounting and removing the editor no longer leaves two `window` listeners (`resize` and `scroll`) and the editor's session behind each time.
- 6569390: On a poster or document, a click on a panel's diagram makes it editable in the editor: its boxes select, drag and take Inspector edits, as on a slide. The other panels draw as they print.
- f576c75: On a poster or document in the editor, a click on the title or subtitle picks the title band: the Inspector edits the deck title and its subtitle lines.
- 0b74274: Report a problem from the Playground or an edited scratch copy or file without saving first. Reports carry the current drawn source with words hidden by default; confirming opens the prepared report page without waiting for link compression.
- 2c3575f: A deck's PDF opens on its title slide: each slide prints once, whole, with no contents page and no bookmark sidebar forced open. `draftably pdf` and the Editor's PDF export share new options: `--contents` adds a contents page (it no longer comes with `--title`, which now only names the PDF), `--builds` adds a page per build step (the old default), and `--notes` prints notes pages, each slide above its `say` lines on Letter or A4. A slide's QR code of a web link is a link in the PDF and SVG, and a document's contents and bookmarks name each page by its panels.
- cb318d3: `draftably url` takes `file.draft#page` for a file of slides or panels, and the hosted service draws it: its image URLs, short links, REST API and MCP tools show the first page, or the one `page` names.

## 0.18.0

### Minor Changes

- ea11d54: The editor edits a slide's text, stat, quote, table and image blocks, its title, subtitle, speaker notes, steps and arrangement from the Properties tab.
- 665727d: Edit a slide's diagram in the editor: select, move, connect, rename and arrange its boxes, and each edit is written into that slide's section of the deck.
- 0eeee53: Report a problem on a slide: `draftably report deck.draft#why@2` sends one page, the editor reports the page on screen, and the report page draws a deck with a Page list.
- a588cf5: The editor edits print pages: click a poster or handout panel, or a block in it, to change it in Properties. Export of a deck page (SVG, PNG) now draws the page as draftably inspect does, images included.
- 5c517f8: The editor opens a deck, poster or document: it draws each slide at its page size, as draftably inspect draws it, with a Slides list in the sidebar, the build steps over the canvas, PageDown and PageUp between slides, and the slide in the URL.
- 36b05bd: Boxes you drag stay put. **Lay out again** now keeps them and says so: a bar reads "Kept 3 boxes where you dragged them", and a dashed outline shows where the layout alone would put each one. Click an outline to release that box, or **Release all**. The Arrange panel lists the boxes placed by hand, with **Release** for each one.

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
- 788838a: New `draftably reports list|show|group|link|state`: triage diagram reports as an admin from the shell, with an admin API key in DRAFTABLY_API_KEY and no MCP connection.
- 4c3d349: Editor: Quick extend on a mind-map branch or reporting line keeps both halves in the tree, and Connect to a topic that has a parent saves a cross-link
- 363c9db: Editor: a selected shape shows four 8px corner squares and edge strips for resizing, and its connection ports sit inside the box as rings that grow into a + (click adds a connected shape, drag connects). Hover shows an outline only.
- 9f70e4f: A label on a short dashed line steps beside it, so the dashes and the arrow show instead of reading as a solid line (#880).
- c4c30f0: A box whose side faces more lines than it has room for grows along that side, so every line meets it there instead of looping round a group to another side (#849).
- 511a497: `check` warns `empty-group` for a group nothing names with `in=`, and `indent-ignored` for an indented `node` or `group` line under a group with no `in=`. `format` keeps that indentation until the line says `in=`.
- 9ea29c9: Swimlanes: when three skips and the normal input meet one diamond, the extra skip ends on the diamond's side with its own arrowhead instead of sharing one.
- d6b0744: Editor: a note, footnote or legend row edit is not saved onto another row when a row above it, or the row itself, was removed meanwhile
- 7c08598: An edge label in a gap too tight for it no longer sits across its group's frame: it takes the nearest clear spot inside the group, or just outside it (#755).
- 6ec99ac: Compact resize no longer runs slower than fresh routing on isolated row pairs: it skips the shared grid when every line is already as short and clear as rounding allows, and gives way to fresh routing past a grid setup budget (#753).
- c744b02: A line no longer circles a group or the drawing to dodge a crossing, at the default crossing-penalty or a raised one: past 1.3 times a clear route that crosses, the line takes the crossings (#879).
- 7835232: Org charts: a reporting line label of three or more lines stays on its own line. A drop straight down leaves room for the tallest label, and stacked leaves with labels sit far enough apart that two labels never read as one.
- 106d4a1: The editor now draws an object whose ID is `prototype`, `constructor` or `__proto__` where the CLI draws it. Before, it drew the object at the top left, and Tidy failed.
- dc61e90: Editor: Connect between two table rows that share a row line draws one line at once, not two until the redraw
- 03f38f7: A line that leaves past the end of a folded row, to a box below its source in the same column, now turns into its target at the near corner. It no longer jogs right, drops and jogs back (#851).
- 4a211bd: A pin, stay or nudge on one box no longer turns off the extra label room of a near hint elsewhere in its group; dragging a box keeps its neighbours' labels on their arrows.
- 4478704: A link between two rows on the same side of one card now routes as a U outside the card instead of coming back blocked (#750).
- 65c281d: A report names the app that made it. The CLI's and the editor's report link carries `cli 0.25.0` or `editor 0.25.0` to the page, which sends it with the report; a file opened on the page is `site <release>`. The service stores it (migration 0008) and shows it in get_report and the admin page.
- 27a4545: Edges take a color: `edge d1 saving -> conflict "second change" color=rose` draws the line, its arrowhead and its label in that family, and `shade=` picks the shade. `legend line solid "Failure path" color=rose` draws a colored line in the key. `check` warns `legend-missing` for an edge color with no key row, counts edge colors toward `many-colors`, and warns `line-color-in-diff` when a file with change marks or a `compare` line ignores an edge's color. Each line's paint is decided once (status, then a ring, then a fade, then its color) and every reader draws it: the export, the viewer, timeline links and slides. A timeline link now takes a ring and a change mark's color as a routed line does. Where any fill a colored line's route passes over would hide it, the line, its end marks and its label sit on a canvas casing. A slide keeps a colored line row when a line on the slide or on any of its build steps draws in that row's ink, so the key does not change between steps, and the viewer's deck page now draws a view's `focus=` and its faded stub lines as the export does. A collapse keeps a merged line's color only when every merged line wears it. `compare` drops a removed line's color when the newer file no longer defines it, instead of refusing both files.
- 9a85fb2: The editor's Layout picker now highlights the active type and names an engine that drives the layout. A drag after you delete every refinement by hand reuses the `# Layout refinements` header. A new user sees the inspector open on a wide window.
- 1da411e: A line between two cells of one `cells` group leaves one cell by a free side and goes round the outline to the other, instead of running back through the cells (#905).
- 54228e3: Org charts: Compare draws each line as the version that holds it does. A changed link keeps its arrowhead, and a second line between two people stays a link.
- 0f56e37: Flow: a box with no inputs now sits one rank before the first box it feeds, not in the first rank, so its line no longer runs across every rank before its target. When a fold would end a band with such a box and start the next band with its target, the box moves to the next band, before its target.
- c92d398: `engine=grid`: boxes joined by directed lines now take their places from the order of the lines, so a chain draws on one line instead of a staircase. Under any engine, a group with its own layout line (such as `cells` or `column`) moves as the box that layout draws: the engine no longer lays out its children at a size the drawing never has.
- 18d8653: A Mermaid syntax error now names the line of the text you sent, past any frontmatter. It named the line counted from the diagram, which is lower.
- ca59b92: `validate` takes the `links` policy `renderSvg` takes, so its drawing checks see the document as rendering does, with the links it drops removed. A host that renders and then validates the same source with the same policy routes it once, not twice.
- 5025a9b: A report keeps the bug the sender saw. It now carries the sender's drawing (each box and line, under the hidden ids) next to the hidden source, and the editor's Report a problem sends the editor's own drawing, so a bug in the editor's layout or one keyed on ids reaches triage. `report --keep-ids` keeps ids as written (off by default; the page has a "Keep IDs" box). `report --mark <id>` boxes a node, edge or group by your own id, with or without `--send`; on the page, a click with the Rectangle boxes what it hits. `report --dry` and the editor's dialog name the layout the check used (`layout: same (CLI layout, curated words)`), and the dialog says what the editor draws elsewhere than a fresh draw.
- 43493e8: Report polish. The page and `report --send` show the report ID (`Sent: <id>`). Hiding words now keeps each number as long as it was, and the copy says the numbers in your text are replaced. `report --dry` prints the copy alone on stdout (layout line on stderr), with `--json` (copy, layout, id map) and `--write <file>`. `report` exits 2 on an unknown option and names the closest one. The report page has − / + zoom buttons and keeps its zoom after a mark. In the editor, Report a problem works again after a save.
- 9e8cd63: Routing: drawings with many lines route faster, and every line keeps the route it had.
- 1d06cf9: `check` on a dense slide deck is faster: label placement tests each spot only against the lines near it. Every drawing stays the same.
- f0ab950: `engine=compound-spring`, `compound-flow` and `boundary-align`: the boxes of a group with no lines between them now start in the order of the boxes they link to outside the group, not in ID order. One-to-one lines between groups no longer cross where a matching order draws them with none.
- 9328731: A title wider than the drawing now wraps to the drawing's width, at 2 lines at most, so a long title no longer sets the drawing's width. A title that fits stays on one line. SVG, PNG and PDF exports and the editor's frame wrap it the same way.

## 0.17.0

### Minor Changes

- eec4576: Report a badly drawn diagram from draftably.dev/report: drop an export, mark what is wrong and send it with its words hidden on your machine. `draftably report <file>` opens that page, and the editor has **Report a problem** in Help for a diagram as it was opened. Dropping a PNG on the site now also reads its pixel strip.

### Patch Changes

- 749dc8b: Keep the viewer on the newest navigation and the live file: a file that answers late no longer replaces the file Back returned to or the start page, a late failure no longer reloads the page, a reconnect that answers late no longer clears Disconnected, a pasted object's draft never saves onto another object that took its temporary id, and a renamed or deleted timeline row leaves the drawing at once.

## 0.16.0

### Minor Changes

- c19e108: The Appearance menu sets a diagram's corner radius, title and annotation fonts, and canvas, text and connection colors.
- 120c422: Add slides: a file with a slide line is a deck. check reports each slide's arrangement and overflow, and inspect file.draft#slide draws one slide.
- c06d35d: While a box is dragged in a row, a column or across swim lanes, a mark shows where it will land.
- ab2fc04: In a diagram file, the Editor can add a note, a footnote and a legend row, and the layout notes can add legend rows and remove stale lines.
- 4223cd8: Drag the handle at either end of a selected connection onto another shape to reconnect it, in files and in the Editor alone.
- befb069: The Inspector now sets a shape's link, count and change mark, a container's frame and fold, and a connection's ranking, and saves each to the file.
- 3523604: The Arrange panel switches a group or the whole diagram between layout types (Flow, Row, Column, Cells, Lanes, Mind map, Org chart) with a live preview.
- 7dd4e01: A drag in the Editor that reorders a row, a column or swim lanes, or moves a box to another container or lane, is saved as an order line or in= with no position lines.
- 11bd73f: In a sequence diagram file, drag a message up or down to reorder it, group selected messages as a phase, and delete a phase from its label's Inspector.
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

## 0.15.1

### Patch Changes

- 6a5160b: Compact single handoffs across swimlanes while preserving spacing for cards and labels in the same lane.
- d6cc9a1: Show a selected object's relative placement rule in the editor, including which object it refers to
  and whether the layout had to relax it.
- e046dfe: Keep swimlane steps inside their final frames and leave a clear track for same-lane skips and their cross-lane handoffs.
- 8bb7b9b: Connect clear detached edge labels to their lines with curved leaders and make modest room for labels on preferred nearby nodes.

## 0.15.0

### Patch Changes

- bb29e2b: Keep a held conflict, a failed save and Offline when another file event arrives, and never save one file's held edit into another file
- 617459e: validate now gives the same notes as draftably check: layout warnings such as overlaps and links that leave a box against the flow
- 7040799: Add a `maxRouteWork` limit to `renderSvg` and `validate`: routing counts its work and, past the limit, returns a rough or partial drawing with a `DRAFT_ROUTE_UNFINISHED` warning. Edge labels on large drawings are placed faster, with the same results.

## 0.14.0

### Minor Changes

- 2a41e83: Reuse clear fixed-row routes after card resizes and check crowded layouts against fresh routing.
- 2a41e83: Add an opt-in compact search grid for fixed-row schema resizes. Use full routing on small drawings and shorten detours through the gaps between cards.

### Patch Changes

- c962cb0: Route lines about twice as fast in full quality, with the same drawings.
- e1e1531: Leave room for labels when overlapping siblings move apart.
- 29dd359: Mark edge strokes, marker outlines, and projected nodes so border audits check the drawing.

## 0.13.0

### Patch Changes

- 6d81934: Fix a rare crash in the router's corridor pass when an earlier move had reshaped a line, and keep a blocked line from a code range on that range's row.

## 0.12.0

### Minor Changes

- a2f2e89: A label on a mind-map branch or an org-chart reporting line no longer takes that line out of the tree. The line keeps its place and draws its label between the columns, so the topics or people under it stay in the chart. A label never changes which lines form the tree: write a dotted-line report or a cross-link with `kind=async`.

### Patch Changes

- 0cba7b6: When a generated lane is blocked, retry its entry and exit so the arrow can clear the boxes.
- 67a7555: Keep edge labels on short arrows when the label fits between the two boxes.
- b15b2f1: Give an arrow room beside a box or group when the surrounding space is open.
- 7dfc0c4: Keep arrowheads visible beside short labels when the text fits with less padding.
- a01426e: Draw the same arrow paths in Compare and in the editor for a diagram file.
- 91bbcf3: Reserve room for return arrows inside folded groups and keep a clear approach through their turns.
- fdd349a: Incoming and outgoing edges can exchange ports on the same box side to avoid a crossing. A straight connection can slide with both ends aligned when the other box has room.
- fb2a61c: Give a crowded arrow another route when it can clear a box or frame without increasing the routing cost.
- c5ff4ae: Keep live edge labels and routes aligned when fonts, group titles, or code captions change.

## 0.11.1

### Patch Changes

- 2370558: Share one SVG-to-PNG step between the CLI and the render service.
- ae52127: The code Editor keeps a change the file made to another field while it was open, and saves your edit on top of it. It still refuses a save when the file changed the same field.
- 4678867: A Code editor save made while the file is still redrawing now waits for the new version and applies to it, so it no longer writes over a change the file made meanwhile. A pasted table keeps its editor draft when it gets its name from the file, and a save goes to the file the edit was made in while another file opens.
- 21cbcff: The Editor draws a mind map's branches and an org chart's reporting lines as the saved file draws them after a rename, reverse, delete or quick extend. It refuses to delete a line that stands in for a table row's `->` line, and says to remove the `->` from the table's body. Timeline links on the chart now carry their edge's `data-id` in the export and the Editor, so a host can find them.
- 48bc8d6: `draftably url` prints image URLs on `https://draftably.dev/api`. The render service no longer answers on `api.draftably.dev`.

## 0.11.0

### Minor Changes

- ae3414b: New releases use the Functional Source License, FSL-1.1-MIT, in place of MIT. You can use, change and redistribute the code for any purpose except a competing commercial product or service. Each release becomes MIT two years after its release date. Versions already on npm (0.10.0 and older) stay MIT.

### Patch Changes

- 7b61ef4: PNG scaling and font naming now live in one shared module, so the hosted render service draws the same pixels as `draftably inspect --png`. Output is unchanged.
- 9d8883d: New `draftably url <file>` prints an image URL that draws the file on the hosted render service (SVG, or PNG with `--png`). The URL holds the source in the mermaid.ink `pako:` form.
- 7b61ef4: Note and footnote links now go through `links.resolve` like node links, so a host resolves every link the same way. A long-lived host keeps at most 64 palettes for custom canvas colors.
- 8753fa9: `draftably import` reads a Mermaid file whose first line is a bare `flowchart` or `graph` (no direction) as Mermaid.
- 8753fa9: Mermaid import reads labels with linkedom as well as with a browser or JSDOM document, so the hosted render service can import Mermaid.

## 0.10.0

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

## 0.9.0

### Minor Changes

- c34d585: Add table=on to code nodes: a header rule, aligned columns and right-aligned number columns, with no boxed cells.
- 4073fa0: Add timelines: `layout <group> timeline` places nodes on a real date axis as rows in bands, with open, unknown-start and partial-step spans, milestone rules, a today rule, a generated legend and an optional zoom panel. A timeline sits beside ordinary boxes, and lines join its rows to them.

  Mermaid `gantt` charts and dated `timeline` charts now import as native timelines: `draftably import`, `draftably migrate` and the `@draftably/mermaid` drop-in keep Mermaid's computed dates and draw `after` dependencies as arrows.

### Patch Changes

- 3f77d2b: PNG and PDF exports draw arrows, geometric shapes, box drawing and check marks (→ ← ◆ ◇ ✓) instead of empty boxes. The bundled fonts now carry these symbols.
- caca35c: `vary` ranks a much tighter variant with no more bends and shorter lines first, so two groups feeding one get the stacked compound flow; the editor's **Compare** cards also name a narrower or wider drawing.
- 6c536fe: Code nodes draw the characters as typed: `==`, `!=`, `>=` and `->` no longer turn into ligatures in the viewer, SVG, PNG or PDF.
- b7f43ad: A group whose title needs a wider frame than its content now centers the content, so the left and right insets match. Before, all the extra width went to the right side.
- 443cceb: A code range's label no longer covers code. When a range has a label, the code node keeps a label column on its right: the code wraps before it, and every label starts at the same x, level with its range's first line. Labels on next-door or shared lines stack onto free rows, and a label longer than about 170px ends with `…`.

## 0.8.0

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

## 0.7.0

### Minor Changes

- 884a002: Add code nodes: shape=code with a <<TAG heredoc body, drawn in JetBrains Mono with exact indentation, sized to the listing, with wrap, line numbers and check notes for long or cut-off lines.
- ad2c8a9: Color code nodes by language: `lang=sql`, `python`, `ts`, `js`, `json`, `yaml`, `sh` and `diff` color keywords, strings, numbers, comments and names in each theme's own colors at 4.5:1 contrast, and diff lines get green and red bands.
- 57965e9: Name line ranges of a code node with `range sql.copy1 lines=3-6 "label"` or `match="regex" span=n`. A range draws a tinted band, a margin bar and a label without moving anything, and `sql.copy1` works in `edge` (the line meets the range's middle line), `note near=` and `state`.
- 43dd8ff: Read a code node's body from a file with `src="queries/orders.sql#L10-L40"`, relative to the `.draft`. `lang=` and `start=` default from the file, the viewer redraws when the file changes, and every export inlines the code so an exported image opens on its own. The static app draws a placeholder that names the file, and `check` reports a missing file, a range past its end and a path outside the served folder.

### Patch Changes

- 6a0cd1e: Document code nodes on every docs surface: a Code page in the docs sidebar, a "Code behind a step" recipe, the `src=` safety limits, and a `code-review` example with SQL, a diff, named ranges and edges that end on a range. The docs site's `.draft` highlighter now reads a code node's body as text, not as statements. The `code-wrap` and `code-clip` warnings now read "1 line wraps" and "1 line is cut off". A refused `src=` path in the CLI now names the `.draft` file's git root (or its folder) instead of "the folder draftably serves".

## 0.6.0

### Minor Changes

- df6625b: Sequence diagrams say what each message is. An edge takes message=interaction, call, send, reply or outcome, answers= makes an edge a reply to the message it names, and an action line draws work one participant does as a box on its lifeline. The drawing adds a key for the marks in use. Headers are compact, a label between distant participants sits in one gap clear of every lifeline, and a long phase label wraps. `layout root sequence activations=on` draws an activation bar on a participant from each call to the reply that answers it; bars are off by default. Every sequence says under its drawing that rows show order, not elapsed time. A note on a message stays inside the phase band of that message. In the editor, Tab and Shift Tab insert a message, Alt with an up or down arrow moves one, a selected call shows its reply, and the Inspector has a switch for activation bars.

### Patch Changes

- 1ae7385: The editor works out the frame round the drawing once per change, however many parts of the canvas read it. A glide or a drag placed the notes three times a frame before.
- 9f233d7: A click activates its canvas even without a pointerdown or focusin before it, so with two editors on a page, Enter on one editor's focused Fit button no longer fits the other.

## 0.5.0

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

- 7ac4e4c: `<draft-editor>` now sends `draft-update` for its first source and for each source update, as `<draft-diagram>` does. Its result is an `EditorUpdate`: a commit has no `value` or `diagnostics`, and a source that does not parse is an `error` with a `DRAFT_PARSE` diagnostic. The element's `status` is then `error`. The editor's `draft-diagnostics` now holds that parse error too, before its slot warnings.

  The editor also sends a cancelable `draft-link` when the user presses a link mark, with `{ itemId, href, target: '_blank' }`. Call `preventDefault()` to open the link yourself. The editor sends no `draft-render` or `draft-itemactivate`: a press selects an item, so listen for `draft-select`. The events table now says which element sends each event.

  A slot name with an unknown prefix, such as `bdy:api`, now adds `DRAFT_SLOT_UNKNOWN` and shows nothing. Before, its content drew over the item.

  Breaking for TypeScript: `HostEvents['update']` is now `UpdateResult | EditorUpdate`. On a commit, `value` may be `undefined`: check it, as in `detail.status === 'committed' && detail.value`.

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

### Patch Changes

- d3dd542: A press on the editor's drawing now moves focus into the editor. Before, a focused field outside it, such as a `data-draft-input` field in a `<draft-diagram>` slot, kept the focus: Backspace and Delete edited the field, not the selected node. A press on a field, or on content marked `data-draft-input`, still keeps its own focus.

## 0.4.0

### Minor Changes

- f98d285: Draw group members that inherit the group's color as pale cards, and key their legend swatch to match
- e539e30: Draw the lines after a node title's first line break as a smaller, muted detail line
- 7348833: Give the boxes in a column layout the widest one's width, so the column's edges line up
- 45923b9: The elements are the host contract. `<draft-diagram>` and `<draft-editor>` mount once, in a microtask after they connect, and take every mount option through `options`. A new options object with the same values does nothing; callbacks, `label`, `outline`, `toolbar` and render settings apply live, and only `execution`, `render.fonts` or `storageKey` mount anew. Both dispatch every event as a bubbling `draft-<name>` event that survives a re-mount, reflect `status="loading | ready | error"`, and warn once when a second copy of the runtime loads. `@draftably/runtime/host` exports `HOST_EVENTS`, and the event types are in `HTMLElementEventMap`. Every framework package builds its event props from `HOST_EVENTS`, takes `options` on the editor, re-exports `renderSvg`, and gives the element (Svelte adds `bind:element`).

  The editor works inside a shadow root: it finds its own root instead of the page. A press on the page outside every editor, or removing an editor, stops it taking shortcuts.

- 65a875e: Hosts can read where things are drawn and hear more of what the user does. `geometry()` on the viewer and the editor returns every node, group and edge in world units, in the graph API's shapes, one object per revision (`null` for compare and states drawings); `renderSvg` returns the same `geometry` in its `viewBox` units, and the `render` event carries it. Both handles have `ready`. A right-click reports `contextmenu` with the item (cancelable on the element, to replace the browser's menu). The editor adds `select(ids)`, `selection()` and a `select` event with reason `user` or `api`. Listeners hear a commit before `update` resolves.
- 7af26f5: The viewer and the editor share one camera. Both handles have `getCamera`, `setCamera`, `fit(ids?, options?)` and `reveal(id, options?)`, with the camera `{ centerX, centerY, zoom }`, one zoom range (0.02–8), and one set of reasons. `fit` and `reveal` return `moved`, `unchanged`, `missing` or `pending`; a call before the view has a size runs once it has one. `padding`, `minZoom` and `maxZoom` shape them. The `camera` event comes at most once per animation frame, also during a drag, and `<draft-editor>` now dispatches `draft-camera`. Every editor camera write, including pinch and drag-zoom, goes through one path, so each is reported and saved.
- dd3ee13: **One host contract for every framework.** `<draft-diagram>` and `<draft-editor>` now give every
  host the same things: every option, every event as a `draft-<name>` event, a `status` attribute,
  one camera, geometry, and your own content on a node through `data-draft-slot` children. The
  React, Solid, Vue and Svelte packages map these to each framework's idiom and add nothing that
  plain DOM cannot reach. The framework guide has a complete, type-checked recipe for each
  framework and for plain HTML, and the stack is proven on server-rendered, hydrated pages in Vite,
  Next.js, SolidStart, Nuxt and SvelteKit under a strict nonce CSP.

  Also in this release:

  - `@draftably/react/server` exports `renderSvg` for React Server Components. The main entry is a
    client module, so a Next.js server component cannot call its exports.
  - The viewer and the editor create their workers as `new Worker(new URL("./assets/…",
import.meta.url))`, the form every bundler bundles. Next.js (Turbopack) and Nuxt lost the
    nested form the build wrote before, and the viewer failed to start there.
  - The Solid wrappers write no `style=""` when `style` is unset, so a strict CSP logs no violation.
  - The React, Solid and Vue wrappers write `options` only when the prop is set, so options a host
    sets through the element ref survive. Svelte writes the prop before `bind:element` gives the
    host the element, so it needed no change.
  - With Vite, exclude both packages from dependency optimization:
    `optimizeDeps: { exclude: ['@draftably/runtime', '@draftably/editor'] }`. Without the editor in
    the list, the Vite dev server could not find the editor's worker, and the editor computed
    layouts on the main thread.

  ### Breaking changes

  The packages are 0.x, so this minor release carries every break, with no shims.

  | Change                                                  | Before                                        | After                                                                      |
  | ------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------- |
  | `el.viewer` and `el.editor` after insertion             | set as the element connects                   | set in a microtask; `await el.updateComplete` or listen for `draft-update` |
  | `draft-change` detail and the wrappers' change callback | the source string                             | `{ source }`                                                               |
  | Setting `options`, `label` or `outline` on the viewer   | re-mounts the viewer and loses the camera     | applies live; only `execution` and `render.fonts` re-mount                 |
  | `ViewerOptions.toolbar: false`                          | no toolbar is built                           | the toolbar is built and hidden                                            |
  | `options` on `<draft-editor>`                           | none; options only through `mountEditor`      | applies live; a new `storageKey` mounts a new editor                       |
  | `MountedEditor.session`                                 | the editor's internal store                   | removed; use the handle's methods                                          |
  | `MountOptions` for `mountEditor`                        | every session option, including `urlState`    | `storageKey`, `openLink`, `confirm`, `onInteract`, `detail`                |
  | `MountedEditor.update(source)`                          | resolves to nothing                           | resolves to `{ status, revision }`                                         |
  | Editor zoom range                                       | 0.08–4                                        | 0.02–8, as the viewer                                                      |
  | Camera event reason                                     | `'user' \| 'resize' \| 'fit' \| 'api'`        | adds `'restore'`                                                           |
  | Viewer `camera` event during a pan                      | once, on pointer-up                           | at most once per animation frame                                           |
  | `viewer.fit()`                                          | returns nothing; fits 92 % of the view        | returns a `MoveResult`; 32 px padding                                      |
  | `link` on `<draft-diagram>`                             | reachable only through `el.viewer.on('link')` | `draft-link`, a cancelable event: call `event.preventDefault()`            |
  | `<draft-editor>` DOM                                    | the editor's DOM in the element's children    | in its shadow root; children are slot content                              |
  | Editor styles                                           | one sheet on the page                         | adopted in the element's shadow root                                       |
  | Editor color properties                                 | on `.draft-editor`                            | on `:host`; set them on `draft-editor`                                     |
  | Editor color properties with `mountEditor`              | on `.draft-editor`                            | on `.draft-editor-root`, the element you mount into                        |
  | Viewer viewport and frame                               | `overflow: hidden`                            | `overflow: clip`                                                           |

  #### The handles exist after a microtask

  ```ts
  // Before: the element mounted as it connected.
  document.body.append(diagram);
  diagram.viewer.on('camera', save);

  // After: the element mounts once, in a microtask, so every property set in the same tick lands
  // first. Until then `el.viewer` and `el.editor` are undefined.
  document.body.append(diagram);
  await diagram.updateComplete;
  diagram.viewer!.on('camera', save);

  // Or listen on the element, which works before the mount and survives a re-mount.
  diagram.addEventListener('draft-camera', e => save(e.detail));
  ```

  `<draft-editor>` has no `updateComplete`: listen for `draft-update`, or for `status="ready"`.

  #### The change callback receives `{ source }`

  ```tsx
  // Before
  <DraftEditor source={source} onChange={next => setSource(next)} />;
  editor.addEventListener('draft-change', e => save((e as CustomEvent<string>).detail));

  // After
  <DraftEditor source={source} onChange={({ source }) => setSource(source)} />;
  editor.addEventListener('draft-change', e => save(e.detail.source));
  ```

  Every wrapper event prop now receives the event's `detail`, so this holds for Solid `onChange`,
  Vue `@change` and Svelte `onchange` too.

  #### Options apply live

  ```ts
  // Before: each set re-mounted the viewer, so a React parent that passed a new object on every
  // render lost the camera on every render.
  diagram.options = { toolbar: false };

  // After: a new object with the same values does nothing; `label`, `outline`, `toolbar`,
  // callbacks and render settings apply live. Only `execution` and `render.fonts` re-mount.
  diagram.options = { toolbar: false };
  ```

  `toolbar: false` now builds a hidden toolbar, so a later `toolbar: true` shows it without a
  re-mount. Hide it with CSS if you relied on its absence from the DOM.

  #### The editor handle replaces `session`

  ```ts
  // Before
  const editor = mountEditor(host, { source, onChange, urlState: false });
  editor.session.fitView(); // the internal store, typed as public
  await editor.update(next);

  // After
  const editor = mountEditor(host, { source, onChange });
  editor.fit();
  editor.select(['api']);
  const result = await editor.update(next); // { status: 'committed' | 'error' | 'destroyed', revision }
  ```

  The handle has `getCamera`, `setCamera`, `fit(ids?, options?)`, `reveal(id, options?)`,
  `geometry()`, `select`, `selection`, `anchor` and `on(type, listener)`, as the viewer does.

  #### One camera and one zoom range

  ```ts
  // Before: fit() returned nothing and filled 92 % of the view; the editor zoomed 0.08–4.
  viewer.fit();

  // After
  const moved = viewer.fit(['api', 'db'], { padding: 48, maxZoom: 1 }); // 'moved' | 'unchanged' | 'missing' | 'pending'
  viewer.on('camera', ({ camera, reason }) => save(camera)); // reason may be 'restore'
  ```

  A `camera` listener now hears a pan as it happens, at most once per frame, not once at the end.
  Handle `'restore'` wherever you switch on the reason.

  #### Links are cancelable events on the element

  ```ts
  // Before
  diagram.viewer!.on('link', event => {
    event.preventDefault();
    router.push(event.href);
  });

  // After
  diagram.addEventListener('draft-link', event => {
    event.preventDefault();
    router.push(event.detail.href);
  });
  ```

  `viewer.on('link')` still works and still carries `preventDefault()`; listeners on the element now
  survive a re-mount.

  #### The editor renders in a shadow root

  ```css
  /* Before: page CSS could reach the editor's DOM, and its tokens sat on .draft-editor. */
  .draft-editor {
    --accent: #0f766e;
  }

  /* After: set tokens on the element. Children are slot content, not the editor's DOM. */
  draft-editor {
    --accent: #0f766e;
  }
  draft-editor[data-theme='dark'] {
    /* the dark set */
  }
  ```

  Code that queried the editor's DOM from the page (`document.querySelector('.canvas')`) must go
  through `el.shadowRoot`, or better, through the handle. Import `@draftably/runtime/host.css` once
  per page: it reserves both elements' heights and hides slot content until they load.

  #### `overflow: clip`

  The viewer's viewport and frame use `overflow: clip`, so focus in off-screen slot content never
  scrolls the diagram. A host rule that scrolled the element's frame no longer can.

- bc0a6e5: A page of diagrams costs less. A viewer-only page loads about 11 KB gz of JavaScript on the main thread before it draws, down from about 124 KB: the compiler loads only for `execution: { mode: 'main' }`. Every viewer on a page shares a pool of at most min(4, cores − 1) render workers. Work that a newer update replaced leaves the queue before a worker sees it, a timeout counts from when a worker takes the job and stops only that worker, and an idle worker stops after 30 seconds; 20 diagrams updated 20 times start four workers, not 420. A source update to a drawn 28-box diagram commits in about 120 ms, down from about 730 ms. Viewers share one copy of each font face and one constructable stylesheet, which needs no nonce under a strict CSP; the editor's CSS is a constructable sheet too. The viewer reads its size from a `ResizeObserver` instead of measuring on each camera move. The viewer's frame colors are public `--draft-*` properties that a host sets on the element or any ancestor.
- acbd88f: Hosts can put their own content on a node. A child of `<draft-diagram>` or `<draft-editor>` marked `data-draft-slot="body:<id>"` fills that node and scales with the drawing; `overlay:<id>` covers a node, group or edge at screen size. Both elements assign marked children to stable targets in their shadow roots and never change the host's DOM, so a framework keeps rendering them, page CSS styles them, and focus and a caret survive a source update. Slot content takes no pointer input unless marked `data-draft-input`; there it takes its own pointer and keys, and no editor shortcut fires. Below a zoom of 0.4 bodies give way to titles (`detail: 'full'` keeps them). An unknown slot adds `DRAFT_SLOT_UNKNOWN` to `diagnostics`, and content larger than its node adds `DRAFT_SLOT_OVERFLOW`. A new `anchors` event lists the targets; `viewer.anchor(slots)` and `editor.anchor(slots)` give the same layer without the element. The four wrappers pass slot content through as `children` or the default slot.

  `@draftably/runtime/host.css` holds the rules that must work before the elements load: their heights, hidden slot content, and `pointer-events` for marked content. Import it once per page.

  The editor now renders in a shadow root, with its styles adopted there instead of on the page. Its color properties sit on `:host`, so a page value on `draft-editor` wins, and `data-theme="dark"` on the element selects the dark set. A node with a body keeps its ports and resize handles above the body.

- e46dd29: `size id width= height=auto min-height=N` puts a floor under a node's auto height, for a host that puts more than the title in a node. It works for boxes, diamonds and `cells` members, and an editor resize that changes only the width keeps `height=auto` and the floor. The editor's scene draws its lines unfilled and its labels centred without the editor's stylesheet, and its link marks no longer load the editor's state.

### Patch Changes

- 34c0845: Keep near-fitting group titles on one line, and stop a dashed side input from ranking a box a solid edge already places
- c0f7e7c: Nest the ports of lines that share a box side, so a fan in or out does not cross itself
- 0f0df75: Draw notes and sequence panels on a dark panel in dark themes, so their text reads
- 54a5098: Keep each edge label on its own line, sliding along it first, and step beside it only when another line or label would crowd it

## 0.3.0

### Minor Changes

- f170a08: A large `flow` (40 or more forward lines) now lays out and routes like a layered layout: each line that skips ranks gets its own corridor between the boxes of the ranks it passes, and every forward line follows a planned route, out of the bottom (or right) of its source and along its own track in each gap. `layout()` on a new 100-node graph with 127 lines takes about 20 ms instead of 280 ms, with fewer crossings and bends, and full routing of the same graph about 0.1 s instead of 2.6 s. A flow whose ranks cross more than twice per line keeps the router's searched routes, which cross less there. Smaller diagrams draw as before.

### Patch Changes

- 2f625b2: Route lines faster, with the same routes as before. The router skips line pairs that are too far apart to meet, compares segments as plain numbers, scores a candidate against other lines only while it can still win, and counts totals once per pass. A 100-node chain routes about 7 times faster, a 60-node tree and a 100-node DAG about 5 times faster, and a node with 16 children about 2.4 times faster.
- 1ff30f9: The router skips detours that must cross other lines sooner. It counts the crossings a detour cannot avoid before it scores the detour, so `layout()` on a new 100-node graph with 127 lines takes about 30% less time again, with the same lines.
- e8754d1: The router draws the same lines faster. It tries candidate paths best first, builds a side's detours only when they can still win, and stops scoring a path once it has lost. `layout()` on a new 100-node graph with 127 lines takes about 40% less time.
- 3eba208: Route fresh graphs faster with the same drawings. The router reuses crossing bounds for each port pair and counts crossings once per search grid line.

## 0.2.0

### Minor Changes

- 13e3bd5: Add `@draftably/editor`: the diagram editor as `mountEditor()` and a `<draft-editor>` element. Drag boxes and lines, and get the `.draft` source back on every edit. Any number of editors can share a page. Each framework package adds `DraftEditor` under its `/editor` subpath.

### Patch Changes

- fe01bb5: The guides for every package moved to draftably.dev/docs, and each package README now links there. The Emphasis states page draws each state live.
- ba5f518: A line that runs between two sides, such as a container wall and a box or two container walls, now runs midway between them. Before, it could hug one side. Two lines on one side of a box, pill or circle now sit evenly about the side's middle more often, also when one of them is a straight line to another box.
- 81e76a8: `@draftably/editor` now holds only the editable canvas. It no longer bundles the Mermaid and D2 importers, the import dialogs or the app's panel state, so the package drops from about 20 MB to 1.7 MB unpacked. Importing it no longer reads the window size or writes to localStorage. A mounted editor keeps its canvas shortcuts; app-only shortcuts, such as the command palette, stay in the app.
