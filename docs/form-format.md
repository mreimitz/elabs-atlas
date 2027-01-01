# Form format, version 1

A form is a door to a table: it asks some of the table's columns, and each answer becomes a row.
Whoever answers gets no right on the table. This page is the contract of the form's **source**, a
small YAML text of the same family as the [table format](table-format.md).

**What exists today.** The format only: `src/spec/form-source.mjs` (read, check, change, and the
rules below), `src/spec/form-start.mjs` (what a new form starts from) and
`src/spec/form-json-schema.mjs` (published as `schema/form.v1.json`). The server can store a form
and take answers to a published one ([managed-platform-contract.md](managed-platform-contract.md#answering-a-form-dg-590-api-contract-11710)),
but nothing offers or publishes one yet: that is the work of roadmap item DG-590. Until names can
be kept hidden, the server refuses `hideNames: true`.

```yaml
form: 1
title: Report an open point
intro: We read every point before Monday.
table: ws/<table id>
questions: [point, area, supplier]
required: [point]
names: { supplier: fixed }
after: own
once: true
hideNames: false
closes: 2027-01-31
```

| Key         | Required | Meaning                                                                                                                                  |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `form`      | yes      | The format version, `1`                                                                                                                  |
| `title`     | yes      | 1 to 200 characters                                                                                                                      |
| `intro`     |          | At most 2,000 characters                                                                                                                 |
| `table`     | yes      | The table the answers go to, `ws/<id>`. A form not made yet has the placeholder `ws/<answers>`                                           |
| `questions` | yes      | 1 to 100 column keys of that table, each once, in the order they are asked                                                               |
| `required`  |          | Questions that must be answered. The first question always is, also when it is not listed                                                |
| `names`     |          | For a question that offers names from another table: `fixed` (the names as of publishing) or `typed` (Atlas connects what it recognizes) |
| `after`     |          | What people see after sending: `own` (their own answer; the default) or `totals` (their own answer and the totals)                       |
| `once`      |          | One answer per person; `true` when not given                                                                                             |
| `hideNames` |          | The owner sees answers without names; `false` when not given                                                                             |
| `closes`    |          | The last day the form takes answers, a day that exists                                                                                   |

A source has at most 65,536 characters.

## Problems

Each has a `code`, a `path` and a plain `message`. Any other key is `unknown-prop`, and a wrong
type, length or value has the codes of the table format.

| Code                 | When                                                                        |
| -------------------- | --------------------------------------------------------------------------- |
| `syntax`             | The YAML cannot be read                                                     |
| `wrong-kind`         | There is no `form: 1`                                                       |
| `too-large`          | The source is longer than the limit                                         |
| `required-not-asked` | `required` names a question the form does not ask                           |
| `names-not-asked`    | `names` names a question the form does not ask                              |
| `duplicate-question` | A question is asked twice                                                   |
| `bad-date`           | `closes` is not a day in the calendar                                       |
| `unknown-column`     | The table has no such column (checked with the table at hand)               |
| `worked-out`         | The column is a `lookup`, `rollup` or `formula` (checked with the table)    |
| `names-not-link`     | `names` is given for a column that is not a `link` (checked with the table) |

A form can ask text, number, date, check, choice, person and link columns, also those marked
`internal`. When a column is deleted later, its question goes with it; the other questions stay.

## Changing a source

`changeForm` writes only the keys that change; comments, quotes, line endings and the other lines
stay. A source in an unusual layout, such as one written as `{ ... }` on the top level, is written
anew with its values and comments kept, so its spacing and line breaks can differ. A change with
any problem leaves the text as it was.

## Rules

- **Open.** A form is open until the end of its `closes` day, unless its owner closed it.
- **Totals.** With `after: totals` they are shown. With `hideNames: true` they are shown only from
  5 answers on, or after closing.
- **Status.** A choice column with the key `status` that the form does not ask starts with its
  first choice in a new answer's row.

## Starts

| Start                | Makes                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------ |
| Blank form           | A text, a choice and a text                                                                |
| Poll                 | One choice, with totals after sending                                                      |
| Feedback             | What worked, how useful, what to change                                                    |
| Request              | What, why, by when, how urgent; Status and Handled by are in the table but not in the form |
| For a table you have | Every column of the table a person can fill in, and no new table                           |

The first four also make the table for the answers, named "<form>, answers".
