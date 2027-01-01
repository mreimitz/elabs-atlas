# Story design classes

A Story design (`story-template`, schema `schema/story-template.v1.json`) issues the only classes a
slide's free HTML may use. `story` verb `contract` lists them (`sections: ["classes"]`) and
`story` verb `validate` refuses any other class, an inline style, a literal colour and inline SVG (a story
that says `brand: off` may colour its text: `docs/dialect-v2.md`, "Stories"). This
page covers the parts of that vocabulary added for RS-36 (DG-418), the ink precedence fixed
with DG-419, the type scale on a wrapper and Markdown tables fixed with DG-421, and the region
type keys of RS-37 (DG-429), and the panel frames, layout utilities, arrow labels and legend of
RS-37 (DG-430), and the primitive looks, kickers, step dates and table styling of RS-37
(DG-431). Every design written before keeps its classes, its stylesheet and its diagnostics.

## Colour tokens

`tokens` holds the fourteen colour roles every design defines (`surface`, `surface-alt`,
`surface-dark`, `surface-dark-deep`, `ink`, `ink-strong`, `ink-inverse`, `accent`, `accent-2`,
`highlight`, `contrast`, `muted`, `link`, `link-visited`) and up to 24 more the design adds. An
added name matches `^[a-z][a-z0-9-]*$`; its value is a hex colour like the roles. Names starting
`icon-`, `r-` or `dashed-` are reserved for the engine's own variables and are refused.

Every token becomes the custom property `--pr-<name>`. A token may be named wherever the
vocabulary names a colour: `vocabulary.ink`, the keys and implied inks of `vocabulary.fills`,
`vocabulary.outlines`, the surface colours, and both sides of a contrast pair. A name the design
does not define is an error at its path (`Token <name> is not defined.`, followed by
`Did you mean <token>?` when a defined token is close). The stage surround and
the title key phrase keep the fourteen roles.

## Outlines

`vocabulary.outlines` lists tokens. Each issues two classes on a transparent background:
`pr-outline-<token>` (a 2px solid border) and `pr-outline-dashed-<token>` (a 2px dashed border).
`story` verb `contract` reports them under `classes.outline` with the token and the line style. A panel
name that would issue the same class is refused.

## Arrows

Every design issues six connector classes: `u-arrow-right`, `u-arrow-left`, `u-arrow-down`,
`u-arrow-up`, `u-arrow-both` (both horizontal ends) and `u-arrow-both-v` (both vertical ends). An
arrow is CSS only: a 2px line with triangle heads, drawn in `currentColor`, so an ink class colours
it; the ink is held to the design's contrast pairs like text. It fills its box along its axis (it grows in a flex row or column and stretches across it) and
is at least 32px long. Put it between two blocks:

```html
<div class="u-row u-gap-2">
  <div class="pr-card">Source</div>
  <span class="u-arrow-right u-ink-ink-strong"></span>
  <div class="pr-card">Target</div>
</div>
```

The arrows follow every class issued before them, so those keep their order; only the layout
utilities below (DG-430) come after the arrows.

### Arrow labels

Plain text inside an arrow, at most 16 characters, is drawn as a small label at the middle of the
line: above a horizontal arrow, right of a vertical one, at the design's `caption` step (or its
smallest step) in `currentColor`. The arrow grows across its axis to make room; its length and
heads are unchanged. An empty arrow renders as before. Longer text, or any element inside an
arrow, is an error (L-111).

```html
<span class="u-arrow-right u-ink-ink-strong">Sync</span>
```

## Panel frames and labels

A panel (`vocabulary.panels.<name>`) may set five optional keys besides `padding`, `gap` and
`radius`. A panel without them issues the same single rule as before.

