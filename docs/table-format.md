# Table format, version 1

A table is a list of things of one kind (orders, suppliers, open points), with the same columns
for every row. This page is the contract of the table's **definition**: its columns, views and
colour rules, written as YAML. The rows are not part of it. A workbook and a form are two more
small sources of the same family and are described at the end.

**What exists today.** The format is implemented as three modules: `src/spec/table-schema.mjs`
(constants and limits), `src/spec/table-source.mjs` (read and validate) and
`src/spec/table-json-schema.mjs` (the published JSON Schema). The JSON Schema is
`schema/table.v1.json`, built by `pnpm schema:build`; it describes the shape, and the rules that
cross keys (references between columns, formulas, a limit by count) are checked only by the
validator. Their tests are `scripts/tests/table-json-schema.test.mjs`, which holds the fixtures
of the RS-45 draft contract. The table as a hosted asset (storing, saving, the rows API) is the
work of roadmap item DG-584; formulas are served since DG-583, and links and columns worked out
from other tables (`link`, `lookup`, `rollup`) since DG-586, and workbooks and templates since
DG-587 (`src/spec/table-workbook.mjs` and `src/spec/table-templates.mjs`). Forms are checked by the
format only; nothing stores one yet (DG-590). The hosted contract is
[managed-platform-contract.md](managed-platform-contract.md).

The source is YAML. Every key not listed here is refused (`unknown-prop`), as in the
[chart format](chart-format.md). The id of a stored table is not in the source.

## Example

```yaml
table: 1
title: Orders
one: order # what one row is, singular
about: Orders to suppliers. # optional, one sentence
columns:
  - { key: no, label: Order, type: text }
  - { key: days, label: Days, type: number, unit: days, total: sum }
  - {
      key: status,
      label: Status,
      type: choice,
      options: [Open, Delivered, Paid],
    }
  - { key: owner, label: Owner, type: person }
  - { key: due, label: Due, type: date }
  - { key: notes, label: Notes, type: text, internal: true }
rows: { change: contributors, own: false }
views:
  - { id: all, name: All orders, kind: grid }
  - {
      id: open,
      name: Open,
      kind: grid,
      filters: [{ key: status, op: is, value: Open }],
      sort: { key: due },
    }
  - { id: board, name: Board, kind: board, group: status }
colours:
  - { key: due, op: before, value: today, tone: attention, scope: row }
```

## The table

| Key        | Required | Meaning                                                                                                                                                                                           |
| ---------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `table`    | yes      | The format version, `1`.                                                                                                                                                                          |
| `title`    | yes      | The table's name, 1 to 200 characters.                                                                                                                                                            |
| `one`      | yes      | What one row is, singular ("order"); words such as "Add an order" are built from it.                                                                                                              |
| `about`    | no       | One sentence, at most 600 characters.                                                                                                                                                             |
| `columns`  | yes      | 1 to 200 columns.                                                                                                                                                                                 |
| `rows`     | no       | Who may change rows: `change` is `owners`, `contributors` (the default), `readers` or `chosen`; `own: true` limits writers to their own rows; with `chosen`, `people` lists up to 200 person ids. |
| `views`    | yes      | 1 to 50 views.                                                                                                                                                                                    |
| `colours`  | no       | At most 5 colour rules.                                                                                                                                                                           |
| `examples` | no       | Up to 50 example rows. Only a template carries them; a stored table never does, and a new table starts empty.                                                                                     |

## Columns

A column has a `key`, a `label` and a `type`.

- **`key`** is a letter, then letters, digits or `_`, at most 64 characters, unique in the table.
  **A key never changes.** Formulas, views, colour rules and the stored cells all name a column
  by its key, so renaming a column changes its `label` only. Two columns may not share a label
  (compared without regard to case). A removed column's key never comes back either: the rows
  keep a removed column's cells, so a later column needs another key (the server refuses the
  save, `key-removed`); restoring an earlier revision brings the removed column back.
- **`label`** is what people see, 1 to 200 characters, and may change freely.

