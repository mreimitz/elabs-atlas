# Chart checks

A chart can be valid in the [chart format](chart-format.md) and still fail its reader: the bars
of a waterfall start above zero, a pie has twelve slices, two series share a colour, nobody can
tell where the numbers come from. The chart checks read a chart as a reader will meet it and say,
in one sentence, what to fix and why it matters to that reader. Each result carries a severity
and a route to the place in the chart editor where it is fixed.

**What exists today.** The checks are one pure module, `src/chart/chart-checks.mjs` (types in
`chart-checks.d.mts`), with no React, DOM or Node dependency, so the editor, the server and MCP
can share it. Its tests are `scripts/tests/chart-checks.test.mjs`. Nothing calls it yet: showing
the results live in the editor, requiring blocking checks before a chart is published, and
returning them over MCP are later milestones of DG-561.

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
  (for example, every entry is still a `var(...)`).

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
| `id`       | The check, from the table below. Stable: tests, a folder policy and MCP refer to it.      |
| `group`    | `axis`, `form`, `source`, `screen-reader`, `colour`, `series` or `phone`, for a panel.    |
| `severity` | `blocking`, `warning` or `hint`, as below.                                                |
| `message`  | One plain sentence: what is wrong for the reader, then, after a colon, what to do.        |
| `route`    | Where the fix is made, as data (below).                                                   |
| `detail`   | The numbers behind the message: counts and the limit, the two colours and their distance. |

### Severities

- `blocking`: the chart says something untrue about its numbers. A folder may later require
  that no blocking check fails before a chart is published.
- `warning`: a reader is likely to misread the chart, or cannot check or hear it.
- `hint`: a reader loses some ease; the author may well have a reason.

### Routes

A route is one of four shapes. The editor follows it with one click.

| Route                                      | Opens                                                                                                                                               |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ view: "chart", select: { kind, id? } }` | The chart view with that thing selected, as a click on the sheet selects it: `kind` `headline`, `source` or `series` (with the series key as `id`). |
| `{ view: "chart", section }`               | The chart view with that settings section open: `form` (the form picker) or `panels` (small multiples).                                             |
| `{ view: "chart", setting }`               | The chart view with that drawing option shown: `setting` is an option id of `DESIGN_OPTIONS` (`src/chart/chart-design-options.mjs`).                |
| `{ view: "data", column? }`                | The data view, at that column when one is named.                                                                                                    |

## The checks

| Id                          | Severity | Reads                                                                              | Fires when                                                                                                                   | Route                                                                                                    |
| --------------------------- | -------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `bars-from-zero`            | blocking | Bar-drawn forms and waterfall                                                      | The value axis of bars does not start at zero: today, a waterfall with Zoom to the changes on                                | setting `waterfall-zoom`                                                                                 |
| `pie-negative`              | blocking | Pie, donut                                                                         | Any value is below zero                                                                                                      | section `form`                                                                                           |
| `source-missing`            | warning  | Every chart, key-figure cards included                                             | The source line is empty or hidden                                                                                           | select `source`                                                                                          |
| `screen-reader-description` | warning  | Every drawn form                                                                   | The headline is empty or hidden, so a screen reader announces the chart by its title only                                    | select `headline`                                                                                        |
| `colours-distinct`          | warning  | Forms the library colours by series, slice or colour-by value                      | Two of the colours drawn are closer than 5 (Oklab distance times 100), a repeated colour included                            | select the series; for slices setting `slices-kept` (pie) or section `form` (donut); setting `colour-by` |
| `colours-colour-blind`      | warning  | As above                                                                           | Two colours a reader with normal vision tells apart are closer than 5 under simulated deuteranopia, protanopia or tritanopia | As above                                                                                                 |
| `too-many-series`           | warning  | Line, area, stream, bar, radar and scatter forms without panels                    | More than 6 series; more than 12 for a line that emphasises one series                                                       | section `panels`                                                                                         |
| `pie-too-many-slices`       | warning  | Pie, donut                                                                         | More than 6 slices drawn, counting Other once when Slices before Other is set                                                | setting `slices-kept` (pie), section `form` (donut)                                                      |
| `line-unordered-categories` | warning  | Line, area, stream with a text column across                                       | Three or more categories that do not read as a sequence (every one carries a digit, or all are months, or all are weekdays)  | section `form`                                                                                           |
| `phone-categories`          | warning  | Bar, two-point rows, waterfall, funnel, radar, heat grid with a text column across | More than 12 categories                                                                                                      | data, the column across                                                                                  |
| `phone-long-labels`         | hint     | Every drawn form                                                                   | A category, or a series name when there are two or more series, is longer than 20 characters                                 | data, the column that holds the label                                                                    |

### Why these thresholds

- **Phone: 12 categories, 20 characters.** A phone sheet is 390 pixels wide with about 360 to draw
  in. Twelve categories leave about 30 pixels each, the least that holds a short label or a bar a
  finger can point at; twelve also covers a year of months. A label of 20 characters is about the
  width a phone shows before cutting it.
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
  numbers, not colours, axes or categories, and their text alternative is generated from their
  figures, not from a headline.
- **Forms drawn by the sheet itself.** The form `line` draws every series in one ink, or the
  emphasised series in the accent and the rest in grey, with names at line ends: the colour checks
  do not read it.
- **Not yet read by the colour checks:** treemap, heat grid, calendar, filled map and unit
  charts (colour scales rather than one colour per series), and the accent-against-grey pair of a
  line with emphasis.
- **Combined charts.** A chart with figures above it or a note beside it is one chart: its
  headline, subheader and source are checked once for the whole, and the drawn form is checked
  as above. Key-figure parts inside a chart are not checked one by one.

## Known gaps

- **No written screen-reader description.** The format has no field for a description written for
  screen readers. The sheet names the chart by its headline (or its title when the headline is
  empty) and adds a generated text alternative of each panel. The check
  `screen-reader-description` therefore asks for a headline; it is named for the description the
  format should gain, and will read that field once it exists.
- **Bars from zero.** The chart library always draws a bar axis from zero, so today the only way
  bars leave zero is the waterfall zoom. A test fails if a drawing option is added that sets the
  value-axis range of bars, so the check grows with it.
- **The palette.** The caller resolves the theme's colours. The editor can read them from the
  page; the server and MCP need the organization's theme colours, which a later milestone
  resolves.
- **Typed numbers in a headline** that no longer match the data are not yet a check.
