# Report a diagram

Send us a diagram that draftably draws badly. Your words are replaced on your own machine before
anything is sent, so the layout travels and your text does not.

## Send one

**From an image or a file.** Drop or paste a draftably PNG, SVG or `.draft` file on
[draftably.dev/report](https://draftably.dev/report). Draw a rectangle, an arrow or a text on what
is wrong, write a note and press **Send report**. A screenshot does not work, because it does not
carry its diagram. Export the image from draftably.

**From the editor.** Choose **Help**, then **Report a problem**. The entry is grey after you edit
the diagram: a report is only for the diagram as it was opened.

**From the command line.** This command opens the same page with your diagram:

```sh
draftably report diagram.draft
```

To send at once, with a note and no marks:

```sh
draftably report diagram.draft --send -m "The labels overlap"
```

To only see what a report would hold:

```sh
draftably report diagram.draft --dry
```

The hidden copy prints alone on stdout, so `--dry > repro.draft` or `--write repro.draft` saves it;
whether hiding the words moved the layout goes to stderr. `--json` prints the copy, the layout
result and the map from each of your ids to its new one. The map is printed here and never sent.
`--send` prints `Sent: <id>`, the report's ID, to quote in a question.

## What is hidden

Every word of your titles, subtitles, labels, notes, footnotes, legends, connection labels, ids,
link addresses and file paths becomes another real word of the same length and case and a similar
width. Code keeps its keywords, and its names are replaced. Comments are removed.

These stay as you wrote them:

- dates, sizes and punctuation (the digits in your own text are replaced, with the same count);
- common words, such as "the" and "with", and the words of the language itself;
- shapes, icons, colors, themes and layout;
- **your note and the text of your marks**. Leave private words out of them.

The page shows the diagram and its source before you send. That is exactly what we receive.

## When the layout changes

New words can be a little wider or narrower and move a box. Then you choose:

- **Send as is:** the hidden copy, with the changed layout.
- **Send the original text:** your diagram with your own words.
- **Cancel:** nothing is sent.

## What happens to a report

draftably stores the diagram source, your marks and note, the draftably version, whether the layout
changed, and a hash of your IP address. A report has no public link. The maintainer reads it, groups
it with reports that fail the same way, and opens an issue with their own small example. See
[Privacy](https://draftably.dev/privacy).

The CLI and the editor put the diagram after the `#` of the page's address, which your browser
never sends to a server. The report page loads no analytics.

Reports can be turned off. Then the editor does not show the entry, and the page and the CLI say so.