| `type`    | A cell holds                                                      | Settings                                                                                                                                          |
| --------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`    | text up to 10,000 characters                                      |                                                                                                                                                   |
| `number`  | a finite number                                                   | `unit`, `total` (`sum` or `average`)                                                                                                              |
| `date`    | `YYYY-MM-DD`                                                      |                                                                                                                                                   |
| `check`   | yes or no                                                         |                                                                                                                                                   |
| `choice`  | one of `options` (1 to 200)                                       | `options`, or `list` naming a shared list of the workbook; one of the two is required. A stored table carries both                                |
| `person`  | a directory subject id, shown by name                             |                                                                                                                                                   |
| `link`    | one row of another table, or several with `many: true`            | `table` (`ws/<id>`) is required                                                                                                                   |
| `lookup`  | worked out: a value of the linked row                             | `via` (a `link` column of this table) and `column` (of the linked table), both required                                                           |
| `rollup`  | worked out: a sum, count or similar over the rows that point here | `table`, `link` (the column there that points here) and `agg` (`sum`, `count`, `average`, `largest`, `smallest`), all required; `column`, `where` |
| `formula` | worked out from other columns                                     | `formula`, required                                                                                                                               |

Settings any column may take: `about` (at most 600 characters), `internal: true` ("only for
us": left out of everything made for a customer), `width` (a whole number from 40 to 1200).
`many` is allowed on a `link` column only; `total` on a `number`, `formula` or `rollup` column
only.

**Formulas.** In this schema `formula` is a string of at most 500 characters, and a table has at
most 50 formula columns. A formula names a column as `{key}` (an editor and the MCP
`table` verb `define` take `{label}` and store the key). It is written in the Atlas formula
language (DG-596, `src/spec/formula/`; the served skill's `references/formulas.md`), and every
save checks it there: a formula that does not read (`bad-formula`), an unknown or unavailable
function (`unknown-function`, `not-available`), a column that does not exist (`unknown-column`),
one that needs its own result through other formulas (`circle`), one that depends on row order
(`RUNNING`, `PREVIOUS`, `FIRSTVALUE`: `order-function`) or a function given the wrong arguments
(`wrong-arguments`) is refused, one diagnostic a code and column. A formula column's kind
(number, text, date, yes or no, or list) follows from its formula and the columns it reads.
A formula reads a `person` column as the stored subject id, not as the name (DG-674); a copy
made for a publication leaves a column empty that is made from such an id, and shows the name
where the formula answers exactly the person (`src/spec/table-person-origin.mjs`, DG-593).

## What a cell does when its value does not fit

The definition says what a column is; the rows say what is in it. A value that does not fit its
column (the text "about 12" in a number column) is **kept as typed and marked**, never refused
and never silently changed:

```json
{ "v": "tbc", "bad": true }
```

This belongs to a row's cell in the row store, not to the table's source, and is stated here so
that one page names it. A sum or a filter over the column skips a marked cell and reports how
many it skipped as `marked`.

## Views

| Key       | Meaning                                                                                                                                                                                                                                                                                                        |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`      | A key, unique among the views.                                                                                                                                                                                                                                                                                 |
| `name`    | 1 to 200 characters.                                                                                                                                                                                                                                                                                           |
| `kind`    | `grid` or `board`. (`calendar` comes in version 2.)                                                                                                                                                                                                                                                            |
| `filters` | Up to 20 of `{ key, op, value }`; `op` is `is`, `isNot`, `has`, `above`, `below`, `before`, `after` or `empty`. On a `person` column the value is the person's id, or `"@me"` with `is` or `isNot`: the person reading, resolved on every read, so a view saved for everyone shows each person their own rows. |
| `sort`    | `{ key, desc }`.                                                                                                                                                                                                                                                                                               |
| `group`   | A column key. A `board` must group by a `choice`, `person` or `link` column.                                                                                                                                                                                                                                   |
| `hidden`  | Column keys the view leaves out.                                                                                                                                                                                                                                                                               |

