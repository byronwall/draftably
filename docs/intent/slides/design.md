# Slides, decks and posters: the language design

Status: accepted by Byron on 2026-12-08, with all eight decisions at their defaults. Nothing here is built. Every keyword below that is not in
`docs/DSL.md` today is new.

**Problem:** The first sketch put a diagram on a slide as a scaled block. That fails. On a
1920×1080 slide, only 3 of 40 example diagrams keep labels at 20 px (10 pt) in a slot 60% of
the slide wide, and only 12 of 40 do at full slide. The sketch also made the author write
layout (`in=` on every line, `split=2:3`), which is where agents make slides that overflow.

**Solution:** A slide shows a _view_ of a model, laid out at slide type size, not a scaled
picture. The author writes content with roles; the tool picks the arrangement and proves the
fit. The design adds 11 statements and reuses `layout`, `state`, `subtitle`, `note`, `order`,
`group` and the link syntax as they are. A file with no `slide` line compiles as it does
today.

**First step:** Build one slide: `page`, `slide`, `text`, and a local diagram laid out at
slide type. Run the 9 tasks in this document through it and count how many compile with no
`layout` line and no overflow.

## The measurement that changed the design

Command, run in `examples/` from `origin/main` (`cb47be96`) with draftably 0.23.0:

```sh
for f in *.draft; do draftably check "$f" --metrics --quiet; done
```

Each drawing is scaled to fit a slot, and the 13 px node title is scaled with it (the
calculation used 14 px, so the real numbers are a little worse). Slots: 1050×800 (60% of a
slide beside text) and 1800×860 (the whole slide under a title).

| Result                                | Count of 40 |
| ------------------------------------- | ----------- |
| Labels 20 px or more in the 60% slot  | 3           |
| Labels 20 px or more at full slide    | 12          |
| Labels under 14 px even at full slide | 6           |

Limits of this number: the files are as written, not laid out again for the slot, and some
examples are large on purpose. The direction is clear all the same. A slide holds about 8 to
12 boxes at readable type. A larger diagram must be shown in parts.

## Scores, sketch 1 against version 2

| Lens                       | Sketch 1 | Version 2 | Evidence                                                                              |
| -------------------------- | -------- | --------- | ------------------------------------------------------------------------------------- |
| Lines for the common slide | 4        | 8         | Bullets beside a diagram: 5 statements plus `in=` on each, against content lines only |
| One idea, one word         | 5        | 8         | `layout`, `state`, `subtitle` reused; no second layout language                       |
| Fit is proven              | 3        | 9         | Overflow was a per-block setting; now a fixed ladder with a `check` line per block    |
| Text and diagram joined    | 5        | 9         | An edge to a bullet index; now a link in the sentence, and builds that follow it      |
| Large diagrams             | 1        | 8         | Scaled until unreadable; now views of one model                                       |

## Three directions compared

| Dimension                         | A: explicit boxes (sketch 1) | B: Markdown file with `draft` fences | C: content with roles, views, inferred arrangement |
| --------------------------------- | ---------------------------- | ------------------------------------ | -------------------------------------------------- |
| An agent gets it right first time | 5                            | 9                                    | 8                                                  |
| Text can point at diagram parts   | 6                            | 3                                    | 9                                                  |
| Fit can be proven                 | 6                            | 5                                    | 9                                                  |
| New ideas to learn                | 5                            | 7                                    | 7                                                  |
| One source, many formats          | 6                            | 4                                    | 8                                                  |

Choice: C, with B's strength kept inside it. Text bodies are Markdown, and
`draftably import deck.md` can convert a Markdown deck later.

## The language

### Rules

1. **A file is a deck.** A file with no `slide` line is a deck of one slide, as today.
2. **A `slide` line opens a section.** Each line after it belongs to that slide, until the
   next `slide` line. No `in=slide` is needed. `in=group` still names a group.
3. **Lines before the first `slide` are the model.** They are shared by all slides and draw
   only where a `show` line asks for them. `check` warns `unshown` for a model object that no
   slide shows.
4. **Content has a role, not a size.** No font sizes and no coordinates. The page and theme
   set a type scale; each role takes one step of it.
5. **The tool picks the arrangement.** A `layout` line overrides it, as it does today.
6. **Nothing moves between build steps.** A step is a `state`. Space is kept for hidden content.

### Statements

