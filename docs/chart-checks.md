# Chart checks

A chart can be valid in the [chart format](chart-format.md) and still fail its reader: the bars
of a waterfall start above zero, a pie has twelve slices, two series share a colour, nobody can
tell where the numbers come from. The chart checks read a chart as a reader will meet it and say,
in one sentence, what to fix and why it matters to that reader. Each result carries a severity
and a route to the place in the chart editor where it is fixed.

**What exists today.** The checks are one pure module, `src/chart/chart-checks.mjs` (types in
`chart-checks.d.mts`), with no React, DOM or Node dependency, so the editor, the server and MCP
can share it. The chart editor runs them while a chart is edited and lists what they find (below).
Publishing refuses a chart with a blocking check, and the MCP `chart` tool answers the same results
(both below). Tests: `scripts/tests/chart-checks.test.mjs` (the module),
`scripts/tests/chart-editor-checks.test.mjs` (the editor), `scripts/tests/chart-publish-checks.test.mjs`
(the refusal and its answers) and the DB suite `managed-chart` (the refusal on the publish path).

## In the chart editor

Only a person editing a chart sees the checks; a reader never does.

- **The entry** is one icon in the bar, between Redo and Done, with the number of things to fix.
  Its name says the number too: "Checks: 3 to fix", "Checks: nothing to fix", or "Checks: the
  source has a problem" while the source is not a valid chart, which cannot be checked. In a
  narrow bar it is an item of the options menu.
- **The list** takes the inspector's place in the Chart view, from whichever view it is opened. It
  shows the sentence of each result under "Fix before sharing" (blocking), "Worth fixing" (warning)
  and "Small improvements" (hint), each with its count. With no result it says "Nothing to fix.
  This chart passes every check."
- **Choosing a result** closes the list, opens the view its route names and puts the focus on the
  control that fixes it. The list also closes on Escape (the focus returns to the entry), on
  selecting something, on choosing a step and on changing the view.
- **When they run.** Once when the editor opens, then 200 ms after the last change of the chart,
  of the previewed scheme or of the page's theme, so typing is never held up.
- **The colours** are the theme's `--chart-1` to `--chart-12` as they compute in the scheme being
  previewed, light or dark. If they cannot be read, the list says the colours were not checked.
- **A filled map's regions** (DG-566): the editor loads the border layer the map names and matches
  its rows to it. Where `map-rows-unmatched` can suggest a region for a row, the result has a
  **Rename** button under it, which writes every suggested name into the data in one edit (one
  undo); the list stays open. Without a layer the list says the rows were not matched.

## Calling the checks

```js
import { checkChart } from "./src/chart/chart-checks.mjs";

const { results, notRun } = checkChart(chart, { palette });
```

- `chart` is the normalized chart, the `chart` of `loadChart(text)`. A chart with errors has no
  normalized form and is not checked; its diagnostics come first.
- `palette` is optional: the theme's categorical chart colours in drawing order (`--chart-1`,
  `--chart-2`, ...), resolved to colour values (hex, `rgb()`, `hsl()`, `oklch()`, `oklab()`). The
  library gives series, slice or colour-by value number _n_ the colour _n_ of this list, starting
  over when the list runs out. Without a palette the two colour checks are not guessed: they are
  listed in `notRun`.
- `results` lists what to fix: the most severe first, then in the order of the table below.
- `notRun` lists checks that apply to the chart but could not run, as `{ id, reason }`.
  `no-palette`: no palette was given. `palette-unread`: no pair of palette colours could be read
  (for example, every entry is still a `var(...)`). `no-borders`: a filled map was checked
  without `regions`.
- `regions` is optional, for a filled map: `mapRegionFindings(matchMapRegions(layer, rows))`, how
  its rows match its border layer (`src/geography/`). The editor loads the layer and passes it;
  the server and MCP do not load border layers, so there `map-rows-unmatched` is in `notRun`.

`CHART_CHECKS` is the catalogue (id, group, severity, label, which charts it reads, whether it
needs the palette), `CHART_CHECK_LIMITS` every threshold, and `CHART_CHECK_SEVERITIES` the
severities, the most severe first.