| Key           | Values                         | Effect                                                                                                                                                      |
| ------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fill`        | a token                        | the panel's background; its text colour stays inherited unless `ink` is set. Counts for contrast like a `pr-fill-*` class                                   |
| `ink`         | a token                        | the panel's text colour                                                                                                                                     |
| `border`      | a token                        | a solid border                                                                                                                                              |
| `borderWidth` | 1 or 2                         | the border's width (default 1; needs `border`)                                                                                                              |
| `label`       | `{ scale, weight, ink, caps }` | issues `pr-<name>-label`, a header label at the panel's top left: a type-scale step, a weight as for regions, a token, `caps` uppercase with 0.04em spacing |

The panel's appearance and label rules are printed before every other class of the vocabulary,
so a `pr-fill-*`, `pr-outline-*`, `u-ink-*`, `t-*` or `u-bold` written on the same element wins.
A token or scale step the design does not define is an error naming the nearest one; a panel
named `<name>-label` beside a panel `<name>` with a label is refused.

```html
<div class="pr-group u-gap-2">
  <div class="pr-group-label">Platform</div>
  <div class="u-row u-gap-2">…</div>
</div>
```

## Layout and weight utilities

Every design issues these after the arrows, in this order:

| Class                              | Effect                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `u-fill`                           | grows to fill its row or column (`flex: 1 1 0`, no minimum size)                                                                     |
| `u-stretch`                        | stretches itself and its children across the row or column; with `u-col`, its children share the column's height as a grid's rows do |
| `u-middle`                         | centres across a row or grid; along a column with `u-col`, or on a panel                                                             |
| `u-span-2`, `u-span-3`, `u-span-4` | spans that many columns of a `u-grid-*`                                                                                              |
| `u-regular`                        | the design's regular weight                                                                                                          |
| `u-light`                          | the design's light weight (only when `fonts.weights` defines `light`)                                                                |
| `u-legend`                         | the generated legend below                                                                                                           |

DG-464 adds two rules after every rule above, so the list keeps its text and order:

- `.u-col.u-stretch > *` (`flex: 1 1 0`): each child of a stretched column grows from nothing
  and never below its content, so three children of `u-col u-stretch u-fill` take a third of the
  height each, as the rows of a `u-grid-*` do. A child that also has `u-fill` may shrink below
  its content. A stretched row is unchanged.
- `.pr-<panel>.u-middle` (every panel except one written with `u-row` or a `u-grid-*`):
  `justify-content: center; align-items: stretch`, as `u-col u-middle`. A panel is a flex
  column, so `u-middle` on it now centres its content vertically; before, it centred across the
  column (horizontally). `pr-tile u-row u-middle` with an inner `u-fill u-center` still renders
  as before, and so does a panel with `u-col u-middle`.

`u-regular` and `u-light` count for a contrast pair qualified by weight: written on a bold tag or
beside `u-bold`, they set the weight the check uses, as they set the weight drawn. A two-line tile
is a filled box with a bold line and a smaller regular one:

```html
<div class="pr-fill-accent u-col u-middle u-center u-gap-1">
  <strong>Service</strong>
  <span class="t-small u-regular">Managed in the region</span>
</div>
```

## A diagram fitted to its region

`::diagram{ref=… fit=region}` on a slide draws the diagram for the region it sits in (DG-464):

- a marketecture is drawn without its sheet frame (its Canvas lens), and no kind's sheet ratio
  is added around the drawing, so the picture keeps the drawing's own shape and fills the
  region's width or height; the document's `sheet:` intent still shapes the regions (`16:9`
  stays 16:9, `sheet: free` keeps the drawing's own, often wider, proportions);
- the picture has no canvas colour and is drawn in the scheme of the slide's surface: dark when
  white text reads better than black on the surface's background token, light otherwise. A
  surface whose background is not a `#rrggbb` value keeps the picture's canvas colour instead.

The player, the slide editor, print, the PDF, the slide thumbnails and a published story draw it
the same way. `fit` takes `region` only; any other value is an error (L-006). Without `fit` an
embedded diagram is drawn exactly as before.

## An illustration figure on a slide

`::diagram{ref=<illustration asset>}` places an illustration (a figure model) on a slide by
reference (DG-475). The slide never copies the figure or changes its source: the reference names
the asset, and the slide draws what the reader may read of it.

- `figurestyle` (`line`, `accent`, `dots`, `pencil`, `walls`) and `figurehero` (`accent-line`,
  `dark-line`) show the figure in another style or hero drawing than its file says, with the same
  words and meaning as in a document. Any other word, and either attribute on another embed, is an
  error (L-006).
