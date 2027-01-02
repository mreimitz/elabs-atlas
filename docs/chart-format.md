# Chart format, version 1

A chart is one YAML source: its data, the form it is drawn in, the marks and emphasis that make
its point, the text around it, and a walkthrough of saved states. This page is the contract of
that source.

**What exists today.** The format is implemented as four modules: `src/spec/chart-schema.mjs` (constants, form catalogue, limits),
`src/spec/chart-source.mjs` (read, validate, normalize, write), `src/spec/chart-values.mjs`
(values computed from the data) and `src/spec/chart-starters.mjs` (three starting charts). Their
tests are `scripts/tests/chart-source.test.mjs` and `scripts/tests/chart-values.test.mjs`. A
chart is a hosted asset of kind `chart` (DG-554): the server checks every create and save with
this format and refuses an invalid chart with its diagnostics, keeps its revisions, and finds it
by its title, texts and column labels ([managed-platform-contract.md](managed-platform-contract.md)).
Opening a chart shows it drawn, read only. The MCP tool `chart` reads, creates, checks, writes
and lists charts ([managed-mcp.md](managed-mcp.md)). The format's JSON Schema is published as
`schema/chart.v1.json`; it describes the shape, and the rules that cross fields (references,
computed values, limits by count) are checked only by the format's validator.

