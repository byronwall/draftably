# Changelog

Compare changes to the Draftably language and layout by merge date (UTC). Select a drawing to open it at full size.

## December 29, 2026

### Draw card-style diagrams with theme cards

A new theme, cards, draws compact left-aligned cards with icon tiles, boxed line labels, dashed group frames with the title on the frame, and a dotted page. Each part is also a setting for any theme on the theme line: icon-style=tile, title-align=left, edge-labels=pill, group-line=dashed, group-title=border, grid=dots and detail-font=. The Appearance menu in the editor lists them. [#1227](https://github.com/byronwall/draftably/pull/1227)

- **Before** a flow in the default theme
  ![a flow in the default theme](/changelog/pr-1227-before.png)
- **After** the same flow with theme cards
  ![the same flow with theme cards](/changelog/pr-1227-after.png)

## December 14, 2026

### Larger labels in narrow panels

When two versions would shrink the labels in a [print panel](#posters-and-documents),
`compare` now draws one diagram with [change marks](#change-marks). Here the labels grew
from 27 to 36 pixels. Set `direction=right` to keep both views. [#1012](https://github.com/byronwall/draftably/pull/1012)

- **Before** Two views share one column
  ![Two small diagrams show the refund service before and after the split.](/changelog/panel-before.png)
- **After** One view marks the changes
  ![One larger diagram marks Refunds in green and the old webhook in red.](/changelog/panel-after.png)

### Wi-Fi and contact codes

Use `qr-wifi="Workshop"` to let guests join an open network. Add `qr-icon=wifi` to show what
the code does. For a business card, use [`qr-contact`](#qr-codes) to let people save your details.
[#998](https://github.com/byronwall/draftably/pull/998)

- **Before** A plain QR code
  ![The Guest Wi-Fi node contains a plain square code.](/changelog/wifi-before.png)
- **After** A Wi-Fi icon in the center
  ![The Guest Wi-Fi code has a Wi-Fi symbol in the center.](/changelog/wifi-after.png)

### QR codes on nodes

A printed diagram can take readers straight to a menu or a sign-up page.
Add `qr="https://example.com/menu"` to a node. Draftably includes the [QR code](#qr-codes)
in SVG, PNG and PDF exports. [#985](https://github.com/byronwall/draftably/pull/985)

- **Before** A text label
  ![A teal box reads Lunch menu.](/changelog/menu-before.png)
- **After** A link readers can scan
  ![The box now holds a QR code above Lunch menu.](/changelog/menu-after.png)

## December 12, 2026

### Highlight a payment path

Set `color=rose` on an `edge` to highlight a failed payment. The line, arrowhead and label
share the [color](#themes-and-colors). Use the same color on a `legend line` to explain it.
[#983](https://github.com/byronwall/draftably/pull/983)

- **Before** Both paths use the same ink
  ![Two gray arrows lead from API to Receipt and Retry.](/changelog/color-before.png)
- **After** A color for each outcome
  ![The paid arrow is teal and the declined arrow is rose.](/changelog/color-after.png)

### Labels leave bends visible

A long label could cover both turns in a short stretch of line. Draftably now checks
where lines turn before placing the text. Trace the line from the top left.
[#961](https://github.com/byronwall/draftably/pull/961)

- **Before** The line disappears under the text
  ![The order label hides the horizontal part of the line.](/changelog/bends-before.png)
- **After** You can trace both turns
  ![The label sits between the two visible corners.](/changelog/bends-after.png)

### Short chains stay in one row

With [`engine=grid`](#layout-engines), a chain of groups could step down the page even
when it fit across. The grid now follows the arrows and uses each group's actual size.
[#960](https://github.com/byronwall/draftably/pull/960)

- **Before** Shipping drops to a second row
  ![The line from Payment bends down and then right to Shipping.](/changelog/grid-before.png)
- **After** Two straight arrows connect all three
  ![Order, Payment and Shipping line up from left to right.](/changelog/grid-after.png)

### Lines go around cells

Adjacent [cells](#cells) share a border. That leaves no space for a line inside the table.
Draftably now routes connections between cells around the outside of the group.
[#957](https://github.com/byronwall/draftably/pull/957)

- **Before** The table hides the route
  ![Buy now floats above Checkout, separate from the arrowhead below Payment.](/changelog/cells-before.png)
- **After** The route carries its label
  ![A line labeled Buy now runs from Cart around the table to Payment.](/changelog/cells-after.png)

### Labels clear the group border

When two boxes sit close together, their arrow can fill the gap. Draftably now checks
the group border too when it looks for room for the label.
[#955](https://github.com/byronwall/draftably/pull/955)

- **Before** The label breaks the frame
  ![Request authorization interrupts the bottom edge of Service.](/changelog/frame-before.png)
- **After** The frame stays intact
  ![Request authorization sits below the Service frame.](/changelog/frame-after.png)

### A guide back to the line

A short curve called a leader connects a label to its line. Draftably can now draw one
on a dashed bend or when an arrowhead blocks the nearest point on a crowded branch.
[#954](https://github.com/byronwall/draftably/pull/954)

- **Before** The label floats below the arrow
  ![The word bundles sits below the arrow from packages/cli to cli/.](/changelog/leader-before.png)
- **After** A curve connects the label
  ![A leader joins bundles to the line just before the arrowhead.](/changelog/leader-after.png)

### Dashes stay visible on short arrows

The label on a short [asynchronous connection](#rules) could hide most of the dashes.
Draftably now moves the text to one side so you can see the pattern.
[#953](https://github.com/byronwall/draftably/pull/953)

- **Before** The label covers the dashes
  ![Dispatch covers the middle of the arrow from Queue to Worker.](/changelog/dashes-before.png)
- **After** The label sits beside the arrow
  ![Dispatch sits on the left with the dashed arrow visible on the right.](/changelog/dashes-after.png)