## A result

```json
{
  "id": "pie-too-many-slices",
  "group": "form",
  "severity": "warning",
  "message": "This pie has 12 slices, and past 6 a reader can no longer compare their sizes: keep the largest and group the rest as Other, or draw bars.",
  "route": { "view": "chart", "setting": "slices-kept" },
  "detail": { "slices": 12, "limit": 6 }
}
```

| Field      | Meaning                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------- |
| `id`       | The check, from the table below. Stable: tests, a publish refusal and MCP refer to it.    |
| `group`    | `axis`, `form`, `source`, `screen-reader`, `colour`, `series` or `phone`, for a panel.    |
| `severity` | `blocking`, `warning` or `hint`, as below.                                                |
| `message`  | One plain sentence: what is wrong for the reader, then, after a colon, what to do.        |
| `route`    | Where the fix is made, as data (below).                                                   |
| `detail`   | The numbers behind the message: counts and the limit, the two colours and their distance. |

### Severities

- `blocking`: the chart says something untrue about its numbers. Such a chart is never published
  (below).
- `warning`: a reader is likely to misread the chart, or cannot check or hear it.
- `hint`: a reader loses some ease; the author may well have a reason.

### Routes

A route is one of four shapes. The editor follows it with one click (`goToFix` in
`src/chart/chart-editor-checks.tsx`).