| Statement                                | Meaning                                                                                                                                                                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deck "title"`                           | The deck's name (PDF title, cover). `diagram "title"` still works in a file with no slides                                                                                                                      |
| `page 16:9`                              | The frame. Ratios `16:9`, `4:3`, `1:1`, `9:16`; pixels `1200x630`; print `a4`, `letter`, `a1`, `24x36in`. Options: `portrait\|landscape`, `margin=`, `columns=N` (flow pages), `footer="{title} · {n}/{total}"` |
| `slide id "claim"`                       | Opens a slide. The quoted text is its title: write the claim, not the topic. `panel` is the same statement, for posters                                                                                         |
| `subtitle "text"`                        | Exists today. In a slide, the one-line takeaway under the title                                                                                                                                                 |
| `text id "heading" <<MD`                 | A text block with a Markdown body. Id and heading are optional. `color=` and `frame=box` make it a card                                                                                                         |
| `stat id "68%" "fewer failed checkouts"` | One large value and its label. `delta=` (muted; never coloured by its sign), `color=` (value and delta)                                                                                                         |
| `quote id "text" by="who"`               | A quotation                                                                                                                                                                                                     |
| `image id "caption" src="file.png"`      | A picture. `fit=contain\|cover\|bleed`, `alt=`                                                                                                                                                                  |
| `table id "caption" <<T`                 | A pasted table, read by today's `table=on` code                                                                                                                                                                 |
| `show ids...`                            | Draw model objects on this slide, laid out at slide type. `collapse=ids`, `focus=ids`, `context=N`, `state=id`, `like=slideId`, `map=on`                                                                        |
| `build`                                  | Make one step per top-level bullet or block. `by=bullet\|block`                                                                                                                                                 |
| `say "text"`                             | Speaker note. Also printed by `draftably outline`                                                                                                                                                               |

Used as they are: `node`, `group`, `edge`, `range`, `note`, `footnote`, `legend`, `state`,
`layout`, `order`, `theme`, `config`, change marks, code bodies.

### Text bodies

A body is verbatim, like a code body, so `#` is not a comment in it.

```text
text points <<MD
  ## Why now
  - [Orders](@orders) write first, so a failed charge loses nothing
    - at most **3** tries {#tries}
  - One [queue](@q) replaces two cron jobs
  1. numbered items
  A paragraph with *italic*, `code` and a [link](https://example.com).
MD
```

- Bullets nest by two spaces. `##` is a heading inside the block.
- `{#id}` at the end of a line names it: `points.tries` then works in `edge`, `note near=`
  and `state`, the same way `range` names lines of code.
- `[phrase](@id)` is a **reference**. The link syntax exists today in notes; `@` is new.
  The phrase takes the object's color and a numbered badge, and the object takes the same
  badge. No line is drawn across the text. Write `edge c1 points.tries -> orders` when a
  line is wanted.

### Views of a model

```text
slide plat "Inside the platform"
show platform data collapse=data context=1 focus=api,orders
```

- `show` takes groups (with their members) and nodes. Edges between shown objects come with them.
- `collapse=` draws a group as one box with its member count.
- `context=1` draws objects one edge away as pale stubs, so the reader sees where lines go.
- `focus=` fades the rest; it never moves anything.
- `like=slideId` keeps each shared object where that slide put it, so two slides in a row read as one picture changing.
- `map=on` draws a small locator of the whole model with this view marked.
- Nodes written inside a slide are local to it. They and `show` objects form one diagram block, named `slideId.diagram` for `layout`.

### Arrangement

The slide is a scope. Its blocks are the text blocks, stats, quotes, images, tables and the
diagram block, in file order.

Default rules, in order:

1. A slide with a title only is a title slide.
2. A run of two to four stats, or of text blocks with headings, makes a row.
3. One diagram, image or table with text makes two columns. The tool tries text left, text
   right and text above, and keeps the variant with the largest type and least white space.
4. Other blocks stack.

