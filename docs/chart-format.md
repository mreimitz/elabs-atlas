# Chart format, version 1

A chart is one YAML source: its data, the form it is drawn in, the marks and emphasis that make
its point, the text around it, and a walkthrough of saved states. This page is the contract of
that source.

**What exists today.** The format is implemented as four modules with no user interface and no
server behind them: `src/spec/chart-schema.mjs` (constants, form catalogue, limits),
`src/spec/chart-source.mjs` (read, validate, normalize, write), `src/spec/chart-values.mjs`
(values computed from the data) and `src/spec/chart-starters.mjs` (three starting charts). Their
tests are `scripts/tests/chart-source.test.mjs` and `scripts/tests/chart-values.test.mjs`.

**What does not exist yet.** Atlas has no hosted chart asset, no chart editor and no MCP tool for
this format, and nothing draws a chart from it. The chart block inside a document is a
different, older format and is unchanged. No JSON Schema is
published for this format.

## Example

```yaml
chart: 1
title: On-time delivery 2026
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: region, label: Region, type: text }
    - { key: on_time, label: On-time delivery, type: number, unit: "%" }
  rows:
    - [2026-11, North, 95]
    - [2026-12, North, 96]
    - [2026-11, South, 85]
    - [2026-12, South, 84]
encoding: { x: month, y: on_time, series: region }
panels: { by: region, order: data, sharedScale: true }
marks:
  - { id: target, kind: reference-line, value: 90, label: Target, shade: below }
emphasis: { mode: rule, rule: furthest-below-reference }
text:
  headline:
    text: "{below.count} of {series.count} regions ended the year below the {reference.value} % target"
  source:
    text: Sample data.
parts:
  - { id: figure-below, kind: figure, value: below-count }
  - { id: chart, kind: chart, width: full }
steps:
  - id: step-target
    title: The target
    narration: A region is on target when December reaches the line.
    state: { marks: [target], emphasis: { mode: "off" } }
```

## Fields

Every key not listed here is refused (`unknown-prop`). Required keys are marked.