**Key-figure card forms.** Twelve more forms describe key-figure cards (a number with its
target, its pace, its forecast and so on). A source naming one of them is valid, everything
such a card states is computed, and the chart sheet draws it as cards. They have their own
fields, described in
[Key-figure card forms](#key-figure-card-forms); everything before that section describes the
drawn forms.

**Editing.** A person who may save a chart edits it on its own page: the chart, its data and its
source, with settings for the encoding, the drawing and the selected series or axis. The MCP tool
and the API change the same text; the tool's `operations` apply the editor's own edits to data,
column roles, the language, parts, rows, texts, marks, the emphasis, the window, narrow sizes and steps
(`server/managed/chart-operations.mjs`). The chart block inside a document is a different, older format
and keeps its own dialog until it is converted.

**Placing a chart in a document.** A Markdown document places a saved chart with the leaf
directive `::chart-asset{ref=ws/<chart id>}` (optional `title`, `description`, `caption`,
`width`, `align`, `heading`). `heading=false` draws the chart without its headline and subheader
in that place only, for a document or a slide that already says what the chart shows; the chart
itself and its other placements keep them. A story slide takes the same attribute. The
document's save pins the chart's revision, drawn as the chart page draws
it. As with every embed, the pinned view keeps that revision until the document is saved again,
while the live view follows the chart. A newer chart revision shows to
the document's author as an outdated-pins notice with one action that moves the pins. A reader
who may not read the chart sees a neutral placeholder, never its data. The directive is named
`chart-asset`, not `chart`, because `:::chart{type}` is the older block of inline CSV
([managed-platform-contract.md](managed-platform-contract.md), "Chart placements").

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

| Key        | Required | Meaning                                                                     |
| ---------- | -------- | --------------------------------------------------------------------------- |
| `chart`    | yes      | Format version; the number `1`.                                             |
| `title`    | yes      | The chart's name. Text, not empty.                                          |
| `form`     | yes      | One buildable form of the catalogue (see [Forms](#forms)).                  |
| `data`     | yes      | The table: `columns` and `rows`, or a `table` asset the rows are read from. |
| `encoding` | yes      | Which columns are drawn: `x`, `y`, `series`.                                |
| `panels`   | no       | Split into one small chart per value of a column.                           |
| `marks`    | no       | Reference lines, ranges and notes on the chart.                             |
| `emphasis` | no       | Which series is drawn in colour. Default: `{ mode: off }`.                  |
| `table`    | no       | The columns of a table and how it sorts (see [table](#table)).              |
| `tree`     | no       | A tree's parent, operator and unit columns (see [tree](#tree)).             |
| `text`     | no       | The frame texts: written ones and two switches (see below).                 |
| `parts`    | yes      | The arrangement: figures, the chart, short texts, in reading order.         |
| `sizes`    | no       | What a text column or a phone arranges differently.                         |
| `steps`    | no       | The walkthrough: each step is a state of this chart.                        |
| `window`   | no       | The part of the data the chart shows: `{ from?, to? }` (see below).         |
| `design`   | no       | Plain option values handed to the drawing library (see [Design](#design)).  |
| `language` | no       | The language numbers, dates and generated words are written in.             |

The source carries no ID of its own: the identity of a stored chart belongs to whatever stores
it.

### data

`data` holds the chart's own `columns` and `rows`, described here, or names a table asset in `table`
([A chart that reads a table](#a-chart-that-reads-a-table)).

`columns` is a list of at least one `{ key, type, label?, unit?, format?, formula? }`.

- `key`: starts with a letter, then letters, digits or `_`, at most 64 characters; unique.
- `type`: `date`, `number` or `text`.
- `label`: the name shown; the key when absent.
- `unit`: number columns only, written after a value (`84 %`). With several `y` columns each value
  has the unit of its own column; the axis, a reference line and a mean name a unit only when all
  `y` columns have the same one.
- `format`: number and date columns only, how the chart writes the column's values
  ([Formats and language](#formats-and-language)).
- `formula`: number columns only, the column is worked out from the others
  ([Computed columns](#computed-columns)).

`rows` is a list of rows; a row is a list with one cell per column, in column order. A column with
a `formula` has no cell in them.

| Column type | A cell is                                                                            |
| ----------- | ------------------------------------------------------------------------------------ |
| `number`    | a finite number, or empty (`null`): a gap                                            |
| `date`      | `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, a real calendar date; a bare year may be a number |
| `text`      | text (a number or date meant as text is quoted)                                      |

### A chart that reads a table

Instead of its own rows a chart can name one table asset ([table-format.md](table-format.md)) and
read its rows from there. `data` holds either `table`, or `columns` and `rows`; both together, or
`table` with one of them, is refused.

**What exists today.** The format, its checks, the pure functions below and the server's read of the rows
(`GET /api/v1/charts/{documentId}/rows`, [managed-platform-contract.md](managed-platform-contract.md)), and
what the screen shows (**On screen**, below). Reading its text without the table's rows gives no chart and the problem
`rows-not-loaded`, so a save is refused and no place draws it as an empty chart. A version whose text
names a table is never published, whatever else the text holds (`reads-table`, answered like a blocking
check of [chart-checks.md](chart-checks.md)); the version published before stays.

**Who can read what.** People who can open this chart but not the table see no rows, but they can read the column names and values used in its settings.
Atlas itself never writes a column name or value from the table into the chart's text unless the author picked it.

**A published version is read from its fixed rows.** Its rows are the ones that went out with it, for everyone, also for
people who can open the table: changes in the table since are not in it. The answer says the day the values are from. Without
such a copy there are no rows to show, and the live table is never read instead. People who cannot open the table get the
published version where they may read it. Who reviews a request reads the rows it holds, also without the table.

**A request for a chart.** The review page draws the chart from its own rows, as sent and as published. A chart that
reads a table is drawn from the rows the request or the publication holds; where there are
none to ask for it says that its rows are not loaded and shows its text. The page asks for the rows by the request alone
(`GET /api/v1/proposals/{proposalId}/chart-rows`), because a reviewer is not told which document was submitted.

**On screen.** On the review page, the place of a chart that a document's request publishes draws the chart from the rows
that go out, with "Rows as of <date and time>." and, for a reviewer where the approval would take the chart, "Readers will see these rows.", a line when the table has newer rows, and
the request's notes. It says "This chart cannot be published like this." with the server's reason where the approval would
refuse it. A chart with no rows to show is a sentence, never an empty chart, and a failed read offers "Try again". The
approval waits until every such chart has been read (two at a time), and a chart that is not drawn or would be refused
counts as not shown. A chart already in Public keeps the sentence that its numbers are not shown. A request that was sent
back draws no rows. A chart in Public says "Rows as of <date and time>." below
the chart, in the reader's own format; thumbnails and live drafts do not. No request takes a fixed copy
by itself yet, so until one does, the review page says that the rows of such a chart cannot be shown.

**No picture and no download yet.** A chart that reads a table has no picture and no download yet; it is shown in Atlas
itself.

**In an export.** An export of a chart that reads a table carries no rows and says so: the Markdown export and the
flattened read put one note where the table would stand, a story scene's authored fallback gets the same sentence, and
the chart's download entries are off with their own sentence.

**Publishing on a fixed copy.** No caller hands in a copy yet. The check (`chartPublishRefusal(text, title, copy)`,
`server/managed/chart-publish-checks.mjs`) refuses a table chart that it is given no complete copy of. With one, it refuses
any use of an internal column and any value written that only an internal column holds (in a step, in the emphasis or in a
setting that names a series or a value of `x`), a column readers would not get for another reason than people's names,
rows that give no chart or nothing to draw, and a blocking check on the copied rows. Who may not open the table is told
no column, value or table. It is never asked when a chart is read. The value search has limits: in a step's title and text
only values of 3 or more characters are found, and headlines, mark texts and other free text are not searched.

```yaml
data:
  table:
    ref: ws/3f0c2a52-6f0e-4b52-9b0d-2f3a7c1e9d10
    view: this-year
    columns:
      - { key: month, type: date, label: Month, format: { style: month } }
      - { key: revenue, type: number, unit: EUR }
      - { key: cost, type: number, unit: EUR }
      - { key: margin, type: number, formula: "{revenue} - {cost}" }
```

- `ref` (required): one table, `ws/<table id>`.
- `view` (optional): the ID of one of the table's views; the chart reads the rows that view keeps, in
  the view's order. Without it: every row, in the table's own order.
- `columns` (required): the table's columns the chart uses, and how the chart reads each. An item has
  the shape and rules of an inline column. `key` is the key of a column of the table, except for a
  column with a `formula`: that one stays on the chart, is worked out from the others as in an
  inline chart, and no table column is read for it. `label`, `unit` and `format` are the chart's own; a
  column without a `label` shows its key.
- Everything else in the source (encoding, marks, texts, steps) is the same for both kinds of data.
  Only the source names the table; its rows are never written into it.

**The definition and the rows are read apart.**

| Call                                       | A chart that reads a table                                                                                  | A chart with its own rows |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------- |
| `loadChart(text)`, `readChart`             | no chart; `rows-not-loaded` at `data.table`, beside every problem of the definition                         | as always                 |
| `loadChartDefinition(text)`                | the chart with `data.rows: null`: the definition alone is checked                                           | the chart, with its rows  |
| `loadChart(text, { rows })`                | the chart with these rows, checked like inline rows; `rows` is a list of rows as an inline chart holds them | `rows` is not used        |
| `resolveChart(text, { table, rows, ... })` | the chart with the rows of the table, turned into chart rows first                                          | the chart, with its rows  |

- `data.rows: null` means "not loaded"; `[]` means the table has no rows. A drawing takes only a chart
  whose `data.rows` is a list.
- A loaded chart that reads a table carries `rowsFrom: { ref, view }` (`view` is `null` without one);
  `data` is `{ columns, rows }` exactly as for an inline chart. An inline chart has no `rowsFrom`.
- The definition alone is checked for everything that needs no value: the shape, column keys, types
  and roles, formulas, IDs, limits by count. What depends on values is checked as soon as the rows are
  given, by the rules of the next paragraph. Problems in given rows are at `data.rows[<row>][<cell>]`,
  counted from the first given row, although the source has no such place.
- `serializeChart` of a chart with `rowsFrom` writes `data.table`, whether its rows are loaded or not.

**When the rows change.** A table changes without anybody saving the chart, so a changed row never
takes the chart away, except a driver tree that would show a wrong total (see "In a driver tree" below). For a chart that reads a table a diagnostic has one of two severities:

- `error`: the definition is wrong, or nothing true can be drawn. There is no chart.
- `warning`: the definition names something the rows do not hold (any more). Same code, path and message
  as the error an inline chart gets; the chart is given.

| Warning, only for a chart that reads a table                                                                                                                                | Code                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| a series named by the emphasis, a note, a figure, a chart part, a step or a panel baseline, when a `series` column gives the series                                         | `unknown-reference`            |
| an x value named by a note, its `textAt`, a range, the emphasis, `window` or a step's `period`                                                                              | `unknown-reference`            |
| an item a step opens in a tree                                                                                                                                              | `unknown-reference`            |
| a period of names whose two ends stand the other way round in the rows                                                                                                      | `out-of-range`                 |
| a column worked out by the table (`lookup`, `rollup`, `formula`) with filled cells but none of the asked type                                                               | `bad-column-type`              |
| a column worked out from people's names: left out whole, when the chart can do without it (below)                                                                           | `column-not-readable`          |
| a column closed to this person: left out whole, when the chart can do without it (below)                                                                                    | `column-not-readable`          |
| a column readers of the published version will not get: drawn                                                                                                               | `column-not-readable`          |
| more than 50 series from a `series` column (all are drawn)                                                                                                                  | `capacity-exceeded` (`series`) |
| a card that states the last point of a series, when the last filled row of the table is left out: the value shown is an earlier one (at the column the row is left out for) | `bad-cell`                     |
| a card with too few points, no value in its column, shares that make no whole, more than its limit of rows, or more points than periods                                     | the code of each               |

A value the column could never hold (a word on a date axis) and a series that is a column on `y` belong
to the definition and stay errors. With rows given, these stay errors too, because nothing true can be
drawn: the refusals of `chartRowsFromTable` below, and a tree whose rows form a loop, have two top items, hold
an operator that cannot be read, add and multiply under one item, or are more than 60 items, and in a driver tree two items of one name.

A chart with its own rows is exactly as strict as before: every one of these is an error.

An empty table is a valid state for every form: `rows: []` gives a chart, with warnings for the names
it misses, and every computed value answers "no value".

**The chart to draw.** The loaded chart keeps every name its author wrote, so `serializeChart` loses
nothing, and a name works again as soon as its row is back. A drawing takes
`drawableChart(chart)`, which names nothing the rows do not hold. When nothing is missing it equals the
chart; an inline chart is answered as it is. Its result is for drawing only and is never saved.

| Names something missing                                          | In the chart to draw                                                                                                                                                                                                                               |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a note (its x value or its series), a range along x (either end) | left out, also from the `marks` of every step                                                                                                                                                                                                      |
| a note's `textAt` on an axis of names                            | the note stays; the drawing finds the place of its text                                                                                                                                                                                            |
| the emphasis, of the chart or of a step                          | the picks that are left; with none left `{ mode: off }`                                                                                                                                                                                            |
| `panels.baseline`, of the chart or of a step                     | no baseline                                                                                                                                                                                                                                        |
| a figure's `series`                                              | the figure is left out: another series under its place would be a wrong number                                                                                                                                                                     |
| a chart part's `series`                                          | the part is left out; when that leaves a size without a chart part, all of them stay and those draw every series                                                                                                                                   |
| a part left out, named by `sizes` or a step's `focus`            | taken out of the lists; no focus                                                                                                                                                                                                                   |
| a step's `series`                                                | the series that are left; with none left every series                                                                                                                                                                                              |
| `window`, a step's `period`                                      | on a date or number axis the end moves to the nearest value inside, so the same rows show; on an axis of names that end is open. With no value inside, no end left, or the ends the wrong way round: every value; for a step, what the chart shows |
| a step's `open`                                                  | the items that are left; with none left the tree is closed                                                                                                                                                                                         |
| the warnings of a card                                           | nothing changes: the card shows what its column holds, or no value                                                                                                                                                                                 |

**From table rows to chart rows.** `chartRowsFromTable({ chart, table, rows, people?, personOrigins?, linkedColumns?, hidden?, closedLinks?, leftOut?, leavesForReaders? })`
(`src/spec/chart-table-rows.mjs`) is pure. `chart` is a loaded definition, `table` the table's
definition, `rows` the table's rows as the rows API answers them (`{ cells }`), already filtered and
ordered by the view: the function applies no filter and does not sort. `people` (names by ID),
`linkedColumns` and `closedLinks` are the fields of the same answer; the other arguments are below. The rows API answers in pages: only the
first page has `linkedColumns`, and `people` covers the rows of its own page. A caller that reads several
pages keeps the `linkedColumns` of the first and merges `people` of all of them. It gives `{ rows, worked, diagnostics, gaps, omittedColumns, state }`; `rows`
and `worked` are `null` when a diagnostic is an error; `resolveChart` answers `{ chart, diagnostics, gaps, omittedColumns, state }`, its warnings with those of the
chart, errors first.

**Formulas first, then the rows left out.** The chart's formulas are worked out over every row handed in, and only
then is a row left out that cannot be placed. So `RUNNING`, `PREVIOUS` and a share of `ALLROWS` stay true, and the rows drawn need not
add up to them: `gaps` counts the rows that are missing in the drawing. A row that is deleted, or that the view does not keep, is
not handed in and counts nowhere. `worked` are the rows that stay with their computed cells; `loadWorkedChart(text, { rows, worked })`
loads a chart with them, and only `resolveChart` hands them in. `loadChart(text, { rows })` works the formulas out over `rows` alone, as does
any change to the rows of a loaded chart.

`state` says what became of the chart, so that a caller can word it:

| `state`  | What it means                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`  | there are rows to draw                                                                                                                                              |
| `empty`  | a chart without rows, and nothing is wrong: the table or view holds none, or `gaps` says why none of them can be placed                                             |
| `data`   | refused for what the cells hold now, for example after the last row with a usable value was deleted; the chart is not broken and comes back when the data allows it |
| `closed` | refused because this person may not see a column the chart needs                                                                                                    |
| `chart`  | the chart does not fit the table: a column or view is gone, has another type or is never answered; its author has to change it                                      |

Of several reasons the lowest in this table counts.

`gaps` lists `{ column, reason, count }`: what the chart leaves empty or out, for the page to say. It is
never silent. A row left out counts once, for the first reason that applies.

| `reason`     | What happened                                                                                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not-usable` | cells that hold something the chart cannot use; each is an empty cell in the chart, or its row is left out where a formula the chart draws reads it                                                                                 |
| `no-date`    | rows left out: a column read as `date` has no usable date there                                                                                                                                                                     |
| `no-name`    | rows left out: a tree's item or a filled map's place has no name                                                                                                                                                                    |
| `name-twice` | rows left out, plain tree only: a row above that stays has the same tree item (judged after `no-parent`)                                                                                                                            |
| `no-parent`  | rows left out: the tree item sits under one that is not there (deleted, renamed or left out), or under a cell that is not usable, and everything below it too; in a plain tree also an item under a name that two staying rows have |

`omittedColumns` lists the keys of the columns left out whole, closed or `derived` (below). Their cells are no gap, so a
place that shows no warning says from this list that the drawing is not whole. A column named only in `leavesForReaders`
is drawn and is not in it.

| Table column                                       | read as `number`       | read as `date`                                  | read as `text`                                                                                                  |
| -------------------------------------------------- | ---------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `text`                                             | refused                | `YYYY`, `YYYY-MM` or `YYYY-MM-DD`               | the text, unchanged                                                                                             |
| `number`                                           | the number             | a whole number from 1000 to 9999, as a year     | the number as JavaScript writes it: `1234.5`; a very large or very small one with an exponent (`1e+21`, `1e-7`) |
| `date`                                             | refused                | the day                                         | the day as `YYYY-MM-DD`                                                                                         |
| `check` (yes or no)                                | refused                | refused                                         | `Yes` or `No`                                                                                                   |
| `choice`                                           | refused                | refused                                         | its label                                                                                                       |
| `person`                                           | refused                | refused                                         | the person's name from `people`; never an ID                                                                    |
| `link`                                             | refused                | refused                                         | the names of the linked rows, joined with `; `                                                                  |
| `lookup` (from another table), `rollup`, `formula` | by its value: a number | by its value: a day, or text or a year as above | by its value, as the rows above; several values joined with `; `                                                |

- The chart's type decides, because a table's `date` holds only whole days: months and years are kept in
  a text column and read as `date`.
- An empty cell is `null` in a number column and empty text in a text column, and is not counted. In a column
  read as `date` it leaves the row out (`no-date`).
- A linked row is read by its `text`, the name the rows API answers (`{ id, text }`, with `deleted: true` for
  a deleted row, or `{ text }`). The stored form (`{ id, t, p }`) is never read: its name may come from a table
  this person may not open, so it is not usable.
- A column can be missing in three ways. They are never mixed, and each is handed in by itself:

  | Argument                                                              | What it means                                                                                                              | The chart                                                                                                                             |
  | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
  | `leftOut`                                                             | taken out of the rows for everyone in that publication                                                                     | refused (`column-not-readable`)                                                                                                       |
  | `leavesForReaders`                                                    | the rows still hold it, for the author; readers of the published version will not get it                                   | drawn, with one warning for each column                                                                                               |
  | `hidden`, `closedLinks` (link columns into a table that stays closed) | closed for this person. A cell that holds the mark of a hidden source (`{ error: "hidden-source" }`) closes its column too | drawn without the column, with one warning that says it is closed to this person; refused when the chart cannot do without it (below) |

  A closed column is left out whole, also where a cell looks empty or complete: the names taken from a closed table are missing
  without a mark. The mark is never drawn and never counts as a value.

- `personOrigins` says for each column what of a person's ID it can show (`src/spec/table-person-origin.mjs`). It is decided from
  the table's definitions, never from the values. A `formula`, `rollup`, `lookup` or `link` it does not name counts as `derived`: a caller that forgets
  one loses the column and never prints an ID. A column of any other type it does not name counts as `none`.
  - `none`: every value as it is, also one that looks like an ID.
  - `person`: a value that is a whole ID becomes the name in `people`. Without a name the whole cell is not usable. Any other
    text stays; nothing is looked for inside a longer text.
  - `derived`, and everything else: the whole column is left out, of whatever type, with one warning, or the chart is refused (below). In the rules below its filled cells count as not usable; they are no gap, and the column is named in `omittedColumns`.

  For a link column the same holds for the names of its linked rows. A `person` column, and a `lookup` that `linkedColumns`
  describes as `person`, never show an ID, whatever is said here.

- **A column left out whole** (closed, or `derived`) costs the chart when the picture without it would mislead: when the column
  names, groups or places marks, is one of several values the form reads together, is a value the form would show a false number for, is any value of a chart that says something worked out from its values, or is read by the formula of a computed column (directly or through other computed columns). The chart is then refused with one error for
  that column (`column-not-readable`) instead of the warning: its sentence and "Without it the chart cannot tell its marks apart.", for every other reason "Without it the
  chart would show a wrong picture." (a column that is both has the first ending).
  This needs a filled or a closed cell; a `derived` column with nothing in it, and a table without rows, only give the warning.
  In a closed column every cell counts as closed, also one that looks empty: the rows API may send no mark, and then nobody can tell.

  | The column is                                                                                                                                                                                                                                                                                                        | Without it                                                                              |
  | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
  | `encoding.x`: the categories, the item of a tree, the place of a map, where a flow or a network starts, the names of slices and steps                                                                                                                                                                                | refused                                                                                 |
  | `encoding.x` of a `histogram`, `box` or `strip`, which draw no x (a chart part with another form does)                                                                                                                                                                                                               | drawn                                                                                   |
  | `encoding.series`, in every form; also where a flow or a network ends                                                                                                                                                                                                                                                | refused                                                                                 |
  | `panels.by`, of the chart or of a step, in a form that draws panels                                                                                                                                                                                                                                                  | refused                                                                                 |
  | `tree.parent`, `tree.operator`                                                                                                                                                                                                                                                                                       | refused                                                                                 |
  | `tree.unit`                                                                                                                                                                                                                                                                                                          | refused when the first value column has a unit, which every item would take; else drawn |
  | the first two columns on `encoding.y` of a `scale`: where a segment starts and ends                                                                                                                                                                                                                                  | refused                                                                                 |
  | two or more columns on `encoding.y`, without `encoding.series`, of a `stacked-area`, `stacked-bars`, `stream` or `treemap` (one whole), a `rank-over-time` (each has its place among the others) or a `candlestick` (four prices)                                                                                    | refused                                                                                 |
  | any column on `encoding.y`, when the chart or a step says something worked out from its values (the rule below the table)                                                                                                                                                                                            | refused                                                                                 |
  | any column on `encoding.y` of a chart whose form, or the form of one of its chart parts, is not known to leave a gap, or whose `design.nulls` is `zero` ([A value that is missing](#a-value-that-is-missing))                                                                                                        | refused                                                                                 |
  | a column among the `values` of a small line (`kind: line`) in a table, also one that is not on `encoding.y`: the line writes its first and its last value                                                                                                                                                            | refused                                                                                 |
  | `encoding.y` in every other case: points of a line, cells, places of a map, tiles of key figures, items of a plain tree. A pick of the missing column is only empty. Refused when no usable value is left at all                                                                                                     | drawn (a driver tree has its own rule, below)                                           |
  | `design.colorBy` (bar, scatter), `design.groupBy` (bar, dumbbell, waterfall), `design.shapeBy` (scatter), `design.tone` and `design.stripes` (scale)                                                                                                                                                                 | refused                                                                                 |
  | `design.comparison`, `design.size`, `design.labels.points`                                                                                                                                                                                                                                                           | drawn                                                                                   |
  | `map.symbols`, the column of a target, every other column and the order of a `table` beside x and series; without its `compare` a small line only loses the grey line                                                                                                                                                | drawn                                                                                   |
  | `labels` of a card's measure                                                                                                                                                                                                                                                                                         | refused                                                                                 |
  | `series`, `records` and baselines of a card's measure                                                                                                                                                                                                                                                                | drawn                                                                                   |
  | any column read as `date`, used or not: every row would be left out                                                                                                                                                                                                                                                  | refused                                                                                 |
  | a column read by the formula of any computed column of `data`, also one the picture does not use: the data download and the reader's table write every column. The formula counts an empty cell as 0, so the margin of a row without its cost would be 100. An unused formula goes when it is removed from the chart | refused                                                                                 |
  | a column the chart does not use                                                                                                                                                                                                                                                                                      | drawn                                                                                   |

  A computed column decides before the rows that say "drawn". A drawn chart shows the column as empty.

  **Something worked out from the values** is any of these, in the chart or in one of its steps:
  - a placeholder in a shown text, a text part, the description or a panel title. Only `{series.count}`, `{reference.label}` and
    `{panel.name}` do not count: they name or count what the chart defines. `{reference.value}` counts, because the line is
    rounded to the decimals of the values. The same rounding is in the words Atlas writes itself beside a line, which do not refuse the
    chart: without the only column with decimals, "Goal 30.25" reads "Goal 30", as in a chart that never had that column. A placeholder added later counts until it is named here;
  - a key figure. One exemption: `latest`, `change`, `peak`, `total` or `low` with a `series` that is another value column, one that is
    not left out. Its number comes from that column alone. Not `gap`, which is rounded to the decimals of all values;
  - an emphasis by rule;
  - a `panels.order` other than `data`.

  The rule reads what the chart says, never its rows or the closed values. So it also refuses a chart whose sentence would have
  stayed true; without that text, figure, rule or order the chart is drawn. Cards are not judged by it.

- Not usable: a value that does not fit its table column (`{ v, bad: true }`), a linked row or a person without
  a name (one of several makes the whole cell a gap), a formula's error, text above 200 characters, and a
  cell of a worked-out column that is not of the asked type or holds several values where one is asked.
- **A cell that is not usable under a formula.** A formula counts it as 0 like an empty cell, which would draw a false number. Where a
  computed column reads it, directly or through others, drawn or not:
  - every formula of the chart reads only its own row: the row is left out and counted (`not-usable`), so the reader sees a gap. In a plain
    tree what is below it goes too (`no-parent`);
  - one of them reads other rows (`ALLROWS`, `RUNNING`, `PREVIOUS`, `FIRSTVALUE`), also of another column: without the row its other results would be
    wrong, so the chart is refused, with one error for the column (`bad-cell`): "The table column `cost` has a cell that cannot be used. Without it the
    chart would show a wrong picture.";
  - a driver tree is refused (`bad-tree`, below).

  Under no formula such a cell of a value column is a counted gap (`not-usable`) and the chart is drawn, also where a text, figure,
  rule or order compares the columns. In a chart that would show a number for it ([A value that is missing](#a-value-that-is-missing))
  the chart is refused with the same error (`bad-cell`), unless the row is left out for another reason.

  A cell that is really empty is none of this: a formula counts it as 0 and the row stays, exactly as in a chart with its own rows.

- Values alone never take the chart away, except in a driver tree (below) and for a cell that is not usable (above): when a worked-out column has such cells and none of the asked type,
  the rows are given and `diagnostics` hold one warning (`bad-column-type`). Read as `date` those rows are left out (`no-date`).
- In a tree a cell that is not usable is not an empty one: a row with such a parent is no top item. The plain tree
  (form `tree`) works nothing out and is never refused for what follows: such a value is only a gap, and such a parent leaves
  the row out (`no-parent`). When two rows that stay have one name, nobody can say which of them an item below belongs to,
  so every row under that name is left out too (`no-parent`), and the first of the two keeps the name (`name-twice`).
- In a driver tree no total leaves out, or moves, a number the rows still hold. It is refused (`bad-tree`) for:
  - two items of one name, when both stay, or when an item names them as its parent and one of them stays;
  - a row without a usable name that holds something in a value column (a number, or a cell that is not usable). A period that is a computed column
    counts through the table columns its formula uses, directly or through other computed columns;
  - an item whose name cannot be read (its cell is not usable, not empty), when an item is left out under a name no row has and holds
    something, itself or below it: the first may be its parent;
  - an item whose parent cell is not usable, or that has no usable date in a column read as `date`, when it or an item below it holds something in a value column;
  - an operator that is not usable, like one that cannot be read: taken as empty it would give a wrong number;
  - a value that is not usable of an item that has items below it, in every period: what those items make may be another
    number. A really empty value is worked out from them. An item with nothing below it only has a gap, which leaves the item
    above it empty for that period;
  - a cell that is not usable and is read by a formula of the chart, of any item that stays: the formula would count it as 0.

  Without a column left out whole (closed, or worked out from people's names) such a tree has no true total. It is refused with
  one sentence for that column (`bad-tree`) when the column has a filled or closed cell and a value uses it, directly or through
  a computed column, or when a rule above is broken without it. A column only another formula reads (a target, `design`) is refused as in any chart
  (`column-not-readable`, above).

  Any other row that holds nothing, itself or below it, is left out and counted, so an empty new row never takes the chart away.
  A row that is left out has no say in how its siblings combine, also when it held an operator.
  One exception: an item under a name no row has is left out with everything below it and counted (`no-parent`), whatever it
  holds. Deleting an item takes what is below it along; that is what deleting means, and a published chart must survive it, except
  beside an item whose name cannot be read (above).

- An item that names itself as its parent is not left out while it is the only one of its name: the tree is refused as a
  loop.
- A named problem and no chart: a column left out whole the chart cannot do without (above), a column the table does not have (`unknown-column`), a view it does
  not have (`unknown-reference`), a type the table above refuses (`bad-column-type`; for a `lookup`
  that `linkedColumns` describes, the type it names decides as a table column of that type would), a column in `leftOut`
  (`column-not-readable`), more than 5,000 rows (`capacity-exceeded`, limit `rows`).
- What is wrong with many rows is one diagnostic for each column and reason: it names the first row and counts the others ("The
  value of “Rent” and 12 more rows cannot be read …"). `tableFormOf` does the same. An answer holds 200 diagnostics at most.
- The function decides no rights. What a person may not see has to be absent from `rows`, `people` and
  `linkedColumns` before it is called, and a column with something left out is named in `hidden`, `closedLinks` or `leftOut`.

**The two forms of one chart.** A chart whose rows were moved to a table reads the same: the same
`data`, computed values, diagnostics and order of rows.

- `inlineChart(chart)` gives a loaded chart its own rows: the same chart without `rowsFrom`. A
  chart without loaded rows is an error of the caller.
- `tableFormOf(chart, { ref, view? })` gives `{ chart, table, rows, diagnostics }` for a chart with its own
  rows: the same chart reading `ref`, the definition of the table to make, and its rows as
  `{ <column key>: <value> }` in order, an empty cell left out. `table` is the plain value of a table
  source. When it cannot be done `chart`, `table` and `rows` are `null` and `diagnostics` say why.
  - Numbers become a `number` column, with the unit when it has at most 40 characters; text becomes
    `text`. Dates become `date` when every cell is a whole day a table can hold, else `text` as written.
    Computed columns stay on the chart.
  - The table takes the chart's title and column labels. Labels a table would refuse as equal (without
    regard to case) get a number (`Sales 2`), cut to stay within 200 characters; the chart keeps its
    own labels. It has one grid view, `all`; a row is called `row`. `title`, `one` and `viewName` can be
    given.
  - It cannot be done (`table-not-possible`) for a chart without a stored column, for a filled map with a row
    that names no place, for a number written `-0`, for text a database cannot store (a NUL character, half
    of a surrogate pair), and for a row above 32,768 bytes.

### Computed columns

A number column with a `formula` is worked out each time the chart is read. Its results are never
stored, so they cannot disagree with the data; everywhere else it is a number column like any
other.

```yaml
columns:
  - { key: month, type: date }
  - { key: revenue, type: number }
  - { key: cost, type: number }
  - {
      key: margin,
      type: number,
      unit: "%",
      formula: "({revenue} - {cost}) / {revenue} * 100",
    }
rows:
  - [2026-01, 120, 90]
```

A formula is written in the Atlas formula language ([formula-language.md](formula-language.md)),
the chart's place in it: a column is its key in braces (`{revenue}`; the editor shows the label,
`{Net cost}`, and stores the key), with numbers, `+ - * / ^`, `&`, comparisons, brackets and the
language's functions (`SUM`, `ROUND`, `IF`, `MIN`, …). A chart also has four functions that read the
whole column:

| Function                                          | Gives                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `ALLROWS({column})`, `ALLROWS({column}, {group})` | the column's values (of this row's group), for `SUM`, `AVERAGE`, `MAX`, … |
| `RUNNING({column})`                               | the sum up to this row                                                    |
| `PREVIOUS({column})`                              | the value one row up                                                      |
| `FIRSTVALUE({column})`                            | the first filled value                                                    |

`RUNNING`, `PREVIOUS` and `FIRSTVALUE` take a second column that groups the rows like `ALLROWS`:
`{revenue} / SUM(ALLROWS({revenue}, {month})) * 100` is the share of each month. "Up to" and "one
row up" follow the order of the rows.

- An empty cell counts as 0 in arithmetic, as in a spreadsheet. To leave the result empty, say so:
  `IF(ISBLANK({cost}), "", {revenue} - {cost})`.
- A division by 0 and a result too large for a number leave that cell empty. The editor says why in
  the cell; the chart stays valid and draws a gap. A result that is text is no result.
- A formula may use another computed column, never its own result.
- A formula that cannot be read is `bad-formula`; one that names a column the data does not have is
  `unknown-column`, and one that calculates with a text or date column `bad-column-type`.

A formula stored before the formula language (DG-559: bare keys, `total(revenue, month)`,
`running(revenue)`) still reads, and the old language itself works it out, so the chart draws
the values, empty cells and errors it drew, in the same words. The editor shows it as its
conversion (`convertChartFormula`), wrapped so an empty cell still leaves the result empty:
`IF(OR({revenue} = "", {cost} = ""), "", {revenue} - {cost})`. The wrap compares with `""` rather
than calling `ISBLANK`, so a cell that is an error yields that error before an empty cell empties
the result. Saving it, or typing an old formula into the editor, stores that form
(`storedFormulaFor`), and from then on the language works it out. New formulas are written in the
language.

Pasting or uploading new data works the column out again when the columns it uses are there.
Otherwise the column goes, and the upload's report says so.

### Formats and language

```yaml
language: de
data:
  columns:
    - { key: day, type: date, format: { style: month } }
    - {
        key: cost,
        type: number,
        unit: EUR,
        format: { style: grouped, decimals: 2 },
      }
```

| Column   | `style`   | 1234.5 or 2026-06-12 is written                                           |
| -------- | --------- | ------------------------------------------------------------------------- |
| `number` | `plain`   | `1234.5`                                                                  |
| `number` | `grouped` | `1,234.5`                                                                 |
| `number` | `short`   | `1.2K`                                                                    |
| `date`   | `day`     | `12 Jun 2026`, as much of the date as the cell holds; as without a format |
| `date`   | `month`   | `Jun 2026`                                                                |
| `date`   | `quarter` | `Q2 2026`                                                                 |
| `date`   | `year`    | `2026`                                                                    |

`style` is required. A number format takes `decimals`, a whole number from 0 to 3; without it the
data decides. A format on a text column is `bad-column-type`.

`language` is `en` (the default), `de`, `fr`, `es`, `it`, `pt` or `nl`. It sets the decimal mark,
the separator of a grouped number, the names of months and the words the chart generates (a key
figure's "Highest", "No data"). It translates nothing an author wrote, and alone it groups no
number. `short` follows the habit of the language: German writes 1234.5 out and shortens from a
million on.

- A format changes how a value is written, never the data. The reader's data table and the
  downloaded CSV hold the exact values; the table follows the language, the CSV neither. A large
  table is shown a page of rows at a time, to readers and in the editor: 50 to 500 rows, fewer the
  more columns it has. The CSV always holds every row.
- The format of the first `y` column wins over a number format or a currency in `design`, and an x
  column written by month or year over a date format there. The editor does not offer an option
  that a column decides.
- Without a format, bars and the date axis of a line chart write months and years as such (`Jan 2026`,
  `2026`), and bars write days as `5 Jan 2026`.
- Where two bars would get the same name (bars by month, written by quarter), all bars write the
  whole date.
- A number column used across is written in its format in key figures and tooltips; the axis itself
  writes the plain number.
- Pointing at a bar writes the value out in full, with the format's grouping and decimals and the
  unit, also where `short` shortens the axis. In stacked bars and the other drawings the tooltip
  follows the language only.
- Where a value is missing, the tooltip of bars, and of areas drawn as shares, says "No value" in
  the chart's language; a 0 in the data stays 0. Other drawings that the chart library makes
  itself, such as areas, streams, scatters, waterfalls and pies, may still write 0 there.
- On the date axis of drawings other than lines, `quarter` is not followed; key figures and
  tooltips write it.

Both are set in the editor's Data view: the format in a column's head, the language above the
table.

### encoding

- `x`: any column.
- `y`: one number column, or a list of number columns.
- `series`: optional text column. With it, `y` is one column and each value of the series column
  is a series. Without it, each `y` column is a series.

A series is named by its value in the series column, or by its `y` column key. `emphasis.pick`
and a note's `at.series` use that name.

Two rows with the same text in `x` are both drawn, each under that name (`Q1` of two years is two
bars, slices or points); a mark or a step that names it means the first of them. Two rows with the
same date or number share one place on the axis: give them a `series` column, or the last one is
drawn. A ranking, a heat grid and a map also have one place for a name.

### panels

`{ by?, order?, sharedScale?, columns?, baseline?, title? }`: one small chart per value of the text column
`by`. Without `by`, one per series: per value of the `series` column, or per `y` column of wide
data, titled with that column's label (`panels: {}` is enough).

- `order`: `data` (default, as in the rows), `lowest-last-first` or `highest-last-first` (by the
  last value of each panel; a panel that draws several series is ranked by their mean).
- `sharedScale`: `true` (default) gives every panel the same value axis.
- `columns`: the most panels side by side, a whole number from 1 to 6. Without it up to three; a
  narrow chart always shows fewer.
- `baseline`: a series drawn in grey behind every panel, to compare each one with it. It has no
  panel of its own. Only on panels split by series (`by` left out or naming the `series`
  column), and drawn on lines, areas and bars side by side; stacks and pies draw none. Lines
  write its name at its end in the first panel; areas and bars name it once over the panels.
- `title`: each panel's title, up to 200 characters. It may hold the
  [value placeholders](#computed-values), computed from that panel's data alone (its rows, or its
  one series, never the baseline), and `{panel.name}`, the name the panel has without a title:
  `"{panel.name}: {latest.value} ({change.text})"`. With a title the panel shows no last value of
  its own. `{panel.name}` anywhere else is `unknown-placeholder`.

Lines, areas, bars and pies split into panels; other forms draw one chart and the check
`too-many-series` names the panels setting only where it applies. Each panel keeps the colour its
series has on the whole chart. A pie panel has no value axis. A panel's title shows its last value;
for an area, bar or pie only when the x axis holds dates or numbers.

### marks

Each mark has an `id` and a `kind`.

| Kind             | Fields                                                                 | Meaning                                                                                                                                                                                                                                                                                                                             |
| ---------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reference-line` | `value`, `label?`, `shade?: off\|below\|above\|good-above\|good-below` | A target, limit or average to read against. `shade` tints the side named; default `off`. `good-above` and `good-below` fill a line chart between its line and this value: the story colour on the good side, red on the other. The fill follows a panel's one line, else its emphasised line, and is not drawn otherwise.           |
| `range`          | `from`, `to`, `axis?: x\|y`, `label?`                                  | `y`: a band of values, two numbers, `from` below `to`. `x`: a period, two values of the x column. Default axis: `y` for two numbers, otherwise `x`.                                                                                                                                                                                 |
| `note`           | `at: { x, series? }`, `text`, `textAt?: { x, y }`                      | One sentence at a point: `x` is a value of the x column, `series` one of the chart's series. `textAt` is where the middle of the text stands.                                                                                                                                                                                       |
| `target`         | `column`, `label?`                                                     | A target per row: each row's value in `column`, a number column the encoding does not draw, as a tick at its x value. Without a series column the first row of each x value counts; with one, the ticks follow the series a panel draws, else its emphasised one, and are not drawn otherwise. Dragging a tick sets its row's cell. |

What a form draws (`markKinds`, `src/spec/chart-values.mjs`):

| Drawing                      | Marks                                   |
| ---------------------------- | --------------------------------------- |
| `line`                       | reference lines, ranges, notes, targets |
| every bar and column form    | reference lines, ranges, targets        |
| every area form but `stream` | reference lines and ranges              |
| `stream`                     | ranges along x                          |
| `scale`                      | reference lines and ranges              |
| every other form             | none                                    |

A mark of another kind is valid and kept, and not drawn.

A note's text finds a free place by itself. `textAt` fixes it: `x` is a value of the x column and `y`
a number on the value axis, so the text keeps its place when the chart is drawn at another size or
with new data. It is moved as far as it must to stay on the chart. Where a chart is as narrow as a
phone and a note's text would cover a data line, the note is drawn as a number and its sentence
stands in a numbered list under the chart.

On a line chart the label of a reference line stands at the right end of the line. Where a data line
runs through it, it moves to the other side or along the line to a free place; without one it stays
at the end.

### emphasis

`{ mode, rule?, pick?, picks? }`.

- `mode: off`: every series is drawn alike.
- `mode: pick` with `pick: <series>`: that series stays in colour, whatever the data says.
- `mode: pick` with `picks` instead (DG-563): a list of up to 20 things set apart, each
  `{ series }` (a whole series), `{ x }` (every value at that x value: a month, a category) or
  `{ series, x }` (one value). `pick` and `picks` together are refused (`unknown-prop`), and so is
  a series or x value the data does not have. A list of one whole series is written as `pick`.
- `mode: rule` with `rule`:
  - `furthest-below-reference`: the series whose last value is lowest among those under the
    first reference line shown. No series under the line: none is emphasised. The chart must
    have a reference line.
  - `highest-last`: the series with the highest last value.
  - `largest-change`: the series whose last value differs most from its first, up or down.
  - `largest`, `smallest` (DG-563): the one largest or smallest value drawn (the first of equal
    ones); none when the value columns have different units.
  - `latest`: the last x value of the data: every value there, or with one series its last value.
  - `largest-driver` (DG-565): the largest driver of a driver tree (see [tree](#tree)). Only a
    chart of form `driver-tree` takes it (`rule-needs-tree`), and it is the one rule a driver
    tree offers in the editor; the other rules are not offered there.

The emphasised series keeps its colour and the others are grey, in line, area, bar and scatter
drawings. A table (DG-564) sets apart a row (`{ x }`), every column that shows a `y` column (`{ series }`)
or those cells of one row (`{ series, x }`) with a tint. A column of the table whose data column
is not a `y` column cannot be picked.

A single value (`{ series, x }`, or `{ x }` across series) is set apart, and every other value
drawn grey, in lines, every bar form, pie and donut, treemap, unit chart, table, filled map, heat grid
(a cell) and waterfall (a step) (DG-563), and the driver tree (an item's card, DG-565). Other drawings colour whole series only, and the check
`emphasis-whole-series` says so (`docs/chart-checks.md`). On the chart, a second click selects the
value under the pointer and "Make this the story" sets it apart; while a walkthrough step is shown,
the same click sets that step's own emphasis and the chart's stays as it was.

Where the subheader names a series that has a colour of its own on the chart, the name is written in
that colour, so a chart with a few series often needs no key. The name must stand there as a whole
word, written as the series is; names of one character are left alone, and so is every name when
fewer than two series are told apart by colour.

### window

`{ from?, to? }`, values of the x column, both included; at least one of them. An absent end is
open. The chart shows this part of its data: everything the chart computes (key figures,
placeholders, the emphasis rule, the checks) reads the rows in the window, and the value axis fits
them and what the steps show. The data keeps every row, and the download holds all of it. Line, area,
bar and scatter drawings take a window; other forms draw all of the data, and a card chart does not
take one (`unknown-prop`).

```yaml
window: { from: 2026-03 }
```

### table

`{ columns?, sort?, narrow? }` (DG-564): how a table shows the rows. The form
`table-with-small-charts` draws the table as the whole chart; any other drawn form shows it in a
chart part with `form: table-with-small-charts`. The row name, the `x` column, always stands
first and is not listed.

- `columns`: in reading order, 1 to 12 (limit `tableColumns`). Without it the table has one
  number column per `y` column. Each column has a `kind`:

  | Kind     | Fields                                                       | Draws                                                                                                   |
  | -------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
  | `text`   | `key`                                                        | the cell as written                                                                                     |
  | `number` | `key`                                                        | the number in its column's format and unit                                                              |
  | `change` | `key`, `good?: up\|down`                                     | the number with an arrow; `good` says which way is good and tones it                                    |
  | `bar`    | `key`                                                        | a bar from zero, on one scale for every row                                                             |
  | `line`   | `values: [<key>, …]`, `compare?: [<key>, …]`                 | a small line through 2 to 24 number columns in order (limit `lineValues`); `compare` a grey line behind |
  | `target` | `key`, `target: <key>\|<number>`                             | a bar with a tick at its target                                                                         |
  | `status` | `key`, `target: <key>\|<number>`, `good?`, `near?: <number>` | met, near (missed by at most `near`) or missed, in words and a tone                                     |

  Every kind also takes `label?`, `width?: narrow|medium|wide`, `phone?: show|hide` and
  `column?: show|hide`. A kind outside the list is `unknown-column-kind`; a key the data does not
  have is `unknown-column`, and a text column where a number is needed `bad-column-type`.
  `compare` runs through as many columns as `values`.

- `sort`: `{ key, order?: highest-first|lowest-first }`, a number column, highest first unless
  `order` says otherwise. Without it the rows keep the order of the data.
- `narrow`: what a phone draws: `drop` (the default) leaves out the columns with `phone: hide`,
  `cards` draws each row as a card.

With a `series` column a table has one column per series and takes `narrow` only (`columns` or
`sort` is `bad-encoding`), on the table form as in a chart part: a chart switched to the table form
keeps its data and its encoding. `serializeChart` writes `table` only when the source has one, with `columns` in
flow style.

```yaml
table:
  columns:
    - { kind: line, values: [jan, feb, mar, apr, may, jun], phone: hide }
    - { kind: number, key: jun }
    - { kind: change, key: change, good: up }
    - { kind: status, key: jun, target: target, near: 1 }
  sort: { key: jun }
```

The check `table-too-wide` (see [Checks](#checks)) warns when the columns a phone shows are
wider than a phone.

### map

`{ layer?, edition?, scale?, steps?, breaks?, symbols?, labels?, inset?, fit? }` (DG-566), on a
chart of form `filled-map` only (elsewhere `bad-encoding`): regions coloured by a value. The `x`
column names the regions, by code or by name as the layer knows them; the first `y` column is the
value that colours each region. Every key is optional.

| Key       | Values                                                         | Default                                                 |
| --------- | -------------------------------------------------------------- | ------------------------------------------------------- |
| `layer`   | `world`, or a country's ISO 3166-1 alpha-3 code                | `world`: the countries; a code: its first-level regions |
| `edition` | the border edition the map is drawn on                         | the newest (1); always written back                     |
| `scale`   | `steps` or `continuous`                                        | `steps`                                                 |
| `steps`   | 2 to 7 colours of a stepped scale                              | 5                                                       |
| `breaks`  | a stepped scale's own bounds, ascending, 1 to 6                | even steps; with `breaks`, `steps` is left out          |
| `symbols` | a number column: a circle on each region, sized by it          | none                                                    |
| `labels`  | `auto` (names of regions with data, where they fit) or `off`   | `auto`                                                  |
| `inset`   | `off` or `locator` (a small map of where the layer lies)       | `off`                                                   |
| `fit`     | `data` (frame the main body of each region with data) or `all` | `data`                                                  |

A note stands at a region with `at: { x: <region> }`; it is the only mark a map takes. An
emphasis pick of `x` values, or a rule, sets regions apart with stripes, and a walkthrough step
that sets regions apart zooms to them. On a phone the key sits under the map and the notes become
a numbered key; regions without data are a flat grey. With `fit: data` a region's far parts (French
Guiana for France, the Caribbean islands for the Netherlands) do not widen the frame; they are
still drawn, cropped by the edge. A published page carries the one border layer
its map draws, so it asks no server.

**Borders.** Atlas serves one border layer for the world (its countries and the disputed areas
Natural Earth keeps apart, such as Kosovo, Northern Cyprus, Somaliland and Kashmir, each a region
of its own) and one for each of 125 countries (its first-level regions), all from Natural Earth
5.1.2 and drawn on its de facto lines; no other viewpoint is offered. Every map says so in a line
under it, "Borders: Natural Earth (de facto lines)", which the author cannot remove. A layer that
Atlas does not serve shows "The borders for this map are not available yet." in place of the map.

```yaml
form: filled-map
map: { layer: DEU, edition: 1, breaks: [10, 20, 50], labels: off }
```

The check `map-rows-unmatched` (see [Checks](#checks)) names the rows whose place names no region
of the layer.

### tree

`{ parent, operator?, unit?, direction? }` (DG-565), required on a chart of form `driver-tree` or
`tree` and refused on any other (`unknown-prop`): one number broken down into the numbers that
make it, or (form `tree`) items under the items they belong to. The
data holds the tree one row per item. The `x` column names the items (a text column, every name
once); the `y` columns are the periods, first to latest. A driver tree has no `series`
(`bad-encoding`).

| Key         | Values                                                             | Default |
| ----------- | ------------------------------------------------------------------ | ------- |
| `parent`    | a text column: the item each row adds to, empty on the top item    |         |
| `operator`  | a text column: how each item adds to its parent, `+` `−` `×` `÷`   | none    |
| `unit`      | a text column: each item's own unit, such as `€` or `%`            | none    |
| `direction` | `down` (the top item on top) or `right` (the top item on the left) | `down`  |

The operator column also takes the typed `-`, `*`, `x` and `/`, kept as typed. One parent's items
either all add (`+`, `−`) or all multiply (`×`, `÷`); an empty operator takes its siblings' kind,
so the first item of a sum or a product needs none, and `÷` on the second of two items reads first
÷ second. Without an operator column every item adds.

A parent whose cell is empty in a period is worked out from its items; one with its own value keeps
it, and the blocking check `tree-adds-up` (see [Checks](#checks)) says when its items make another
number (more than 0.5 % of the larger apart). An empty value of an item leaves the parent it makes
empty for that period: a gap is never read as zero, and a division by zero leaves the parent empty.

The source is refused with `bad-tree`, naming the row, when a parent names no item, the items run
in a loop, there is no top item or more than one, an item's name is empty or used twice, an
operator is unknown, one parent's items mix adding and multiplying, or the tree holds more than 60
items.

```yaml
form: driver-tree
encoding: { x: item, y: [y2024, y2025] }
tree: { parent: parent, operator: op, unit: unit }
```

Each item is drawn as a card: its name, its latest value (in italics when worked out), a small
line over the periods and the change since the first period. The operator stands on the
connector to its parent. The chart's description, and each card's name for a screen reader,
say the item, how its parent is made and its latest value.

The largest driver (DG-565) is the item without items of its own whose change from the first
period to the latest, with every other such item held at its first value, moves the top item
most. It is worked out one item at a time from those items alone, so a parent's own value plays
no part; the first of equal ones wins. There is none with one period, with an empty first value
the top item needs, or when no item moves it. `emphasis: { mode: rule, rule: largest-driver }` sets
its card apart, and a pick `{ x: <item> }` any card: the border and the value of a card set apart
take the emphasis colour, and the other cards' small lines turn grey. The chart's description
names the largest driver after the number of items, with how far it moved the top item since the
first period. `{driver.name}`, `{driver.effect}` and `{driver.top}` name it in a text (see
[Computed values](#computed-values)).

Every branch of the tree is open as authored. A reader opens and closes any item with children
with the button the drawing puts on it; closing an item forgets what was open below it. A
walkthrough step opens what its `state.open` names (see [steps](#steps)), and the reader goes on
from there until the step changes. The cards keep one width as branches open and close: the width
at which the whole tree fits, so nothing moves sideways.

On a phone the tree is an indented list, one row per item in sight, each further in by its depth:
a bare disclosure button on each item with children, the operator, the name, the value (in the
emphasis colour when set apart, in italics when worked out) and the change since the first
period. The rows open and close like the cards, and each row's name for a screen reader is the
same line the card has.

The plain tree (form `tree`, DG-565 part D) reads the same rows and draws the same cards, list
and open branches, without arithmetic: every item shows its own values, nothing is worked out and
nothing has to add up, so `tree-adds-up` does not apply. It takes `parent`, `unit` and
`direction`; an `operator` is refused (`unknown-prop` at `tree.operator`), and the rule
`largest-driver` belongs to the driver tree. Its description starts "Tree of N items". Changing
a driver tree to a plain tree lets the operator go (the column stays in the data); changing back
finds it again.

### Flow and network

A `flow` (sankey) and a `network` (DG-565 part D) read one row per link: `encoding.x` is the text
column of where the link starts, `encoding.series` the text column of where it goes, and the first
`y` column its amount (a flow) or weight (a network). Without `series` the source is refused
(`missing-prop` at `encoding.series`); an `x` that is not a text column is `bad-column-type`.

```yaml
form: flow
encoding: { x: from, y: [visits], series: to }
```

The rows of one pair add up into one link. A name is drawn once, in the order it first appears;
60 names at most. A row is left out of the drawing, and the warning `links-drawn` names it, when a
name is empty, it links a name to itself, the chart holds 60 names already, or (in a flow) its
amount is empty, zero or negative or it would close a loop. A network keeps a link without a
weight and one of weight 0; a negative weight is left out.

A flow draws each name as a bar as tall as what flows through it (the larger of what comes in and
what goes out) and each link as a band as wide as its amount. A network draws names as circles
joined by lines, laid out by force from a fixed seed so the same data draws the same picture;
a name's size is the sum of its links' weights. The description counts the names and links and
reads every link (`Home → Search: 50` in a flow, `Sales – Product: 6` in a network). On a phone
both are a list of their links. Emphasis and steps' `series` and `period` are not drawn on either.

### text

The frame around the parts. Five are written, each `{ text?, show? }` with `show` defaulting to
`true`: `headline`, `subheader`, `note` (under the parts), `source` and `byline` (after the
source line). Two have nothing to write, each `{ show? }` with `show` defaulting to `false`:
`download` (a link that downloads the chart's data as CSV, left out on paper) and `logo` (the
organization's logo in the footer). A headline, a subheader, a note and the description may hold
[value placeholders](#computed-values); a source line and a byline are written as they read. A
`text` on `download` or `logo` is `unknown-prop`.

`description`, `{ text? }`, is written for screen readers: what the chart shows and means, in one
or two sentences. It is never drawn, so it has no `show` (`unknown-prop`). A screen reader meets it
once, after the headline and the subheader and before the parts. It adds to the text alternatives
the sheet generates from the data and replaces none of them, and the headline (or the title) stays
the chart's name. Every form takes it, key-figure cards included. The settings list edits it under
Screen readers.

The chart's own page switches each of the seven on and off in one settings list. While the chart
is edited, selecting a text on the chart opens its settings entry with its switch, and a
"Hidden:" line under the chart names the texts that are off; selecting a name there opens that
entry too. `serializeChart` always writes the headline, subheader and source; it writes the note and
the byline only when they hold a text or are switched off, the two switches only when on, and the
description only when it holds a text, so
a chart written before these existed is written back unchanged.

### parts

An ordered list of at most six parts, in at most three rows, with at least one `chart` part. Each
part has an `id`. Parts fill a row of twelve columns in reading order (a quarter is 3, a third 4,
a half 6, two thirds 8, three quarters 9, full 12); a part that does not fit what is left of the row starts the
next one (`partRows` in `src/spec/chart-schema.mjs`). The quarter width makes four parts the most
one row holds. A seventh part or a fourth row is `capacity-exceeded` (limits `parts` and
`partRows`), with a message that says the work is then a document. A chart stored before the
rows limit with more than three rows is still drawn for readers (`readChart`); its editor shows
the problem and a save refuses the chart until it is fixed.

| Kind     | Fields                                                                                                                                                                                                                         | Defaults          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| `figure` | `value`, `series?: <series name>`, `width?: quarter\|third\|half`, `phone?: show\|hide`, `column?: show\|hide`                                                                                                                 | `quarter`, `show` |
| `chart`  | `width?: quarter\|third\|half\|two-thirds\|three-quarters\|full`, `height?: short\|medium\|tall`, `form?: line\|columns\|bars\|table-with-small-charts`, `series?: <series name>`, `phone?: show\|hide`, `column?: show\|hide` | `full`            |
| `text`   | `text`, `width?: third\|half\|full`, `phone?: show\|hide`, `column?: show\|hide`                                                                                                                                               | `full`, `show`    |

A `chart` part a quarter or a third wide is a small chart: one chart without panels, drawn low.
Beside a large chart in the same row it is as tall as that chart. A chart part's `form` draws it as a line, standing bars (`columns`), lying bars
(`bars`) or a [table](#table) (`table-with-small-charts`) instead of the chart's own form, and its `series` draws that one series only (an
unknown series is `unknown-reference`). Without either, a chart part draws the whole chart.

A chart part's `height` is `short` (two thirds of the usual height), `medium` (the usual height,
the default) or `tall` (four thirds). Rows are not written, so a row has no height of its own: it
is as tall as its tallest chart part (`rowHeight`), and every chart part in it is drawn at that
height. A part without `height` is written back without it, so a chart from before the field
existed stays unchanged; setting a row to medium in the editor removes the field. A figure or a text has no `height` (`unknown-prop`).

Lying bars (`bars`) are drawn taller than that when their rows need it: every row keeps room for
its name and for a visible bar per series, up to 1200 pixels. A longer list shares that height and
leaves out the names that have no room. Standing bars and lines keep the usual height.

A figure's `value` is computed from the data, never typed. Six read the whole chart:
`below-count`, `lowest-last`, `highest-last`, `average-last`, `largest-gain` and `contributor`
(the [largest part](#computed-values) of the sum, in percent). Six are about one series, named by `series` (the first series without it; an unknown one is `unknown-reference`):

| `value`  | Shows                                                |
| -------- | ---------------------------------------------------- |
| `latest` | the last value, and when                             |
| `change` | the last value minus the first, with its sign        |
| `peak`   | the highest value, and when                          |
| `total`  | the sum of the values, for numbers that can be added |
| `low`    | the lowest value, and when                           |
| `gap`    | the last value minus the first reference line shown  |

`change`, `gap` and `largest-gain` are differences: for a column in percent they are written in percentage
points (`+7 pp`, in the chart's language).

`series` on any other value is `unknown-prop`. A text part may hold value placeholders.
`phone: hide` leaves the part out on a phone, `column: hide` in a text column ([sizes](#sizes)).

### sizes

A chart is laid out for the width of the place it stands in, not for the screen
(`src/chart/use-sheet-width.ts`): `full` from 760 pixels, `column` (a text column) from 560, and
`phone` below. A document's text column, half a slide and a phone each get the layout that can be
read there. A change of less than 24 pixels, such as a scrollbar, does not switch the layout.

At a narrow size the rows of the wide page stay together and follow fixed rules
(`src/chart/chart-sizes.mjs`):

- **column**: a row of key figures and small charts stays as it is. A large chart or a text takes
  the whole width, and the figures or small charts beside it fill a row of their own.
- **phone**: key figures that stand together sit two in a row, an odd last one takes the width.
  Everything else is stacked.

`sizes` changes that for one size. The wide page never changes with it.

```yaml
sizes:
  phone:
    order: [chart, figure-below] # the rows, top to bottom
    beside: [figure-below] # this row keeps its parts side by side
  column:
    stacked: [chart] # this row is stacked
```

Each list names parts, and a part stands for its whole row. A row `order` does not name follows
the row it follows on the wide page. A row is in `beside` or in `stacked`, never in both. A name
that is not a part is `unknown-reference`, one named twice `duplicate-id`. Leaving a part out is
written on the part (`phone: hide`, `column: hide`); a size that hides every chart part is
`bad-parts`. A chart without `sizes` is written back without it.

Key-figure card charts follow the width of their place too. They take `phone: hide` on a text and
on a card, and no `sizes` or `column`.

### Linked parts

Nothing is written for this; it follows from the parts (`src/chart/chart-linked.mjs`).

**One colour per series.** The parts share their colours when the chart has 2 to 12 series and a
reader has to find a series again in another part: at least two chart parts are coloured by series
(line, area, stream, bar, scatter and radar drawings without a Colour by column), or one is and a
figure about one series stands beside it. A series then has the theme's chart
colour of its place in the data, in every part. While one series is emphasised it has the emphasis
colour in every part instead, and the others are grey: some of the theme's chart colours are greys
themselves. Any other chart keeps the look of its form.

**One colour key.** It is a line under the subheader; when the key figures name every series,
their colour marks are the key and the line is left out. It replaces the key each part would draw,
whatever `design` says about a legend. A chart part that draws one series has that series' name
above it, with shared colours or without.

**Shared pointing.** Pointing at an x value in one chart part marks the same x value in the others,
and every key figure shows its value there, as if the data ended at that point. The part under the
pointer alone shows the tooltip. On a text column the order says nothing, so only
`latest` moves there; `contributor` never does. Limits: bars report the pointer but not the keyboard;
sorted bars follow but do not lead; bars grouped by a column, and drawings other than line, area,
stream and bar, do neither.

**Highlight.** With shared colours a reader can press a series in the key, or a figure about one,
to draw that series in the emphasis colour and the others in grey in every part; pressing again, or going to
another step, ends it. It changes no text and no number, is not stored, and is off while the chart
is edited and on paper.

### Arranging

While a chart is edited at its full width, its parts are arranged on the chart itself
(`src/chart/chart-editor-arrange.tsx`; the rules are in `src/chart/chart-arrange.mjs`). Readers,
placements, print, the narrow previews and card charts have none of these controls.

| Control             | Pointer                                                    | Keyboard                                                                             |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Plus                | adds a part at that place; its menu lists only what fits   | Enter opens the menu                                                                 |
| Handle above a part | drag: a line shows where the part lands; click: selects it | arrow keys choose a place, Enter moves it there, Escape leaves it, Delete removes it |
| Divider in a row    | drag: snaps to the widths of the format                    | Left and Right, Home and End                                                         |
| Lower edge of a row | drag: short, medium or tall                                | Up and Down, Home and End                                                            |

A drag is one undo step, and Escape ends it without a change. A place is offered only when the
part really lands there, every other part stays in its row and the chart stays within six parts
in three rows. Where nothing more fits there is no plus, and the inspector's Parts section says
why. What a landing changes besides the order:

- The part keeps its width where it fits, else it takes the nearest width that does.
- A part alone in its row makes room for the one that lands beside it.
- A large chart left alone in its row, or dropped in a row of its own, becomes full width. A
  small chart stays small.
- Where the next row would flow up into the gap, a part is widened to keep the rows apart.

A `height` belongs to its chart part and moves with it. Setting the height of a row writes it to
every chart part of the row. A comment in the source above a part moves with the part.

In a window too small for the full width the inspector offers adding, moving earlier or later and
the row height instead.

The text column and phone previews arrange that size only (`src/chart/chart-editor-sizes.tsx`). A
selected part can be shown or hidden there, its row set to Automatic, Side by side or Stacked and
moved up or down; the settings name what the automatic rule does. Nothing is added to or removed
from the chart there. The list of parts follows the order of the size and keeps the hidden parts.
An adjusted size has a dot on its preview button, and Use automatic takes every adjustment of that
size back, hidden parts included.

### On the chart

While the chart is edited, the drawing itself is edited too (`src/chart/chart-plot-overlay.tsx`,
DG-556). Selecting a series, an axis, a mark or a text opens its settings and a small toolbar beside
it. Every value a gesture sets is a value of the data, never a place in pixels.

| On the chart               | Mouse                                                                               | Keyboard                                                   |
| -------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Headline, texts            | click, then type                                                                    | Enter to type, Enter to keep, Escape to leave it           |
| Series, axis, mark         | click selects it                                                                    | Tab reaches it, Enter selects it                           |
| Empty place in the plot    | double-click adds a note; a reference line or a range where the form draws no notes | the toolbar of the chart and "Add" in the settings         |
| Note                       | drag the text; drag the end that points at the data                                 | arrow keys move the end, with Shift the text; Delete       |
| Range                      | drag an edge                                                                        | arrow keys move the end edge, with Shift the first; Delete |
| Reference line             | drag the line                                                                       | arrow keys; Delete                                         |
| Period bar under the chart | drag an end, or the piece between them                                              | arrow keys, Home and End on an end                         |

The period bar writes the chart's `window`, and while a step is shown the step's `period`. The story
button of a series writes the emphasis in the same way. What a form does not draw is not offered.

### steps

Each step is `{ id, title?, narration?, state? }`. `state` overrides, for that step only:

- `marks`: the list of mark IDs shown. Absent: all marks. `[]`: none.
- `emphasis`: an emphasis mapping as above.
- `panels`: a panels mapping as above, or `off` for one chart.
- `focus`: the ID of the one part the step is about. The sheet dims the other parts and marks this
  one as current. Nothing is dimmed when the part is hidden at the size shown or is the only one.
  An ID that is not a part is `unknown-reference` at `steps[n].state.focus`.
- `series`: the list of series shown, at least one. Absent: all series.
- `period`: `{ from?, to? }`, values of the x column, both included; at least one of them. An
  absent end is open. Dates and numbers compare by value, text by its order in the data. Absent: the
  chart's `window`. A step may show more than the window by naming its ends.
- `open` (driver tree and tree only, DG-565): the names of the items whose children the step shows. Each
  opens every item above it too, so `[Units]` opens the path down to Units. An item the step's own
  `emphasis` sets apart is brought in sight the same way; the chart's emphasis opens nothing. `[]`
  shows the top item alone. Absent: the whole tree. A name that is not an item is
  `unknown-reference` at `steps[n].state.open[i]`, and `open` on any other form is `unknown-prop`.
  In the editor, opening and closing branches on the drawing while a step is selected writes the
  step's `open`; with every branch open again it is left out.

```yaml
steps:
  - id: step-spring
    title: North and South drift apart in spring
    state: { series: [North, South], period: { from: 2026-03, to: 2026-05 } }
```

`series` and `period` narrow what line, area, bar and scatter drawings show; other forms draw all
of it, and a card chart does not take them (`unknown-prop`). A driver tree opens its branches
with `open` instead. What stays the same, so a reader can
compare the steps:

- The value axis and the colour of each series are those of the whole chart. A bar or area drawing
  keeps its axis from zero, a stacked one for the sums, unless its value scale is logarithmic or
  square root.
- The headline, the texts and the key figures keep the values of the whole chart.
- The emphasis rule reads the whole chart. When the series it finds is not shown, none is
  emphasised.

A note on a hidden series or outside the period is not drawn, and an x range is cut to the period.
A part that draws one `series` of its own keeps it and follows the period. The colour key names
only the series drawn.

A step may keep the rule `furthest-below-reference` while hiding the reference line; nothing is
emphasised in that step.

A reader plays the steps with "Walk through" under the chart (`src/chart/chart-walkthrough.tsx`):
on the chart's page and where the chart is placed in a document. Play in the editor shows the same.
The whole chart stands there before the first step and after the last; a chart without steps has no
such button. Print and slides show the whole chart and no steps.

### IDs

Marks, parts and steps share one set of IDs: a letter, then letters, digits, `_` or `-`, at most
64 characters, each used once.

### design

`design` is passed through as written; the format modules interpret some settings of it: `shares`
([Shares of 100 %](#shares-of-100-)), `diverging`
([Direction, middle line and values of bars](#direction-middle-line-and-values-of-bars)),
`axes.y.zero` ([The value axis of lines](#the-value-axis-of-lines)), `nulls` of a line ([Missing
values of lines](#missing-values-of-lines)), those of a `waterfall` ([Waterfall](#waterfall)) and those of a
[scale](#scale). It holds mappings, lists, text, finite numbers, booleans and
`null` only. It is refused when

- a text value contains markup (`<` directly followed by a letter, `/`, `!` or `?`) or script
  text (`function` at the start, `=>`, `javascript:`, `eval(`, `Function(`),
- a key is `__proto__`, `constructor` or `prototype`, or contains markup,
- it is nested more than 8 levels deep, or larger than 16,000 bytes written as JSON.

A column's `format` wins over the number, currency and date options here
([Formats and language](#formats-and-language)).

#### Shares of 100 %

`shares: true` draws `stacked-area` and `stacked-bars` as shares of 100 %
(`src/spec/chart-shares.mjs`). Other forms ignore it. In the editor it is "Shares of 100 %" among the
chart's options.

- The data keeps the amounts. Atlas works out the shares of each x value from the rows of `data`;
  when several rows hold the same date or number and series, the last one counts. Two rows of one
  name (text) are two stacks, each with a whole of its own, in the drawing and in every figure.
- Everything a reader sees is in percent: the axis from 0 to 100 %, key figures, placeholders, the
  emphasis rule and the checks. The tooltip adds the amount, `25 % (20 GWh)`. `total` stays the
  total of the amounts, because shares of different x values do not add up. The data table and the
  downloaded CSV hold the amounts.
- Marks on the value axis are written in percent: `value: 50` is the line at 50 %.
- A missing amount has no share, and the others make up the whole. An x value whose amounts are all
  missing or zero is a gap.
- A negative amount has no share of a whole. Such a chart draws its amounts, and the check
  `shares-negative` says which value is in the way.
- A step that shows some of the series keeps their shares of the whole, so the room of the others
  stays empty. A chart part with a `form` of its own draws the amounts, without the value-axis
  marks.

#### Direction, middle line and values of bars

- `orientation: horizontal` lays `grouped-bars` and `stacked-bars` down: names on the left, values
  along the bottom, and the drawing grows with the number of bars. With one series the form says the
  direction: `columns` stand and `bars` lie. The axis settings keep their meaning: `axes.y` is the
  value axis, also where it lies.
- `diverging: true` draws `stacked-bars` from a middle line, as survey answers are drawn. The first
  half of the series in `encoding.y` grows to one side and the rest to the other, the series nearest
  the middle first; with an odd number the middle one belongs to the second half. The data holds
  plain amounts and the axis writes none with a minus sign, because the side says which series it is.
  Write the series in order, from one end of the answers to the other.
- A step that shows some of the series keeps each on its side. With `shares: true` the middle line is
  ignored. One series has nothing on the other side, and a negative amount has no side: such a chart
  draws ordinary stacks, and the check `middle-negative` says which series is in the way.
- `labels: {values: {placement: all}}` writes the values, in `stacked-bars` in the middle of each
  part and only where the part has room for the number.

#### The value axis of lines

A `line` fits its value axis to the values and the marks, so that a small change can be seen.
`axes: {y: {zero: true}}` makes the axis hold 0: it starts there when every value is above 0, and
ends there when every value is below. Panels follow it on a shared scale and on scales of their own.
An axis that starts at 0 shows its grid line there, like the other grid lines.
Other forms ignore it: bars and areas have 0 on their axis already, and the drawing library chooses
the axis of the rest. In the editor it is "Start at zero" among the settings of the value axis. A chart part with a `form` of its own does
not read the chart's `design`, so a part drawn as a line inside a chart of another form fits its axis;
make the chart a `line` and give the other parts their form to have it start at 0.

#### Missing values of lines

`nulls` says what a `line` does where a value is missing (`null`); in the editor it is "Missing
values".

- `gap`, and no setting, breaks the line there. Use it when the value is not known.
- `connect` joins the points on both sides. Use it when values are measured only now and then.
- `zero` runs the line through 0 and makes the value axis hold 0. Use it only when a missing value
  really means none. Key figures, the tooltip and the table stay with the data.

#### A value that is missing

Only these forms are known to show a missing value as a gap or as nothing, in the picture and in the
box a reader gets by pointing at it: `line` (unless `nulls` is `zero`), `calendar`, `histogram`,
`box`, `strip`, `heat-grid`, `tree`, `filled-map`, `key-figure` and `table-with-small-charts` (except
its small lines). The list is `MISSING_IS_A_GAP` in `src/spec/chart-table-rows.mjs`; a form that is
not on it counts as one that shows a number, also a new one until it is judged. Cards and the driver
tree have their own rules.

| Form                                                                                                                            | What it makes of a missing value                                   |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `stacked-area`, `stream`, `radar`, `pie`, `donut`, `funnel`, `waterfall`, `unit-chart`, `candlestick`, `two-point-rows`, `flow` | 0                                                                  |
| `area`, `area-against-threshold`, `bars`, `columns`, `ranked-bars`, `grouped-bars`, `bars-against-reference`, `scatter`         | a gap in the picture, but the box at that place can say 0          |
| `stacked-bars`, `treemap`, `rank-over-time`, `scale`, `network`                                                                 | nothing at its place, but a wrong sum, share, rank or start beside |
| a small line in a table                                                                                                         | left out, but the first or last value it writes can be another one |

A chart that reads a table is refused where such a form would stand in for a value the reader may not
see or that cannot be used (see [A chart that reads a table](#a-chart-that-reads-a-table)). A cell
that is really empty is the author's own: it never refuses the chart, and these forms show it as the
table says, in a chart with its own rows and in one that reads a table alike.

With no value left at all a form would make up its scale, colours or an axis from 0 to 1. So every
form except cards and trees is refused too when its rows hold no usable value in any column of
`encoding.y` and a cell there is closed or cannot be used: `column-not-readable` for a column left
out whole, `bad-cell` for cells. If all those cells are really empty, or there are no rows, nothing
changes. A `calendar` or `filled-map` draws one value column: the first, or in a chart part with a
`series` that column, or the first for that series' rows. Each such part has its own colours, so the
rule holds for each by itself. A `calendar` with a series column draws its first series only, the
one of the first row, so only that series' rows count there.

Where a chart is drawn with gaps, the median of a `box` and the counts of a `histogram` cover only
the values that are left, and the title of a panel shows its last value that is there.

#### Waterfall

`orientation: horizontal` lays a `waterfall` down: names on the left, one row for every change.
`sort: increasesFirst` or `decreasesFirst` puts those changes first, within the changes between two
totals. `sort: data`, and no setting, keeps the order of the rows.

#### Scale

`scale` draws one bar cut into named segments: the zones of a limit, a price or a temperature.
`encoding.x` names the segments. The first column of `encoding.y` is where a segment starts and the
second where it ends; with one column a segment starts where the one before it ends. A row without
both numbers, or whose end is not higher than its start, is no segment, and the check `scale-rows`
says so. Segments that overlap are drawn over each other, in the order of their starts.

- A reference line is a marker with its value and its label over the bar. A range on `y` is a
  bracket over the stretch from one value to another; a range on `x` spans two segments by name.
- `tone: {key}` names the column that says what a segment means: `positive`, `warning`, `negative`
  or `neutral`, or the number of a chart colour from 1 to 12. Without it every segment is neutral.
- `stripes: {key}` names a column whose cell `hatch` stripes the segment.
- `limit: true` draws the reference line with the highest value as a thick bar: here it stops.
- `axes: {y: {shortenAfter: 100}}` gives what lies after that value less room, behind a drawn break.
- `axes: {y: {labels: "0; 100 = full; 500"}}` writes these values under the bar, each with its own
  words after `=`. Without it the ends of the segments are written.

No text is cut. A label that would run into another stands higher, a long one wraps, and a name
without room in its segment stands in a key under the axis, for example on a phone.

## Forms

`CHART_FORMS` lists every form with the reader's question it answers. A form is **buildable**
when it is drawn today: the chart block of a document has a chart type that draws it (the
catalogue's `draws` field names that type), or it is a key-figure card form, which the chart
sheet draws as cards (`draws: card`). A source naming a form that is not buildable is refused
(`form-not-buildable`), one naming a form outside the catalogue with `unknown-form`. Buildable
says a drawing exists for the form; it does not say this format is connected to it yet.

| Question                     | Buildable forms                                                                                  | In the catalogue, not buildable            |
| ---------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| How did it change?           | `line`, `area`, `stacked-area`, `stream`, `columns`, `rank-over-time`, `calendar`, `candlestick` | `slope`                                    |
| Which is bigger?             | `bars`, `ranked-bars`, `grouped-bars`, `stacked-bars`, `radar`                                   | `dot-plot`, `parallel-lines`               |
| How far from the goal?       | `two-point-rows`, `bars-against-reference`, `area-against-threshold`, `scale`                    | `arrow-plot`, `target-bar`, `before-after` |
| What makes up the whole?     | `stacked-bars`, `pie`, `donut`, `treemap`, `unit-chart`                                          |                                            |
| What drove the change?       | `waterfall`, `driver-tree`                                                                       | `bridge-subtotals`                         |
| How is it spread?            | `histogram`, `box`, `strip`, `scatter`                                                           | `bubble`, `density`                        |
| Where is the pattern?        | `calendar`, `heat-grid`                                                                          | `cohort-grid`                              |
| How does it flow or connect? | `funnel`, `flow`, `tree`, `network`                                                              |                                            |
| Where does it happen?        | `filled-map`                                                                                     | `symbol-map`                               |
| What is the number?          | `key-figure`, `table-with-small-charts`                                                          | `figure-with-trend`, `gauge`               |

A `donut` is a `pie` with the sum of its values in the middle; drawn lower than 240 pixels (a small
or short chart) it has no hole and no sum. A `key-figure` chart draws one tile
per row (DG-557): the name from `encoding.x`, the first `encoding.y` column in large type and, when
there is a second one, how far the first is from it (`+12.2 % vs Last year`; the difference itself
when the second value is zero). Twelve tiles are drawn at most; a line under them says how many more
rows the data holds.

The twelve key-figure card forms are in the catalogue as well, with `card: true`,
`valid: true`, `buildable: true` and `draws: card`: a source naming one is accepted, and the
chart sheet draws it as cards. `valid` says a source naming the form is accepted (it is drawn, or it
is a card form); `CHART_CARD_FORMS` lists the card forms. They are not in the table above; see
[Key-figure card forms](#key-figure-card-forms).

The fields above (`encoding`, panels, marks, emphasis, computed values) describe charts with an
x column, value columns and series. A `filled-map` reads its regions from the x column and has
[`map`](#map) of its own; it is in the table above but draws no regions until Atlas serves border
layers. A `driver-tree` and a `tree` read their items from the x column and their periods from
the y columns, and have [`tree`](#tree) of their own; a `flow` and a `network` read one row per
link (see [Flow and network](#flow-and-network)).

## Computed values

`computeChartValues(chart, { step? })` reads the data and the marks shown and returns, by rule
and without any model: the number of series, the first reference line shown, the series whose
last value is under that line, the series with the lowest and the highest last value, the mean of
the last values, the series with the largest gain (last minus first), the emphasised series, and the values the two
last tables below name.
A series' last value is its last point in row order that is not a gap.

A headline, a subheader, a note, the description, a text part and a
[panel title](#panels) may hold placeholders, written in braces. Only a dotted lower-case name in braces is a placeholder; any other brace is plain text.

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
| `{emphasis.value}`, `{emphasis.at}` | the one value set apart, and its x value                 |

Single values, and what adds most to the sum:

| Placeholder                                                        | Replaced by                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `{largest.name}`, `{largest.value}`, `{largest.at}`                | the largest value drawn: its series, the value, its x value              |
| `{smallest.name}`, `{smallest.value}`, `{smallest.at}`             | the smallest value drawn                                                 |
| `{contributor.name}`, `{contributor.value}`, `{contributor.share}` | what adds most to the sum, its amount, and its share in percent          |
| `{values.count}`, `{values.below}`                                 | in a chart with one series: how many values, how many below the line     |
| `{driver.name}`, `{driver.effect}`, `{driver.top}`                 | a driver tree's largest driver, how far it moved the top item, that item |

With one series, `name` is the x value (a bar, a slice, a waterfall step) instead of the series.
The largest contributor is the series with the largest total or, with one series, the x value with
the largest amount in either direction. It has no share when an amount is negative. Percents have
no contributor unless the form shows a whole, and value columns with different units have neither a
contributor nor a largest or smallest value.

The last value of one series, the emphasised one or else the first:

| Placeholder                                      | Replaced by                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------- |
| `{latest.name}`, `{latest.value}`, `{latest.at}` | the series, its last value, and when                                             |
| `{change.text}`                                  | the change since the first value as a phrase: `rose by 7 pp`, `did not change`   |
| `{change.value}`, `{change.percent}`             | the change with its sign; its size in percent of the first value, without a sign |
| `{change.from}`                                  | the x value of the first value                                                   |
| `{gap.text}`                                     | the distance to the reference line as a phrase: `6 pp below Target`, `on Target` |
| `{gap.value}`                                    | that distance with its sign                                                      |

The two phrases are in the chart's language and hold the unit, so a sentence built on them stays
true when the data turns. Prefer them to a typed "rose" or "below". A percent has no
`{change.percent}`: its change is counted in percentage points.

Numbers are written with as many decimals as the most precise drawn value has, at most three,
unless the column's [format](#formats-and-language) says otherwise, and without a unit. A value exactly on the reference line is not under it.

A placeholder with an unknown name is refused when the source is validated
(`unknown-placeholder`). A known placeholder can still have no value in a given state (no
reference line shown, no series emphasised, no data): `fillChartText(text, values)` then leaves it
as written and lists it in `unresolved`, so the caller can warn instead of showing a wrong
number.

`chartFigure(chart, name, { step? })` returns the `{ value, label }` of a figure part, the value
with the unit of the series it is about (a mean: the unit all `y` columns share); `value` is `null` when it cannot be computed.
`chartPanels` returns the panel names in drawing order, `resolveChartState` the marks, emphasis,
panels and focus of one step.

`headlineSuggestions(chart)` (DG-563) offers at most `SUGGESTIONS_MAX` (4) headlines that fit the
data now, each `{ text, reads }`: `text` with placeholders, so a chosen headline stays true when the
data changes, and `reads` as it shows. They are written by rule, in the chart's language, in this
order: what the emphasis sets apart, the change since the first value, the gap to the reference
line at the end, how many end below it, the highest value, and the share of the largest part. The
change and the gap need x values in order (dates or numbers); a share needs a form that shows a
whole. A suggestion with a placeholder that has no value is left out. Only forms whose values are
amounts of series get them (lines, areas, bars, columns, pies, donuts, treemaps and unit charts);
a driver tree gets one, naming its largest driver ("Orders moved Profit most, by +520", DG-565);
a card chart and every other form get none. The editor lists them at the top of a headline's value
menu, and MCP `chart` verb `read` answers them as `headlineSuggestions`.

## Limits

| Limit (`CHART_LIMITS`) | Value     | Counts                                                   |
| ---------------------- | --------- | -------------------------------------------------------- |
| `bytes`                | 1,000,000 | UTF-8 bytes of the source; over it nothing is parsed     |
| `rows`                 | 5,000     | rows                                                     |
| `columns`              | 50        | columns                                                  |
| `computed`             | 10        | columns with a `formula`                                 |
| `formula`              | 1000      | characters of one `formula`                              |
| `cell`                 | 200       | characters of one text or date cell                      |
| `series`               | 50        | series drawn                                             |
| `marks`                | 30        | marks                                                    |
| `picks`                | 20        | things an emphasis sets apart in `picks`                 |
| `parts`                | 6         | parts                                                    |
| `partRows`             | 3         | rows the parts fill (`partRows`)                         |
| `steps`                | 30        | steps                                                    |
| `tableColumns`         | 12        | columns of a table besides the row name                  |
| `lineValues`           | 24        | number columns one small line of a table runs through    |
| `label`                | 200       | characters of a title, label, unit or picked series name |
| `text`                 | 600       | characters of a frame text, description, note or text    |
| `narration`            | 2,000     | characters of a step's narration                         |
| `design`               | 16,000    | bytes of `design` as JSON                                |
| `designDepth`          | 8         | levels of nesting in `design`                            |

One over a limit gives `capacity-exceeded` with `limit` naming the row of this table.

## Errors

`loadChart(text)` returns `{ chart, diagnostics }`. `chart` is `null` when any error is reported; a
valid chart has none. A diagnostic is
`{ code, severity, path, message, limit?, line? }`: `severity` is `error`, or `warning` for a chart that
reads a table and names what its rows do not hold ([When the rows change](#a-chart-that-reads-a-table));
errors come first. `path` is the place in the source
(`marks[2].value`, `""` for the whole source), `message` one plain sentence, `line` the 1-based
line when it can be found. At most 200 are reported. The functions never throw on user input.

| Code                   | Reported when                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `yaml-syntax`          | the text is not readable YAML                                                                                        |
| `yaml-duplicate-key`   | a key appears twice in one mapping                                                                                   |
| `yaml-unsupported`     | the source uses an anchor, an alias, an explicit tag or several documents                                            |
| `not-a-chart`          | the source is not text, not a mapping, or has no `chart` key                                                         |
| `unsupported-version`  | `chart` is not `1`                                                                                                   |
| `unknown-prop`         | a key is not part of the format at that place                                                                        |
| `missing-prop`         | a required key is absent                                                                                             |
| `wrong-type`           | a value has the wrong kind (text where a mapping is expected, and so on)                                             |
| `not-in-enum`          | a word is not one of the allowed ones                                                                                |
| `out-of-range`         | an empty required text, a number that is not finite, a band with `to` not above                                      |
| `bad-id`               | an ID or a column key has the wrong shape                                                                            |
| `duplicate-id`         | an ID is used twice among marks, parts and steps                                                                     |
| `unknown-form`         | `form` is not in the catalogue                                                                                       |
| `form-not-buildable`   | `form` is in the catalogue and cannot be drawn yet                                                                   |
| `duplicate-column`     | a column key is used twice                                                                                           |
| `bad-row`              | a row is not a list with one cell per column without a `formula`                                                     |
| `bad-cell`             | a cell does not fit its column's type; for a chart that reads a table, a cell that is not usable under a formula     |
| `bad-formula`          | a `formula` cannot be read, or uses its own result                                                                   |
| `unknown-column`       | `encoding`, `panels.by` or a table column names a column the data does not have                                      |
| `unknown-column-kind`  | a table column's `kind` is not one of the kinds of table column                                                      |
| `bad-column-type`      | a column has the wrong type for its role; a unit on a column that is no number; a format on a text column            |
| `bad-encoding`         | a column used twice, several `y` columns together with a `series` column, a `baseline` on panels not split by series |
| `bad-tree`             | a driver tree's rows do not make one tree (see [tree](#tree))                                                        |
| `bad-parts`            | no `chart` part                                                                                                      |
| `unknown-reference`    | a series, an x value, a mark ID or a part ID that the chart does not have                                            |
| `rule-needs-reference` | the rule `furthest-below-reference` on a chart with no reference line                                                |
| `rule-needs-tree`      | the rule `largest-driver` on a chart whose form is not `driver-tree`                                                 |
| `unknown-placeholder`  | a placeholder name the chart cannot fill                                                                             |
| `unsafe-design`        | markup, script text or a prototype key in `design`                                                                   |
| `capacity-exceeded`    | one over a limit                                                                                                     |
| `rows-not-loaded`      | the chart reads its rows from a table and they were not given                                                        |
| `column-not-readable`  | a table column's cells come from a table this person may not open; only from `chartRowsFromTable`                    |
| `table-not-possible`   | why a chart's rows cannot be moved to a table; only from `tableFormOf`                                               |

## Reading and writing

- `parseChart(text, { maxBytes? })` reads the YAML only.
- `validateChart(value, { rows? })` checks a plain value and returns the diagnostics.
- `normalizeChart(value)` fills every default of a valid value.
- `loadChart(text)` does all three. `loadChartDefinition(text)` does the same for a chart that reads a
  table without needing its rows, and `loadChart(text, { rows })` takes them
  ([A chart that reads a table](#a-chart-that-reads-a-table)). `drawableChart(chart)` gives what a
  drawing takes.
- `serializeChart(chart)` writes a normalized chart as YAML. Loading the result gives the same
  chart. It writes canonical text: comments and the author's layout of the original source are
  not kept.

## Checks

A valid chart can still mislead or lose a reader: a pie with a negative slice, a waterfall whose
axis no longer starts at zero, no source line, colours a colour-blind reader cannot tell apart.
The chart checks (`src/chart/chart-checks.mjs`, DG-561) read a normalized chart and list what to
fix, each with a severity and a route to the place where it is fixed. The chart editor runs them
as the chart is edited and lists what they find. A check never refuses a chart. Every check, its
threshold and its route: [Chart checks](chart-checks.md).

## Starters

`CHART_STARTERS` holds five valid sources for the form `line` on one sample (on-time delivery
by region, monthly, one year): `chart-only`, `figures-above` (four key figures above the chart),
`figures-and-note` (four key figures, the chart at two thirds, a short text beside it),
`two-charts` (four key figures above two half-width charts, the second drawn as columns for one
region) and `small-charts` (the chart above three small charts, one region each). The Create
dialog offers them as illustrated arrangements, next to the single key-figure cards below.

`CHART_FORM_STARTERS` holds `scale`, a form the time series of that sample says nothing in: it starts
from a sample of its own, the storage use of a plan. `driver-tree` starts from profit broken down
into revenue (orders × average order) less three costs over three years.

## Key-figure card forms

A key-figure card states one measure: its value, what it is compared with, and one sentence
that says what that means. Twelve forms describe such cards, each answering one question of the
reader.

**Status: valid sources, drawn on the chart sheet.** `loadChart` accepts these forms,
`serializeChart` writes them back, and `computeCardValues` computes everything a card states,
including its sentence and a one-sentence text alternative. The chart sheet draws all twelve
as cards inside its usual frame (the parts inside the [frame texts](#text) of every chart):
`src/chart/chart-card-model.mjs` turns the computed values into what each card shows (every
number and word of it), and `src/chart/chart-card-sheet.tsx` draws that. A card narrower than
304 px takes a compact arrangement, whatever the width of the page. In the catalogue the forms
are `valid: true`, `buildable: true` and `draws: card`.

**Editing.** The chart editor's side panel edits a card chart through
`src/chart/chart-card-edit.mjs` (pure edits, each checked by the validator and refused whole
when the result would be invalid): the headline, subheader and source line, the period, the
options of the form that are one value, the form itself among the card forms (refused with the
format's diagnostic when the measures do not give what the new form needs), the cards (add,
remove, reorder, measure, `title`, `sentence`, `width`, `phone`), and of a measure its
`label`, `unit`, `currency`, `duration`, `decimals`, `direction`, `value`, `noun`, its
baselines that are one value, its `thresholds` and its `limit`. The panel shows of these only
what the chart's form reads. Edited as text, in the Data tab or the source: the columns a
measure reads (`series`, `labels`, `records`, the `series` of a baseline), `accumulates`,
`bands`, `normal`, the options that name a baseline or measures (`target`, `compare`,
`reference`, `satellites`), `statusLabels`, and adding or removing a measure. A step of a card
chart is its title, its narration and the card or text in focus.

The modules are `src/spec/chart-card-schema.mjs` (constants, options and values of each form,
the default sentences), `src/spec/chart-card-source.mjs` (validate, normalize, write; reached
through `loadChart` and `serializeChart`), `src/spec/chart-card-values.mjs` (the computed
values) and `src/spec/chart-card-starters.mjs`. Their tests are
`scripts/tests/chart-card-source.test.mjs` and `scripts/tests/chart-card-values.test.mjs`.

| Question the catalogue files it under | Form               | The card answers              |
| ------------------------------------- | ------------------ | ----------------------------- |
| How far from the goal?                | `target-bullet`    | Am I on target?               |
| How far from the goal?                | `multi-baseline`   | Compared to what?             |
| How far from the goal?                | `pace`             | Will I make it by period end? |
| How far from the goal?                | `status-threshold` | Should I act?                 |
| How far from the goal?                | `streak`           | How reliable is it?           |
| How did it change?                    | `forecast`         | Where will I land?            |
| How did it change?                    | `trend-reference`  | Better or worse than normal?  |
| What makes up the whole?              | `composition`      | What is it made of?           |
| What drove the change?                | `movers`           | What changed most?            |
| How is it spread?                     | `distribution`     | Is it consistent?             |
| What is the number?                   | `ratio-unit`       | How big is it in human terms? |
| What is the number?                   | `hero-satellites`  | What is the headline?         |

A card chart tells an authored story like every chart: it has no live data and no loading
state, and a narrow card is the same source at a narrow width. Nothing a card shows is assumed:
the period, the as-of date, the source, every label and every threshold is authored, and every
other text is computed from the data.

### Example

```yaml
chart: 1
title: Will we make it by the end of the quarter?
form: pace
period: { label: Q3 (Jul–Sep), asOf: 2026-08-31T09:40Z, day: 62, days: 92 }
data:
  columns:
    - { key: week, label: Week, type: text }
    - { key: orders, label: Orders shipped, type: number }
  rows:
    - [W1, 655]
    - [W2, 668]
measures:
  - id: orders
    label: Orders shipped
    unit: count
    accumulates: true
    value: 6300
    series: orders
    labels: week
    baselines:
      - { id: target, label: Quarter target, value: 9200 }
options: { atRiskDays: 5 }
text:
  source: { text: "Source: order system" }
parts:
  - { id: orders-card, kind: card, measure: orders }
```

The card states: "Orders shipped is 6,300 on day 62 of 92, 68% of Quarter target of 9,200;
6,200 was expected by now: 1 day ahead of pace."

### Fields of a card chart

`chart`, `title`, `form`, `data`, `text`, `steps` and `design` are as in every chart. A card
chart has no `encoding`, `panels`, `marks` or `emphasis` (`unknown-prop`), and the
`state` of a step takes `focus` only. It has no `language` (`unknown-prop`), and it does not read a
column's `format`: its measures say how they are written. It adds:

| Key        | Required | Meaning                                                         |
| ---------- | -------- | --------------------------------------------------------------- |
| `period`   | no       | the period the cards speak about, and the position in it        |
| `measures` | yes      | what is measured; 1 to 12                                       |
| `options`  | no       | the options of the form (listed per form below)                 |
| `parts`    | yes      | cards and texts in reading order; at least one card, 16 at most |

**`period`**: `label` ("Q3 (Jul–Sep)"), `asOf` (a day `2026-08-31`, or a day and time
`2026-08-31T09:40`, with `Z` when the time is UTC), `day` and `days` (the position in the
period: day 62 of 92). The as-of is written as it is authored, "31 Aug 2026, 09:40 UTC": the
reader's time zone and locale never change it.

**A measure**:

| Key           | Meaning                                                                                                                                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `label` | required; the ID is unique among measures                                                                                                                                                                                                            |
| `unit`        | `percent`, `percentage-points`, `currency`, `count`, `duration`, or any other text written after the number                                                                                                                                          |
| `currency`    | required with `unit: currency`: a three-letter code (`EUR`). There is no default currency                                                                                                                                                            |
| `duration`    | required with `unit: duration`: `seconds`, `minutes`, `hours` or `days`                                                                                                                                                                              |
| `decimals`    | 0 to 3; left out, the unit decides                                                                                                                                                                                                                   |
| `direction`   | `higher-better` (default) or `lower-better`                                                                                                                                                                                                          |
| `accumulates` | `true` for a total that builds up over the period (its series is summed); default `false`                                                                                                                                                            |
| `value`       | the value the card states; left out, it is read from `series` (the last point, or the sum when it accumulates) or is the median of `records`                                                                                                         |
| `series`      | a number column: one point per row                                                                                                                                                                                                                   |
| `labels`      | the column that names each row of `series` (a week, a part, a depot)                                                                                                                                                                                 |
| `records`     | a number column of single records (one delivery per row), for `distribution`                                                                                                                                                                         |
| `noun`        | what is counted, in the plural: "weeks", "depots", "deliveries"                                                                                                                                                                                      |
| `baselines`   | what the value is compared with, 6 at most: `{ id, label, value }` or `{ id, label, series }` (a number column, read row by row)                                                                                                                     |
| `thresholds`  | `{ onTrack, atRisk? }`: at `onTrack` or better the status is on track, at `atRisk` or better at risk, otherwise off track. For `lower-better`, better means lower, so `atRisk` is above `onTrack`; the other way round is refused (`bad-thresholds`) |
| `bands`       | named ranges from low to high, 6 at most: `{ label, to }`; only the last may leave out `to`                                                                                                                                                          |
| `limit`       | `{ value, label? }`: a promise or limit single records are held against                                                                                                                                                                              |
| `normal`      | `{ low, high, label? }`: the range that is normal for the measure                                                                                                                                                                                    |

Several measures can share one source. Each `card` part shows one measure, so the same card
repeats per measure; `hero-satellites` has one card (the hero) and names its satellites in
`options.satellites`.

**Parts**: `{ id, kind: card, measure, title?, sentence?, width?, phone? }` and
`{ id, kind: text, text, width?, phone? }`. `title` defaults to the measure's label, `sentence`
to the form's default sentence, `width` (`quarter`, `third`, `half`, `two-thirds`, `full`) to
`third`.

**`options.statusLabels`** rewords the three statuses in every form:
`{ on-track, at-risk, off-track }`. The defaults are "on track", "at risk", "off track".

**IDs.** `period`, `limit`, `normal`, `top`, `other`, `riser`, `faller` and `scale` name
computed values and cannot be the ID of a measure or a baseline (`bad-id`).

### Numbers as text

- A percent is `91.4%`; the difference of two percents is in percentage points, `−3.6 pp`.
- A currency is written with the sign of its code (`€8.40`, `$8.40`; `CHF 8.40` for a code with
  no sign of its own) and two decimals.
- A currency or a count of 10,000 or more is shortened to three significant digits: `€2.89M`,
  `€147K`, `12.5K`.
- A duration ends with `s`, `min`, `h` or `d`; any other unit is written after the number
  (`42 points`).
- A minus is `−`, a gain in a difference has `+`, and a value that rounds to zero has no sign.
- A count of exactly one takes the noun in the singular: "1 week", "1 day", "11 weeks"
  (`countNoun`, `singularNoun`). In a sentence, `{noun}` is written in the singular when it
  follows a literal `1` or a placeholder whose value is `1`.

### Sentences and placeholders

Every card has one sentence. Each form has a default sentence in plain English
(`CARD_SENTENCES`, one table); a card's `sentence` replaces it. A sentence names computed
values as placeholders:

- `{label}`, `{value}`, `{status}`, `{noun}` and the values of the form (listed per form
  below).
- A baseline's values by its ID, or by its role in the form (`target`, `compare`,
  `reference`): `{target.label}`, `{target.value}`, `{target.delta}` (value minus baseline),
  `{target.change}` (the same in percent of the baseline; empty for a zero baseline),
  `{target.verdict}` ("better", "worse" or "level", honouring the direction).
- `{period.label}`, `{period.as-of}`, `{period.day}`, `{period.days}`.

The chart's headline, subheader, source, description and text parts name a value of any measure as
`{<measure id>.<value>}`, for example `{orders.target.delta}`, and the period values as above.
A name the card or the chart cannot fill is refused (`unknown-card-placeholder`). When a
default sentence has several variants, the first one whose values all exist is used, so a card
without a target does not speak of one.

`computeCardValues(chart)` returns `{ form, period, cards, measures, values, text, parts }`.
A card is `{ id, measure, form, kind, title, value, valueText, status, baselines, numbers,
values, detail, sentence, unresolved, alt }`: `numbers` are the computed numbers, `values` the
same as text by placeholder name, `detail` the rows a drawing needs (points, segments, items,
steps), and `alt` the text alternative: the sentence, the period label and the as-of.

### The forms

Each form below lists what its measures must give (otherwise `missing-role`), its options with
their defaults, and the values it computes beside `label`, `value`, `status` and `noun`.

#### `target-bullet`: am I on target?

- Needs: a value and a target baseline.
- Options: `target` (the baseline's ID; default `target`).
- Computes: `gap` (distance to the target), `attainment` (value in percent of the target),
  `band` (the label of the band the value is in), the status.

```yaml
measures:
  - id: on-time
    label: On-time delivery
    unit: percent
    value: 91.4
    baselines: [{ id: target, label: Target, value: 95 }]
    thresholds: { onTrack: 95, atRisk: 90 }
    bands:
      [
        { label: Behind, to: 80.75 },
        { label: On track, to: 95 },
        { label: Ahead },
      ]
```

#### `multi-baseline`: compared to what?

- Needs: a value and at least two baselines.
- Options: `target` (default `target`; decides the status when the measure has that baseline).
- Computes: one difference per baseline (`{<baseline>.delta}` and so on), `comparisons` (all of
  them as words), `count`, `scale.low` and `scale.high` (one scale that holds the value and
  every baseline).

```yaml
measures:
  - id: revenue
    label: Revenue
    unit: currency
    currency: EUR
    value: 2885870
    baselines:
      - { id: target, label: Target, value: 3032609 }
      - { id: last-year, label: Last year, value: 2650000 }
      - { id: budget, label: Budget, value: 2965217 }
```

#### `pace`: will I make it by period end?

One form with two kinds of card, chosen by the measure and not by the author: a measure that
`accumulates` gets a **progress** card (how far along, against an even pace), any other measure
a **gauge** card (the level against its target). Both can stand in one chart.

- Needs: a value and a target baseline; for a measure that accumulates also `period.day` and
  `period.days`.
- Options: `target` (default `target`), `atRiskDays` (days behind the pace that still count as
  at risk; default 0).
- Computes: `kind` (`progress` or `gauge`), `gap`; for a progress card `share` (value in
  percent of the target), `expected` (the target times day / days), `expected-share`, `days`
  and `pace` ("3 days behind pace", "1 day ahead of pace", "exactly on pace"). The value is
  worth `value / target × days` days of an even pace; the days behind are the day minus that.
  A progress card is on track when not behind, at risk up to `atRiskDays` behind, otherwise off
  track. For a `lower-better` total (a budget being spent), ahead of the even pace is behind.

The example at the top of this section is a progress card.

#### `status-threshold`: should I act?

- Needs: a value and `thresholds`.
- Options: `target` (default `target`; optional baseline).
- Computes: the status, `threshold`, `gap` (distance to the target, or to `onTrack`), `run`
  (for how many of the latest points of `series` the status has held).

```yaml
measures:
  - id: on-time
    label: On-time delivery
    unit: percent
    series: on_time
    labels: week
    noun: weeks
    thresholds: { onTrack: 95, atRisk: 90 }
```

#### `streak`: how reliable is it?

- Needs: a `series` (one point per day or period) and `thresholds.onTrack`: a point that meets
  it is a hit.
- Options: `headline` (`ratio`, the default: hits of all; or `run`: the current run),
  `compare` (a baseline with a `series`: the window before).
- Computes: `hits`, `misses`, `count`, `ratio`, `current` (the run at the end), `longest`,
  `threshold`, `missed-on` (the labels of the missed points), and against the window before
  `prior-hits`, `prior-count`, `prior-delta`.

```yaml
measures:
  - id: on-time-days
    label: On-time days
    unit: percent
    series: on_time
    labels: day
    noun: days
    baselines: [{ id: before, label: 30 days before, series: on_time_before }]
    thresholds: { onTrack: 95 }
```

#### `forecast`: where will I land?

- Needs: `accumulates: true`, a `series` with at least as many points as the window (4), and
  `options.periods`.
- Options: `periods` (points in the whole period; required), `window` (the latest points the
  run rate is taken from; default 4), `minBand` (the smallest range in percent; default 0),
  `target` (default `target`; optional).
- Computes: `to-date`, `elapsed`, `periods`, `remaining`, `window`, `run-rate` (the average of
  the window), `landing` (to date plus the run rate for every remaining point), `low` and
  `high`, `band`, `target-share`, and `method`, the method in words. The range is the larger of
  the spread of the window (its standard deviation relative to its average) and `minBand`; it
  widens with the square root of the distance and has its full width at the end. The status is
  that of the landing.

```yaml
measures:
  - id: revenue
    label: Revenue
    unit: currency
    currency: EUR
    accumulates: true
    series: revenue
    labels: week
    noun: weeks
    baselines: [{ id: target, label: Quarter target, value: 4500000 }]
options: { periods: 13, window: 4, minBand: 8 }
```

#### `trend-reference`: better or worse than normal?

- Needs: a `series` of at least two points, and something to compare it with: a baseline with a
  `series` (last year, a target pace) or a `normal` range.
- Options: `reference` (the baseline's ID; default: the first baseline with a `series`).
- Computes: `last`, `first`, `count`, `trend` ("rising", "falling", "flat"), `normal` (the last
  point is "inside", "above" or "below" the range), `normal.low`, `normal.high`,
  `normal.label`, `inside` (how many points are inside), and the reference's values at the last
  point (`{reference.delta}`).

```yaml
measures:
  - id: orders
    label: Orders shipped per week
    unit: count
    series: orders
    labels: week
    noun: weeks
    baselines:
      [
        {
          id: last-year,
          label: the same week last year,
          series: orders_last_year,
        },
      ]
    normal: { low: 665, high: 705 }
```

#### `composition`: what is it made of?

- Needs: a `series` of parts (0 or more, adding up to more than 0; 50 rows at most) and
  `labels`.
- Options: `mergeBelow` (parts below this share in percent become one part; default 0),
  `otherLabel` (its name; default "Other"), `compare` (a baseline with a `series`: the parts
  before).
- Computes: `total`, `count`, `merged`, `top.label`, `top.value`, `top.share`, `other.share`,
  `list` (every part with its share); per part its share, its rank (ties share a rank), and
  the change of its share in percentage points. Shares are whole percents that add up to
  exactly 100, also after the merge. A single small part is not renamed; a part already named
  like the merged part joins it.

```yaml
measures:
  - id: revenue
    label: Revenue by channel
    unit: currency
    currency: EUR
    series: revenue
    labels: part
    noun: channels
options: { mergeBelow: 3 }
```

#### `movers`: what changed most?

- Needs: a `series` and `labels`, and a baseline with a `series` (then), with at least two rows
  that have both numbers (50 at most).
- Options: `compare` (default: the first baseline with a `series`), `top` (risers and fallers
  listed; default 3), `change` (`difference` or `relative`; default: `difference` for a
  percent, otherwise `relative`), `scaleStep` (rounds the shared scale up to a step).
- Computes: `count`, `scale`, `riser.label`, `riser.change`, `riser.places`, `faller.label`,
  `faller.change`, `faller.places`, `risers`, `fallers`; per item its change, its rank then and
  now (best first for the direction, ties sharing a rank) and the places it moved.

```yaml
measures:
  - id: on-time
    label: On-time delivery by depot
    unit: percent
    series: on_time
    labels: depot
    noun: depots
    baselines:
      [{ id: last-quarter, label: last quarter, series: on_time_before }]
options: { top: 3, scaleStep: 5 }
```

#### `distribution`: is it consistent?

- Needs: `records`, a number column with one record per row.
- Options: `percentile` (default 90), `compare` (optional baseline for the median).
- Computes: `count`, `min`, `q1`, `median` (also the card's value), `q3`, `max`, `percentile`
  ("P90"), `percentile-value`, and with a `limit` `over-count`, `over-share`, `limit.value`,
  `limit.label`: the records past the limit (above it for `lower-better`, below it otherwise).
  Quantiles are interpolated between neighbouring records. With `thresholds`, the status is
  that of the percentile's value.

```yaml
measures:
  - id: delivery-time
    label: Delivery time
    unit: duration
    duration: hours
    direction: lower-better
    records: delivery_hours
    noun: deliveries
    limit: { value: 48, label: the 48 h promise }
options: { percentile: 90 }
```

#### `ratio-unit`: how big is it in human terms?

Two kinds of card, again chosen by the measure: a percent `value` gets a **rate** card ("1 in
12"), a measure with `labels` and a `series` of shares a **shares** card (people out of ten).

- Needs: a `value` with `unit: percent`; or `labels` and a `series` of shares.
- Options: `outOf` (how many units the shares card counts; default 10), `compare` (optional
  baseline).
- Computes: `kind` (`rate` or `shares`); for a rate `fraction` (the nearest "1 in N", N being
  100 / rate rounded), `denominator`, `compare-fraction`; for shares `out-of`, `total`, `list`
  (whole units per share that add up to `outOf`).

```yaml
measures:
  - id: late
    label: Late deliveries
    unit: percent
    direction: lower-better
    value: 8.6
    noun: deliveries
    baselines: [{ id: last-year, label: last year, value: 6.9 }]
```

#### `hero-satellites`: what is the headline?

- Needs: exactly one card, the hero's, with a value; the satellites are other measures of the
  chart (6 at most).
- Options: `satellites` (measure IDs in order; required), `target`
  (default `target`; optional).
- Computes: the hero's status and target values, `count`, `satellites` (each satellite with its
  value, as words); per satellite its value, status and target.

```yaml
options: { satellites: [orders, on-time, score] }
parts:
  - { id: revenue-card, kind: card, measure: revenue, width: full }
```

### Limits of a card chart

`CHART_CARD_LIMITS`, beside the limits of every chart (`parts` and `series` do not apply):

| Limit        | Value | Counts                                          |
| ------------ | ----- | ----------------------------------------------- |
| `measures`   | 12    | measures                                        |
| `baselines`  | 6     | baselines of one measure                        |
| `bands`      | 6     | bands of one measure                            |
| `cards`      | 16    | parts (cards and texts)                         |
| `satellites` | 6     | satellites of a `hero-satellites` chart         |
| `segments`   | 50    | rows a composition, movers or shares card reads |

### Errors of a card chart

A card chart reports the codes of every chart (among them `unknown-column` and
`bad-column-type` for a `series` or `records` column that is missing or holds no numbers) and
these (`CHART_CARD_DIAGNOSTIC_CODES`):

| Code                       | Reported when                                                                     |
| -------------------------- | --------------------------------------------------------------------------------- |
| `unknown-measure`          | a card or a satellite names a measure the chart does not have                     |
| `missing-role`             | the form needs something a measure does not give (a target, a series, thresholds) |
| `bad-unit`                 | a currency without a code, a duration without a unit, a code on another unit      |
| `bad-thresholds`           | `atRisk` on the wrong side of `onTrack` for the measure's direction               |
| `bad-bands`                | bands not from low to high, or one open before the last                           |
| `bad-period`               | a `day` after `days`, an `asOf` that is no date                                   |
| `bad-shares`               | parts of a whole that are negative or add up to nothing                           |
| `too-few-points`           | too few numbers for a projection, a trend or a ranking                            |
| `bad-cards`                | no card; more than one card or a hero among its satellites in `hero-satellites`   |
| `unknown-card-placeholder` | a placeholder the card or the chart cannot fill                                   |

### Starters of the card forms

`CHART_CARD_STARTERS` holds two valid sources per form: `<form>` (the pattern as first met) and
`<form>-stressed` (the same pattern under stress: off target, concentrated, a tight race).
`CHART_CARD_STARTER_LABELS` names them. They are exported from `src/spec/chart-starters.mjs`
beside the three chart starters, which are unchanged.