| Route                                      | Opens                                                                                                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ view: "chart", select: { kind, id? } }` | The chart view with that thing selected, as a click on the sheet selects it: `kind` `source`, `series` (with the series key as `id`) or `part` (with the part's `id`; the focus goes to the series the part draws). |
| `{ view: "chart", section }`               | The chart view with that settings section: `form` (the form picker), `panels` (small multiples) or `screen-readers` (the description).                                                                              |
| `{ view: "chart", setting }`               | The chart view with that drawing option shown, under More too: `setting` is an option id of `DESIGN_OPTIONS` (`src/chart/chart-design-options.mjs`).                                                                |
| `{ view: "data", column? }`                | The data view, at that column when one is named.                                                                                                                                                                    |

A finding that is fixed in one chart part (its own form, or the series it draws) leads to that part
and names it in `detail.part`.

## When a chart is published

A chart with a blocking check is never published, in any folder, through the hosted app or MCP:
there is no folder setting that lets one through (DG-561, a product call of the chart track,
2026-12-19). The rule applies only when a version is published, so a draft still saves, Export and
preview still draw it, and a version published before stays as it is.

A chart whose text reads a table is not published yet either, whatever else it holds: the same 422, with
the code `reads-table`.

The refusal is 422 `validation-failed`. Its sentence names the chart and each check's fix ("This
chart cannot be published. “Sales by region”: A pie cannot show the negative value of -5: …"), and each
problem carries the check's `id` as `code` and its `route`, so a reviewer opens the fix. The server
runs the checks without a palette (`server/managed/chart-publish-checks.mjs`): the colour checks are
warnings and never decide a publication.

`bars-from-zero` is a warning, not blocking: Zoom to the changes is an option the editor offers for
a waterfall, the library draws it honestly (true step lengths, the totals as points), and an
option the editor offers must not make a chart unpublishable. The check still says what the zoom
costs the reader.

## Over MCP

The `chart` tool's `create`, `write` (its `dryRun` too) and `validate` answer `checks`
(`{ results, notRun }`, the same shape as above). Colours are checked against the shipped theme's
light chart palette (`server/managed/chart-palette.mjs`), the colours the editor reads from the app
theme. A refused publication answers MCP with `checks` (id, severity, message, route) and advice of
its own.

## The checks

| Id                          | Severity | Reads                                                                                                         | Fires when                                                                                                                                                                                                                                                                   | Route                                                                                                                                                                                                                           |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bars-from-zero`            | warning  | Bar-drawn forms and waterfall                                                                                 | The value axis of bars does not start at zero: today, a waterfall with Zoom to the changes on                                                                                                                                                                                | setting `waterfall-zoom`                                                                                                                                                                                                        |
| `pie-negative`              | blocking | Pie, donut                                                                                                    | Any value is below zero                                                                                                                                                                                                                                                      | section `form`                                                                                                                                                                                                                  |
| `shares-negative`           | blocking | Stacked area and stacked bars drawn as shares of 100 %                                                        | Any value is below zero, also one outside the window; the chart then draws the amounts                                                                                                                                                                                       | setting `stack-shares`                                                                                                                                                                                                          |
| `middle-negative`           | blocking | Stacked bars drawn from a middle line                                                                         | Any value is below zero, also one outside the window; the chart then draws ordinary stacks                                                                                                                                                                                   | setting `stack-middle`                                                                                                                                                                                                          |
| `tree-adds-up`              | blocking | Driver tree                                                                                                   | A parent's own value differs from what its items make by more than 0.5 % of the larger of the two, in any period; an empty cell is worked out and never fails; `detail.mismatches` names each row and period (DG-565)                                                        | data, the column of the first period that does not add up                                                                                                                                                                       |
| `links-drawn`               | warning  | Flow, network                                                                                                 | A row is not drawn: a name is empty, a name links to itself, the chart holds 60 names already, or (in a flow) the amount is empty, zero or negative or the row would close a loop; `detail.rows` counts them and `detail.skipped` gives each `{row, reason}` (DG-565 part D) | data, the `x` column                                                                                                                                                                                                            |
| `source-missing`            | warning  | Every chart, key-figure cards included                                                                        | The source line is empty or hidden                                                                                                                                                                                                                                           | select `source`                                                                                                                                                                                                                 |
| `screen-reader-description` | warning  | Every drawn form                                                                                              | No headline is shown and `text.description` is empty, so a screen reader says the title but not what the chart shows                                                                                                                                                         | section `screen-readers`                                                                                                                                                                                                        |
| `colours-distinct`          | warning  | Forms the library colours by series, slice or colour-by value; shared colours                                 | Two of the colours drawn are closer than 5 (Oklab distance times 100), a repeated colour included                                                                                                                                                                            | for series: select the series when each is a value column, or data, the column that names them; for slices setting `slices-kept` (pie) or section `form` (donut); setting `colour-by`; the part, when a part draws its own form |
| `colours-colour-blind`      | warning  | As above                                                                                                      | Two colours a reader with normal vision tells apart are closer than 5 under simulated deuteranopia, protanopia or tritanopia                                                                                                                                                 | As above                                                                                                                                                                                                                        |
| `too-many-series`           | warning  | Line, area, stream, bar, radar and scatter forms; not a line, area or bar chart in panels                     | More than 6 series; more than 12 for a line that emphasises one series                                                                                                                                                                                                       | section `panels` for a line, area or bar, section `form` for another form; the part, when a small part or a part with its own form draws them                                                                                   |
| `pie-too-many-slices`       | warning  | Pie, donut                                                                                                    | More than 6 slices drawn, counting Other once when Slices before Other is set                                                                                                                                                                                                | setting `slices-kept`                                                                                                                                                                                                           |
| `scale-rows`                | warning  | Scale                                                                                                         | A row is no segment: its start or its end is empty, or the end is not higher than the start                                                                                                                                                                                  | data, the column of the ends                                                                                                                                                                                                    |
| `emphasis-whole-series`     | warning  | Every drawn form but lines, bars, pie, donut, treemap, unit chart, table, filled map, heat grid and waterfall | The emphasis of the chart or of a step sets apart single values (a point rule, or a pick with an x value), which this drawing cannot colour on their own (DG-563)                                                                                                            | section `form`; the part, when it draws its own form                                                                                                                                                                            |
| `line-unordered-categories` | warning  | Line, area, stream with a text column across                                                                  | Three or more categories that do not read as a sequence (every one carries a digit, or all are months, or all are weekdays)                                                                                                                                                  | section `form`; the part, when it draws its own form                                                                                                                                                                            |
| `phone-categories`          | warning  | Bar, two-point rows, waterfall, funnel, radar, heat grid with a text column across                            | More than 12 categories                                                                                                                                                                                                                                                      | data, the column across                                                                                                                                                                                                         |
| `table-too-wide`            | warning  | Table with small charts, unless a phone shows a card per row                                                  | On a phone, the row names (96 pixels) and the columns a phone shows (72, 120 or 200 pixels by width) need more than 360 pixels (DG-564)                                                                                                                                      | section `table`                                                                                                                                                                                                                 |
| `map-rows-unmatched`        | warning  | Filled map, once its border layer is loaded                                                                   | A row's place (the `x` column) names no region of the layer, names more than one, or names a region the layer leaves out; `detail.fixes` holds the renames to the closest region names (DG-566)                                                                              | data, the column of places                                                                                                                                                                                                      |
| `phone-long-labels`         | hint     | Every drawn form but scale, which cuts no name                                                                | A category, or a series name when there are two or more series, is longer than 20 characters                                                                                                                                                                                 | data, the column that holds the label                                                                                                                                                                                           |