| Key        | Required | Meaning                                                                    |
| ---------- | -------- | -------------------------------------------------------------------------- |
| `chart`    | yes      | Format version; the number `1`.                                            |
| `title`    | yes      | The chart's name. Text, not empty.                                         |
| `form`     | yes      | One buildable form of the catalogue (see [Forms](#forms)).                 |
| `data`     | yes      | The table: `columns` and `rows`.                                           |
| `encoding` | yes      | Which columns are drawn: `x`, `y`, `series`.                               |
| `panels`   | no       | Split into one small chart per value of a column.                          |
| `marks`    | no       | Reference lines, ranges and notes on the chart.                            |
| `emphasis` | no       | Which series is drawn in colour. Default: `{ mode: off }`.                 |
| `text`     | no       | `headline`, `subheader`, `source`.                                         |
| `parts`    | yes      | The arrangement: figures, the chart, short texts, in reading order.        |
| `steps`    | no       | The walkthrough: each step is a state of this chart.                       |
| `design`   | no       | Plain option values handed to the drawing library (see [Design](#design)). |

The source carries no ID of its own: the identity of a stored chart belongs to whatever stores
it.

### data

`columns` is a list of at least one `{ key, type, label?, unit? }`.

- `key`: starts with a letter, then letters, digits or `_`, at most 64 characters; unique.
- `type`: `date`, `number` or `text`.
- `label`: the name shown; the key when absent.
- `unit`: number columns only, written after a value (`84 %`).

`rows` is a list of rows; a row is a list with one cell per column, in column order.

| Column type | A cell is                                                                            |
| ----------- | ------------------------------------------------------------------------------------ |
| `number`    | a finite number, or empty (`null`): a gap                                            |
| `date`      | `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, a real calendar date; a bare year may be a number |
| `text`      | text (a number or date meant as text is quoted)                                      |

### encoding

- `x`: any column.
- `y`: one number column, or a list of number columns.
- `series`: optional text column. With it, `y` is one column and each value of the series column
  is a series. Without it, each `y` column is a series.

A series is named by its value in the series column, or by its `y` column key. `emphasis.pick`
and a note's `at.series` use that name.

### panels

`{ by, order?, sharedScale? }`: one small chart per value of the text column `by`.

- `order`: `data` (default, as in the rows), `lowest-last-first` or `highest-last-first` (by the
  last value of each panel; a panel that draws several series is ranked by their mean).
- `sharedScale`: `true` (default) gives every panel the same value axis.

### marks

Each mark has an `id` and a `kind`.

| Kind             | Fields                                         | Meaning                                                                                                                                             |
| ---------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reference-line` | `value`, `label?`, `shade?: off\|below\|above` | A target, limit or average to read against. `shade` tints the side named; default `off`.                                                            |
| `range`          | `from`, `to`, `axis?: x\|y`, `label?`          | `y`: a band of values, two numbers, `from` below `to`. `x`: a period, two values of the x column. Default axis: `y` for two numbers, otherwise `x`. |
| `note`           | `at: { x, series? }`, `text`                   | One sentence at a point: `x` is a value of the x column, `series` one of the chart's series.                                                        |

### emphasis

`{ mode, rule?, pick? }`.

- `mode: off`: every series is drawn alike.
- `mode: pick` with `pick: <series>`: that series stays in colour, whatever the data says.
- `mode: rule` with `rule`:
  - `furthest-below-reference`: the series whose last value is lowest among those under the
    first reference line shown. No series under the line: none is emphasised. The chart must
    have a reference line.
  - `highest-last`: the series with the highest last value.
  - `largest-change`: the series whose last value differs most from its first, up or down.

### text

`headline`, `subheader` and `source`, each `{ text?, show? }`; `show` defaults to `true`. A
headline and a subheader may hold [value placeholders](#computed-values).

### parts

An ordered list of at most six parts with exactly one `chart` part. Each part has an `id`.

| Kind     | Fields                                                        | Defaults          |
| -------- | ------------------------------------------------------------- | ----------------- |
| `figure` | `value`, `width?: quarter\|third\|half`, `phone?: show\|hide` | `quarter`, `show` |
| `chart`  | `width?: two-thirds\|full`                                    | `full`            |
| `text`   | `text`, `width?: third\|half\|full`, `phone?: show\|hide`     | `full`, `show`    |

A figure's `value` is one of `below-count`, `lowest-last`, `highest-last`, `average-last`,
`largest-gain`. A text part may hold value placeholders. `phone: hide` leaves the part out on a
phone-width layout.

### steps

Each step is `{ id, title?, narration?, state? }`. `state` overrides, for that step only:

- `marks`: the list of mark IDs shown. Absent: all marks. `[]`: none.
- `emphasis`: an emphasis mapping as above.
- `panels`: a panels mapping as above, or `off` for one chart.

A step may keep the rule `furthest-below-reference` while hiding the reference line; nothing is
emphasised in that step.

### IDs

Marks, parts and steps share one set of IDs: a letter, then letters, digits, `_` or `-`, at most
64 characters, each used once.

### design

`design` is passed through as written and never interpreted by the format modules. It holds
mappings, lists, text, finite numbers, booleans and `null` only. It is refused when

- a text value contains markup (`<` directly followed by a letter, `/`, `!` or `?`) or script
  text (`function` at the start, `=>`, `javascript:`, `eval(`, `Function(`),
- a key is `__proto__`, `constructor` or `prototype`, or contains markup,
- it is nested more than 8 levels deep, or larger than 16,000 bytes written as JSON.

## Forms

`CHART_FORMS` lists every form with the reader's question it answers. A form is **buildable**
when the chart block of a document already has a chart type that draws it (the catalogue's
`draws` field names that type). A source naming a form that is not buildable is refused
(`form-not-buildable`), one naming a form outside the catalogue with `unknown-form`. Buildable
says a drawing exists for the form; it does not say this format is connected to it yet.

| Question                     | Buildable forms                                                                                  | In the catalogue, not buildable                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| How did it change?           | `line`, `area`, `stacked-area`, `stream`, `columns`, `rank-over-time`, `calendar`, `candlestick` | `slope`                                                 |
| Which is bigger?             | `bars`, `ranked-bars`, `grouped-bars`, `stacked-bars`, `radar`                                   | `dot-plot`, `parallel-lines`                            |
| How far from the goal?       | `two-point-rows`, `bars-against-reference`, `area-against-threshold`                             | `arrow-plot`, `target-bar`, `before-after`              |
| What makes up the whole?     | `stacked-bars`, `pie`, `donut`, `treemap`, `unit-chart`                                          |                                                         |
| What drove the change?       | `waterfall`                                                                                      | `bridge-subtotals`, `driver-tree`                       |
| How is it spread?            | `histogram`, `box`, `strip`, `scatter`                                                           | `bubble`, `density`                                     |
| Where is the pattern?        | `calendar`, `heat-grid`                                                                          | `cohort-grid`                                           |
| How does it flow or connect? | `funnel`                                                                                         | `flow`, `tree`, `network`                               |
| Where does it happen?        | `filled-map`                                                                                     | `symbol-map`                                            |
| What is the number?          | `key-figure`                                                                                     | `figure-with-trend`, `gauge`, `table-with-small-charts` |

The fields above (`encoding`, panels, marks, emphasis, computed values) describe charts with an
x column, value columns and series. A form with another data shape (a map, a tree) is accepted by
name when buildable, but version 1 defines no fields of its own for it.

## Computed values

`computeChartValues(chart, { step? })` reads the data and the marks shown and returns, by rule
and without any model: the number of series, the first reference line shown, the series whose
last value is under that line, the series with the lowest and the highest last value, the mean of
the last values, the series with the largest gain (last minus first), and the emphasised series.
A series' last value is its last point in row order that is not a gap.

A headline, a subheader and a text part may hold placeholders, written in braces. Only a dotted
lower-case name in braces is a placeholder; any other brace is plain text.

| Placeholder                         | Replaced by                                              |
| ----------------------------------- | -------------------------------------------------------- |
| `{series.count}`                    | number of series                                         |
| `{reference.value}`                 | value of the first reference line shown                  |
| `{reference.label}`                 | its label                                                |
| `{below.count}`                     | number of series whose last value is under that line     |
| `{lowest.name}`, `{lowest.value}`   | series with the lowest last value, and that value        |
| `{highest.name}`, `{highest.value}` | series with the highest last value, and that value       |
| `{average.last}`                    | mean of the last values                                  |
| `{gain.name}`, `{gain.value}`       | series with the largest gain, and the gain with its sign |
| `{emphasis.name}`                   | the emphasised series                                    |

Numbers are written with as many decimals as the most precise drawn value has, at most three,
without a unit. A value exactly on the reference line is not under it.

A placeholder with an unknown name is refused when the source is validated
(`unknown-placeholder`). A known placeholder can still have no value in a given state (no
reference line shown, no series emphasised, no data): `fillChartText(text, values)` then leaves it
as written and lists it in `unresolved`, so the caller can warn instead of showing a wrong
number.

`chartFigure(chart, name, { step? })` returns the `{ value, label }` of a figure part, the value
with the unit of the first `y` column; `value` is `null` when it cannot be computed.
`chartPanels` returns the panel names in drawing order, `resolveChartState` the marks, emphasis
and panels of one step.

## Limits

| Limit (`CHART_LIMITS`) | Value     | Counts                                                    |
| ---------------------- | --------- | --------------------------------------------------------- |
| `bytes`                | 1,000,000 | UTF-8 bytes of the source; over it nothing is parsed      |
| `rows`                 | 5,000     | rows                                                      |
| `columns`              | 50        | columns                                                   |
| `cell`                 | 200       | characters of one text or date cell                       |
| `series`               | 50        | series drawn                                              |
| `marks`                | 30        | marks                                                     |
| `parts`                | 6         | parts                                                     |
| `steps`                | 30        | steps                                                     |
| `label`                | 200       | characters of a title, label, unit or picked series name  |
| `text`                 | 600       | characters of a headline, subheader, source, note or text |
| `narration`            | 2,000     | characters of a step's narration                          |
| `design`               | 16,000    | bytes of `design` as JSON                                 |
| `designDepth`          | 8         | levels of nesting in `design`                             |

One over a limit gives `capacity-exceeded` with `limit` naming the row of this table.

## Errors

`loadChart(text)` returns `{ chart, diagnostics }`. `chart` is `null` when any diagnostic is
reported; a valid chart has none. A diagnostic is
`{ code, severity: "error", path, message, limit?, line? }`: `path` is the place in the source
(`marks[2].value`, `""` for the whole source), `message` one plain sentence, `line` the 1-based
line when it can be found. At most 200 are reported. The functions never throw on user input.

| Code                   | Reported when                                                                   |
| ---------------------- | ------------------------------------------------------------------------------- |
| `yaml-syntax`          | the text is not readable YAML                                                   |
| `yaml-duplicate-key`   | a key appears twice in one mapping                                              |
| `yaml-unsupported`     | the source uses an anchor, an alias, an explicit tag or several documents       |
| `not-a-chart`          | the source is not text, not a mapping, or has no `chart` key                    |
| `unsupported-version`  | `chart` is not `1`                                                              |
| `unknown-prop`         | a key is not part of the format at that place                                   |
| `missing-prop`         | a required key is absent                                                        |
| `wrong-type`           | a value has the wrong kind (text where a mapping is expected, and so on)        |
| `not-in-enum`          | a word is not one of the allowed ones                                           |
| `out-of-range`         | an empty required text, a number that is not finite, a band with `to` not above |
| `bad-id`               | an ID or a column key has the wrong shape                                       |
| `duplicate-id`         | an ID is used twice among marks, parts and steps                                |
| `unknown-form`         | `form` is not in the catalogue                                                  |
| `form-not-buildable`   | `form` is in the catalogue and cannot be drawn yet                              |
| `duplicate-column`     | a column key is used twice                                                      |
| `bad-row`              | a row is not a list with one cell per column                                    |
| `bad-cell`             | a cell does not fit its column's type                                           |
| `unknown-column`       | `encoding` or `panels.by` names a column the data does not have                 |
| `bad-column-type`      | a column has the wrong type for its role; a unit on a column that is no number  |
| `bad-encoding`         | a column used twice, or several `y` columns together with a `series` column     |
| `bad-parts`            | not exactly one `chart` part                                                    |
| `unknown-reference`    | a series, an x value or a mark ID that the chart does not have                  |
| `rule-needs-reference` | the rule `furthest-below-reference` on a chart with no reference line           |
| `unknown-placeholder`  | a placeholder name the chart cannot fill                                        |
| `unsafe-design`        | markup, script text or a prototype key in `design`                              |
| `capacity-exceeded`    | one over a limit                                                                |

## Reading and writing

- `parseChart(text, { maxBytes? })` reads the YAML only.
- `validateChart(value)` checks a plain value and returns the diagnostics.
- `normalizeChart(value)` fills every default of a valid value.
- `loadChart(text)` does all three.
- `serializeChart(chart)` writes a normalized chart as YAML. Loading the result gives the same
  chart. It writes canonical text: comments and the author's layout of the original source are
  not kept.

## Starters

`CHART_STARTERS` holds three valid sources for the form `line` on one sample (on-time delivery
by region, monthly, one year): `chart-only`, `figures-above` (four key figures above the chart)
and `figures-and-note` (four key figures, the chart at two thirds, a short text beside it).