- Without `mode`, and in `mode=figure`, the slide shows the still: the settled whole figure, as
  a picture. The static slide export, print, the PDF, thumbnails and renders draw that same
  picture, from the same request, and never mount a live figure.
- `mode=live` (the same mode a diagram takes) mounts the live figure in Present, through the live
  canvas, over its still. When the slide leaves the stage the live figure is stopped and
  disposed, and the same still shows; entering the slide again mounts it again.

## Generated legend

An empty `<div class="u-legend"></div>` lists, in first-use order, every distinct element on the
same slide that carries `data-legend="<label>"` (plain text, at most 40 characters): a small swatch
with that element's `pr-fill-*` and `pr-outline-*` classes (a dashed outline shows dashed) and
the label. `data-legend` may sit on any element of slide HTML and draws nothing by itself. A
legend with content, or a label over 40 characters, is an error (L-111). A slide without
`data-legend` leaves the legend empty.

## Icons in free HTML

A slide's free HTML may place an icon from the design's icon sets:

```html
<span data-icon="<set>/<name>" class="ic-md" aria-label="Savings"></span>
```

Only `class`, `data-icon` and `aria-label` are kept on the span. The size class is one of the
design's `ic-<size>` classes; without one the span gets `ic-md` (or the design's first size). With
`aria-label` the icon is drawn as an image with that name; without it the icon is hidden from
assistive technology. An `aria-label` on a span without an icon is removed (L-101). A set the
design does not have is an error (L-105) that lists its sets; a name not in the set is an
error that names the closest icon.

## Contrast for larger or heavier text

An entry of `contrast.allowed` may carry `minPx` (1 to 400) and `weight` (`bold`, the design's
bold weight, or a number from 100 to 900). Such an entry allows its pairs only for text at least
that large and at least that heavy; a pair that meets its condition is allowed even when it is
also forbidden. `forbidden` entries take neither key.

The validator reads the text's size from its own `t-<size>` class or, without one, from the
nearest enclosing element that has one (text with neither does not meet a `minPx`) and its weight from `u-bold` or a bold element (`strong`, `th`, `h3`, `h4`). Where a
qualified pair fails, the message names what the design requires and what the text has, for
example `The design allows it only for text 22px or larger and bold (here: 24px, weight 400).`

Releasing a design that narrows an allowance (a larger size or a heavier weight, or a removed
pair) is a major version; widening it is a minor version.

## Ink on a fill

A fill and a surface imply an ink. An ink class written on the same element, or on an element
inside it, wins over the implied ink in either class order. The stylesheet emits the ink rules
after the fill and surface rules, and the validator checks the written ink against the fill.

## Type scale on a wrapper

A `t-<size>` class sets the size of everything inside its element: a child without its own
`t-<size>` class inherits it, on the slide and in the validator alike. A grid or row wrapper can
therefore size all its cells at once:

```html
<div class="u-grid-4 t-small">
  <div>Discover</div>
  <div>Design</div>
</div>
```

Blank lines inside the wrapper are allowed. Free HTML is read in blank-line-separated chunks, and
a chunk that leaves an element open is joined with the HTML chunks after it until the element
closes, so the cells stay inside the wrapper and keep its size and grid. A Markdown paragraph or a
directive between them ends the join: Markdown is never read as part of the HTML around it.

## Markdown tables