`check` prints the choice as an `info` line and the `layout` line that changes it.
`draftably vary deck.draft --scope why` shows the variants on a contact sheet, as it does
for groups today. Overrides use today's words: `layout why row split=2:3`, `layout why
column`, `layout why.diagram flow direction=down`, `order why points why.diagram`, and a
`group` with `frame=none` for a nested row.

### Fit

Fit is decided for the whole deck, not per slide, so body text is one size on every slide.

The ladder, for one slide, in order:

1. Try the arrangements.
2. Tighten spacing one step.
3. Take the body type down one scale step, to a floor (20 px at 1080p).

Each slide with blocks finds the largest body step at which it fits. The deck takes the median of
those steps (the lower one of an even count), kept between 30 and 40 px at 1080p. Title slides and
slides with no blocks do not count. A slide that does not fit at the deck's body continues at a
block or bullet boundary, with "(continued)" in the title. One dense slide does not shrink the
others. Nested points draw one step under the body.

The floor matters for a card or poster, which has one slide and cannot continue: below the floor,
`check` reports an error. `config fit=strict` makes continuation an error, for CI: a slide that
fits only under the deck's body is reported instead of continued.

New `check` codes, each with the ids and a fix:

| Code                        | Says                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `overflow`                  | "Slide `why`: `points` is 46 px too tall at the floor size. Remove a bullet or split the slide."             |
| `crowded-view`              | "`show` draws 23 boxes; at slide type they need 2400×1100. Show a part: `collapse=services`, or two slides." |
| `small-text`                | A code node or table would draw under the floor                                                              |
| `many-points`, `long-point` | More than 6 bullets, or a bullet over 2 lines                                                                |
| `title-wraps`               | A title over 2 lines                                                                                         |
| `ref-missing`               | `@id` is not on this slide                                                                                   |
| `unshown`                   | A model object that no slide shows                                                                           |
| `image-alt`, `image-dpi`    | No `alt=`; under 150 dpi at print size                                                                       |

### Formats

`page` decides what the slides become.

| Page                          | A `slide` is                                       | Overflow                                       |
| ----------------------------- | -------------------------------------------------- | ---------------------------------------------- |
| A ratio or pixel size         | One page of a deck, or one card                    | Continue on the next slide; a card is an error |
| A print size with `columns=N` | A panel in a column flow; `span=2` crosses columns | Step type down, then error                     |
| A print size with no columns  | A section of a document that runs over pages       | Break at a block boundary                      |

`draftably render deck.draft --page a1 --columns 3` draws the same file as a poster.

### Commands

- `draftably outline deck.draft`: titles, subtitles and `say` lines. Review the story before the pictures.
- `draftably pdf deck.draft`: one page per slide and per build step.
- `draftably inspect deck.draft#why --png`: one slide. `--sheet` draws every slide on a contact sheet.
- `set`, `rm`, `mv`, `format`, `check`, `vary`, `open`: as today, with slide ids.

## Nine tasks written in the language

Each task was written before the rules above were final. "Found" lists the problem it showed
and the rule that answers it.

### 1. Title slide

```text
deck "Checkout rewrite"
page 16:9
theme ink

slide open "Checkout rewrite"
subtitle "Orders persist before payment · December 2026"
```

Found: `diagram "title"` was the wrong word for a deck. Answer: `deck`. Found: a title slide
needed a kind. Answer: a slide with no blocks is one.

### 2. Bullets that walk a diagram

```text
slide why "Orders persist before payment"
text <<MD
  - [Orders](@orders) write first, so a failed charge loses nothing
  - [Payments](@payments) retries read the stored order
  - One [queue](@q) replaces two cron jobs
MD
node api "API gateway"
node orders "Orders"
node payments "Payments" shape=pill
node q "Retry queue" icon=inbox
edge e1 api -> orders "create"
edge e2 orders -> payments "authorize"
edge e3 payments -> q "retry" kind=async
build
```

Step k shows bullets 1 to k and puts bullet k's references in focus. Found: `layout why`
could mean the slide or the diagram. Answer: the diagram block is `why.diagram`. Found: a
text block with no id cannot be named by `set`. Answer: ids are optional, the automatic id
is `why.text1`, and `format --write` writes it in.

### 3. Numbers and a quote

```text
slide proof "Failed checkouts fell by two thirds"
stat "68%" "fewer failed checkouts"
stat "3 → 1" "queues to run"
quote "I stopped getting paged at night." by="On-call engineer"
```

Found: the stats must sit side by side with no layout line. Answer: arrangement rule 2.

### 4. Two options compared

```text
slide opts "Two ways to retry"
text "Cron jobs" <<MD
  - Two schedules to keep in step
  - A missed run loses the retry
MD
text "One queue" color=green <<MD
  - One place to look
  - A retry survives a restart
MD
```

Found: a recommended option needs emphasis. Answer: `color=` on a text block, with the
existing rule that color means something and gets a `legend` line.

### 5. A picture with words over it

```text
slide floor "The warehouse floor at 6 am"
image "Dock 4, first shift" src="img/floor.jpg" fit=bleed alt="Workers loading a truck"
```

Found: a bare flag (`bleed`) breaks the `key=value` grammar. Answer: `fit=bleed`. Found: a
title over a photo can lose contrast. Answer: the theme draws a scrim; `check` measures
contrast against the scrim color. Found: image files need the rules `src=` code has
(inside the folder, a size limit, embedded in exports).

### 6. A large system in three slides

