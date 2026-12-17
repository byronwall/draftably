# Report a badly drawn diagram

Send us a diagram that draftably draws badly. Your words are replaced on your own machine before
anything is sent, so the layout travels and your text does not. The report also carries what your
side drew, so we see the problem as you saw it.

## What is hidden

Every word of your titles, subtitles, labels, notes, footnotes, legends, connection labels, ids,
link addresses and file paths becomes another real word of the same length and case and a similar
width. The digits in your text are replaced too, with the same count. Code keeps its keywords, and
its names are replaced. Comments are removed.

These stay as you wrote them:

- dates, sizes and punctuation;
- common words, such as "the" and "with", and the words of the language itself;
- shapes, icons, colors, themes and layout;
- where each box and line was drawn on your side, as numbers under the new ids;
- **your note and the text of your marks**. Leave private words out of them.

**Keep IDs.** Some problems depend on the ids themselves. To send your ids as you wrote them, check
**Keep IDs (they may hold private words)** on the report page, or pass `--keep-ids` to the CLI. It
is off by default, because an id such as `acme_payroll` can be as private as a label.

The report page shows the diagram and its source before you send. That is exactly what we receive.

## Ways to send

**From the editor.** Choose **Help**, then **Report a problem**. The dialog says how the check was
done, and whether this editor draws something in another place than a fresh draw does. The report
uses the current drawn source, including unsaved edits to a file or scratch copy. No save is needed.

**From the Playground.** Paste or edit your source, then choose **Report a problem** once the diagram
has drawn. Review the hidden copy on the report page before sending it.

**From the report page.** Drop or paste a draftably PNG, SVG or `.draft` file on
[draftably.dev/report](https://draftably.dev/report). A screenshot does not work, because it does
not carry its diagram. Export the image from draftably.

**From the command line.** This opens the same page with your diagram:

```sh
draftably report diagram.draft
```

To send at once, with a note and a box around the problem:

```sh
draftably report diagram.draft --send --mark e1c -m "This line jogs right and back"
```

For a slide deck, name the page after `#`, as `inspect` does. `why@2` is build step 2 of slide
`why`. Without a name the report shows the first page, and the page has a **Page** list to pick
another. In the editor, **Report a problem…** reports the page and step on screen.

```sh
draftably report deck.draft#why@2
```

To only see what a report would hold, and send nothing:

```sh
draftably report diagram.draft --dry
```

The hidden copy prints alone on stdout, so `--dry > repro.draft` or `--write repro.draft` saves it.
The layout line goes to stderr. `--json` prints the copy, the layout result, the marks, the drawing
that would be sent, and the map from each of your ids to its new one. The map is printed here and
never sent.

## Mark the problem

Point at the one thing that is drawn badly.

- **On the page,** the Rectangle draws a box where you drag. A click on a node, a line or a group
  boxes it exactly, with a small margin. The Arrow and the Text tools add an arrow and words.
- **In the CLI,** `--mark <id>` boxes a node, edge or group named by your own id. Repeat it for
  more. An id the file does not draw stops the command with exit code 2. Without `--send`, the page
  opens with those boxes on it, ready to adjust.

## Layout: same or changed

New words can be a little wider or narrower than yours and move a box. draftably draws your diagram
and the hidden copy, and compares every box, line and text:

- `layout: same` means the hidden copy draws exactly like yours.
- `layout: changed (orders, e2)` names what moved. Then you choose: **Send as is** (the hidden
  copy), **Send the original text** (your own words), or **Cancel**. Off a terminal the CLI cancels
  unless `--as-is` or `--original` says which.

The check uses the CLI layout, which the report page and the service also use, and it says so:
`layout: same (CLI layout, curated words)`. The editor lays out in its own way. When it draws
something in another place than a fresh draw does, the editor's dialog names it, and the report
page shows where you saw it as a dashed blue outline. The report carries your editor's drawing, so
we see the same thing.

## What happens after

When the report is sent, the page shows its ID, and `--send` prints `Sent: <id>`. Quote the ID in an
issue or a question.

draftably stores the diagram source, your marks and note, your side's drawing, the draftably
version, whether the layout changed, and a hash of your IP address. A report has no public link.
The maintainer reads it next to a fresh draw, groups it with reports that fail the same way, and
opens a GitHub issue with their own small example. Your report's source is never copied into the
issue. See [Privacy](https://draftably.dev/privacy).

The CLI, Playground and editor put the diagram after the `#` of the page's address, which your browser
never sends to a server. The report page loads no analytics.

Reports can be turned off. Then the editor and Playground do not show the entry, and the page and the CLI say so.