A GitHub-style table in a slide's text renders as a table: a header row, a delimiter row
(`| --- | :---: | ---: |`, which also sets each column's alignment) and body rows up to the
first blank line or line without a pipe. Cells take inline Markdown and the design's inline
HTML; `\|` writes a pipe in a cell. The table spans its region and is ruled in the design's
roles: header text in the surface's title colour above an `accent` rule, rows divided by `muted`
hairlines. An HTML `<table>` written in free HTML keeps only its own classes.

### Table styling

A design may restyle every Markdown table with `vocabulary.table` (DG-431). Each key is optional;
the ones it sets are printed after the engine's table rules, so they win:

```yaml
vocabulary:
  table:
    header: { fill: surface-dark, ink: ink-inverse, weight: bold }
    stripe: surface-alt # every even body row
    firstColumn: { weight: medium, ink: ink-strong }
    body: { weight: regular }
    rule: muted # the line under every cell
    scale: small # the text size of every cell
    padding: 2 # a spacing step above and below every cell's text
    valign: middle # cell text centred in a taller row (top without it)
    note: micro # the paragraph straight after the table, as a source note
```

Colours are token names and weights names of `fonts.weights` (or 100 to 900); an unknown token,
weight or scale step is a diagnostic naming the nearest one. Changing the styling is a patch
release. A design without `vocabulary.table` draws its tables as above.

## Primitive looks

A design may give a primitive named looks (`primitives.<id>.looks`, at most eight), which a story
selects with `look=<name>` on the directive, for example `:::card{title="Scope" look=grey}`. The
contract reports `look` as an enum attribute of that primitive; a name the design does not define
is refused like any other enum value, and `look` may not be declared as an ordinary attribute.
A look sets only what it names:

| Key                                                                                 | What it draws                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fill`, `ink`, `border`                                                             | the primitive's background, text and icon colour, and a 1 px border (`none` removes it)                                                                                                                                                                                              |
| `radius`                                                                            | the corner radius in px (0 to 48)                                                                                                                                                                                                                                                    |
| `titleInk`, `titleWeight`, `titleScale`                                             | the title's colour, weight and scale step                                                                                                                                                                                                                                            |
| `bodyWeight`, `bodyScale`                                                           | the body's weight and scale step; a kicker or date without its own size takes the scale too                                                                                                                                                                                          |
| `icon: inline`, `iconSize`                                                          | the icon beside the title instead of above it, and its size from `icons.sizes`                                                                                                                                                                                                       |
| `marker`                                                                            | a dot of that token before the title                                                                                                                                                                                                                                                 |
| `kickerInk`                                                                         | the colour of a callout's or band's kicker                                                                                                                                                                                                                                           |
| `fit: box`                                                                          | directly in a positioned box, the primitive fills the box's height with its content at the top (without it, the content's height)                                                                                                                                                    |
| `header: chevron` with `headerFill`, `headerInk`, `lastFill`, `bodyFill`, `bodyInk` | on a primitive with children (a step list): each child's title and date on one filled chevron in a row, the last in `lastFill`; under it, a spacing step down, the icon and body on a `bodyFill` panel that takes the look's `border` and `radius` (the list itself then draws none) |

A look's rules come after the tone rules, so a look wins over a tone. Adding a look is a minor
release, changing one a patch and removing one a major. A story without `look=` renders as before.

### Kickers and step dates

A design may declare a string attribute `kicker` on `callout` and `band`, and `date` on `step`. A
kicker renders above the callout's or band's text in the design's bold weight (beside the icon,
which then spans both rows); a step's date sits between its title and its body. A design that does
not declare them is unchanged.

## Region weight, ink, size and alignment

A layout's region (`layouts.<id>.regions.<name>`) may set five optional keys. A region without
them renders exactly as before.

| Key      | Values                                                                         | Effect                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `weight` | `light`, `regular`, `medium`, `bold` (a name of `fonts.weights`) or 100 to 900 | the region's font weight, which also reaches the heading the compiler makes inside it (a title is an `h1`, a subtitle an `h2`, and both otherwise keep the browser's bold) |
| `ink`    | a token                                                                        | the region's text colour, over the surface's role                                                                                                                          |
| `scale`  | a step of the design's `scale`                                                 | the region's text size, over the engine's step for the region's name (a kicker is `lead`, a date `small`)                                                                  |
| `align`  | `start`, `center`, `end`                                                       | horizontal text alignment                                                                                                                                                  |
| `valign` | `top`, `middle`, `bottom`                                                      | where the text sits in the region's box (an inline or list region; a positionable content region places its boxes itself)                                                  |

A weight name the design's `fonts.weights` does not define, and a token or scale step it does not
define, are errors at the key's path. The Design area's slide preview reads the same keys. On a layout whose
kicker flows under its title (same left edge and width), `valign: bottom` on the title keeps a
one-line title just above the kicker and lets a longer one grow upwards; the neutral design's
`section-mirrored` layout uses it.