A view that names a column that does not exist is refused.

## Colour rules

At most 5. Each is `{ key, op, value, tone, scope }`: `key`, `op` (as in a filter), `tone` and
`scope` are required. `tone` is `attention`, `watch`, `good`, `note` or `chart-1` to `chart-8`
(the theme's chart colours); a free colour such as `#ff0000` is refused. `scope` is `row` or
`cell`. For a date column `value` may be `today` or `week`.

## Limits

| Limit                         | Value                    |
| ----------------------------- | ------------------------ |
| Columns in a table            | 200                      |
| Views in a table              | 50                       |
| Colour rules, formula columns | 5, 50                    |
| Formula length                | 500 characters           |
| Options of a choice           | 200                      |
| Filters in a view             | 20                       |
| Tables in a workbook          | 20                       |
| A cell, a row                 | 10,000 characters; 32 KB |
| Rows in a table               | 1,000,000                |
| Bytes in a table              | 1 GB                     |
| Rows in a workspace           | 10,000,000               |

The limits down to the filters of a view are limits of the definition, checked by the schema or
the validator. The number of tables in a workbook is checked when a table is added to it. The last
four lines (a cell and a row, rows and bytes in a table, rows in a workspace) are limits of the row
store; they are operator settings with these defaults (rows in a workspace is sized with the
database tier), and one over is refused with 429 `capacity-exceeded` naming the limit.

## Workbook

A workbook groups tables and holds the lists they share.

```yaml
workbook: 1
title: Purchasing 2027
about: Who delivers what, and what it costs.
lists:
  status: { options: [Open, Delivered, Paid] }
```

A list's key is a key; each list has 1 to 200 `options`. A `choice` column names a list with
`list`. A shared list is renamed in one write that changes every column naming it, its rows,
filters and colour rules.

A stored table never depends on another text to be read: a column that names a `list` also carries
that list's choices in its own `options`, and Atlas keeps the two equal. Saving the workbook with a
changed list writes one new revision of each table that shares it, with its rows, filters and
colour rules, all in one transaction. The other way round, a save of the table alone that would
make its `options` differ from the list is refused (`shared-choices`): change the list in the
workbook. A table that leaves its workbook keeps the choices and drops the `list`.

### Templates

A template is one workbook text that holds its tables itself, under `tables`:

```yaml
workbook: 1
title: Suppliers and orders
lists:
  status: { options: [Open, Delivered] }
tables:
  suppliers:
    table: 1
    title: Suppliers
    one: supplier
    columns: [{ key: name, label: Supplier, type: text }]
    views: [{ id: all, name: All suppliers, kind: grid }]
    examples: [{ name: Alder }]
  orders:
    table: 1
    title: Orders
    one: order
    columns:
      - { key: no, label: Order, type: text }
      - { key: supplier, label: Supplier, type: link, table: ws/<suppliers> }
      - { key: status, label: Status, type: choice, list: status }
    views: [{ id: all, name: All orders, kind: grid }]
```

- A key under `tables` is 1 to 40 small letters; there are 1 to 20 tables.
- A table connects only to a table of the same template, written `ws/<its key>`; anything else is
  refused (`template-link`), so what is made from a template is never tied to where it came from.
- A table in a template has no `rows` setting (`unknown-prop`). It may carry `examples`.
- A workbook with tables of its own never also holds `tables` (`template-tables`).

Creating from a template gives every table a new id and stores its example rows only when asked.

## Form

A form lets people add rows to a table through a link. Its rules are in the
[form format](form-format.md).

```yaml
form: 1
title: Report an open point
intro: We read every point before Monday.
table: ws/<table id>
questions: [point, area, supplier]
required: [point]
names: { supplier: fixed } # fixed: names as of publishing; typed: names are connected if recognised
after: own # own | totals
once: true
hideNames: false
closes: 2027-01-31 # optional
```

`form`, `title`, `table` and `questions` (1 to 100 column keys) are required; `intro` is at
most 2,000 characters. Every key in `required` and `names` must also be in `questions`.