### Why these thresholds

- **Phone: 12 categories, 20 characters.** A phone sheet is 390 pixels wide with about 360 to draw
  in. Twelve categories leave about 30 pixels each, the least that holds a short label or a bar a
  finger can point at; twelve also covers a year of months. A label of 20 characters is about the
  width a phone shows before cutting it.
- **Table: 360 pixels.** The same 360 pixels a phone draws in. A table wider than that scrolls
  sideways, and a reader does not know the columns past the edge are there. Each column counts
  its least width, so a table that passes still fits when its texts are short.
- **Colour: 5.** Two colours closer than 5 in Oklab (times 100) are hard to tell apart in a
  small key swatch, though one step above the just-noticeable difference of about 2. Five is low
  enough that a well-made palette passes for its first series; with the neutral pack palette the
  closest pair among the first four series is about 5.9.
- **Series: 6, or 12 with emphasis.** A reader matches about six colours to a key or to names at
  line ends. A line that emphasises one series draws the rest as grey context, read as a mass,
  not one by one.
- **Pie: 6 slices.** Past six, slices are too thin to compare by angle.

### Which charts a check reads

- **Key-figure cards** (the twelve card forms) are checked for their source only. They draw
  numbers, not colours, axes or categories. Each card reads out its own sentence and values, so
  the description, which a card chart can have too, is not asked for.
- **Forms drawn by the sheet itself.** The form `line` draws every series in one ink, or the
  emphasised series in the accent and the rest in grey, with names at line ends: the colour checks
  do not read it, except in a combined chart with shared colours.
- **Not yet read by the colour checks:** treemap, heat grid, calendar, filled map and unit
  charts (colour scales rather than one colour per series), and the accent-against-grey pair of a
  line with emphasis.
- **Combined charts.** The headline, the description and the source are checked once for the
  whole. Each chart part is then checked as it is drawn: in its own form, with its one series, and,
  for a small part, without the panels. A form no part draws is not checked. Two parts with the
  same problem and the same fix give one result.
- **Shared colours.** When the parts share one colour per series
  ([Linked parts](chart-format.md#linked-parts)), the colour checks read those colours once, for the
  whole chart, lines included, and lead to the series or the column that names them. With one
  series emphasised the others are grey, so there is nothing to compare.

## Known gaps

- **Bars from zero.** The chart library always draws a bar axis from zero, so today the only way
  bars leave zero is the waterfall zoom. A test fails if a drawing option is added that sets the
  value-axis range of bars, so the check grows with it.
- **The palette outside the editor.** The editor reads the theme's colours from the page. The
  server and MCP need the organization's theme colours, which a later milestone resolves.
- **More than six values of Colour by.** Past six the chart library draws a grey ramp instead of
  the theme's colours, so the colour checks read the wrong colours there.
- **Combined charts.** Past twelve series the parts share no colours, so a series may have another
  colour in each part; no check says so. Key-figure parts are not checked one by one.
- **Typed numbers in a headline** that no longer match the data are not yet a check.