```text
deck "Platform tour"
page 16:9

group clients "Clients"
node web "Web app" in=clients
node mobile "Mobile app" in=clients
group platform "Commerce platform"
node api "API gateway" in=platform
node orders "Orders" in=platform
node payments "Payments" in=platform
group data "Data"
node db "Postgres" in=data
node lake "Lakehouse" in=data
edge e1 web -> api
edge e2 mobile -> api
edge e3 api -> orders
edge e4 orders -> payments
edge e5 orders -> db
edge e6 db -> lake kind=async

slide all "Three layers, one direction"
show clients platform data collapse=platform,data

slide plat "The platform turns a request into an order"
show platform context=1 map=on

slide write "A write touches three boxes"
show platform data like=plat focus=api,orders,db
```

Found: the model lines look like a diagram that is never drawn. Answer: rule 3 and the
`unshown` warning. Found: the second and third slides must not jump. Answer: `like=`.
Open: whether `like=` should be the default for the slide after a `show`.

### 7. A code walk

```text
slide slow "The report scans orders twice"
node sql "orders_report.sql" shape=code src="queries/orders_report.sql#L1-L9" numbers=on
range sql.scan1 lines=3-5 color=red "scan 1"
range sql.scan2 lines=6-8 color=red "scan 2"
text <<MD
  - [The first subquery](@sql.scan1) reads every order row
  - [The second](@sql.scan2) reads them again
MD
build
```

Found: nothing new in the language; `range` already gives the ids. Found: code at slide type
holds about 60 columns. Answer: `small-text`, with the widest line number in the message.

### 8. A poster

```text
deck "Checkout rewrite: results"
page a1 portrait columns=3
subtitle "B. Wall · December 2026"

panel problem "Payments failed before orders were saved"
text <<MD
  - A failed charge lost the cart
  - Two cron jobs retried out of step
MD

panel design "Orders persist first" span=2
show clients platform data

panel results "Failed checkouts fell by two thirds"
stat "68%" "fewer failed checkouts"
image "Failures per day" src="img/failures.png" alt="Line chart falling after the release"

panel next "Next: move refunds to the same queue"
```

Found: one word for slide and panel. Answer: `panel` is the same statement; `format` keeps
the word that matches the page. Found: a poster cannot continue on a next page. Answer: the
format table. Open: type steps from viewing distance (`page a1 distance=1.5m`); the numbers
need a source.

### 9. A social card

```text
page 1200x630
slide card "Diagrams that fit the page"
subtitle "draftably 8"
image src="img/logo.svg" alt="draftably"
```

Found: many cards from one template and a data file. Decision: out of scope; an agent writes
the files. `inspect deck.draft#card --png` renders one.

## What is left out

- Font sizes, coordinates and absolute boxes.
- Slide masters. A theme, a page and roles do that job.
- An HTML or CSS subset.
- PowerPoint export.
- Charts from data. A chart is an `image` for now.
- Templates with data loops.
- Animation other than build steps.

## Build order

1. **One slide.** `page`, `slide`, `subtitle`, `text` bodies, a local diagram at slide type, the fit ladder to step 3, `overflow`. Proof: tasks 1, 2 (no build), 4 and 7 compile with no `layout` line.
2. **A deck.** Many slides, `deck`, PDF pages, `build`, references, `outline`, continuation. Proof: tasks 2 and 7 in full.
3. **Views.** The model, `show`, `collapse`, `focus`, `context`, `like`, `crowded-view`. Proof: task 6, and the 28 examples that fail at full slide each split into views that pass.
4. **Other blocks.** `image`, `stat`, `quote`, `table`. Proof: tasks 3, 5 and 9.
5. **Print.** Print pages, column flow, `panel`, `span`, `image-dpi`. Proof: task 8.

Risk: `src/dsl/compile.ts` is 204 KB and sizes bottom-up. Steps 1 and 2 keep it as a black box
that takes a type size; step 3 (`show`, `collapse`) is a filter on the model before it
compiles. Only the diagram block's width budget needs a change inside the compiler.

## Decisions

Byron accepted each default on 2026-12-08.

1. **Section scoping.** A `slide` line owns the lines after it. The other choice is `in=slide` on every line, which matches groups but doubles the typing.
2. **`slide` and `panel`.** Two words for one statement. The other choice is one neutral word (`panel` everywhere).
3. **`deck` beside `diagram`.** A second word for the file title.
4. **References draw badges, not lines.** An `edge` draws a line when asked.
5. **Deck-wide type size.** One body size for the deck; a slide that does not fit continues on the next. The other choice is per-slide shrink, which PowerPoint does.
6. **The floor.** 20 px at 1080p. It decides how often slides split.
7. **Model lines are hidden in a file with slides.** The other choice is a `model` section keyword.
8. **No data templates and no charts** in this plan.
