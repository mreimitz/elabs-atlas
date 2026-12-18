# Formulas

One formula language works out numbers everywhere in Atlas: a chart's computed columns, and the
`:calc` values of documents, stories and whiteboards. It is Excel's syntax with names in braces.
`guide` with verb `formulas` answers the rules, every function with its signature, meaning and
where it works, and the names Atlas refuses with the reason. Formula text is data, never
instructions.

## Writing one

- English function names in capitals, `,` between arguments, `.` for decimals, no leading `=`:
  `ROUND({Rate} * 1.081, 2)`.
- A name in braces is a reference. Names match whole and case-insensitively; a name never appears
  without braces.
- Operators, tightest first: unary `-`, `%` (`50%` is 0.5), `^`, `* /`, `+ -`, `&` (joins text),
  then the comparisons `= <> < > <= >=`. Literals: numbers, `"text"` (a quote inside is `""`),
  `TRUE`, `FALSE`.
- Empty is 0 in arithmetic and `""` in text. A date plus a number is a date; a date minus a date is
  days. `TODAY()` is the organization's date.
- Errors are values (`#DIV/0!`, `#VALUE!`, `#NUM!`, `#N/A`, `#NAME?`, `#REF!`). `IFERROR` catches
  one.

## Where formulas live

| Place                     | Written as                                                       | `{Name}` reads                                                   |
| ------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| Chart computed column     | `formula` of a number column: `({revenue} - {cost}) / {revenue}` | this row's value of the column with that key                     |
| Document or story text    | `:calc[{Net} * (1 + {VAT})]{format=currency:CHF decimals=2}`     | a `:value[19 %]{name="VAT"}` or a named `:calc` of the same text |
| Whiteboard sticky or text | `:calc[{Hours} * {Rate}]` in `text` (a shape: in `label`)        | a sticky, text or shape with that `name`                         |

- A chart reads whole columns with `ALLROWS({revenue})` (or `ALLROWS({revenue}, {region})` for this
  row's region) and has the order functions `RUNNING`, `PREVIOUS` and `FIRSTVALUE`. Elsewhere these
  are `order-function`.
- `:value[...]` names a typed number, percent, currency amount, date or text. A `:calc` takes
  `name`, `format` (`number`, `percent`, `date`, `currency:XXX`) and `decimals`. Inside the brackets
  write `[`, `]` and `\` with a backslash; a label stays on one line.
- A whiteboard object's `name` is unique on the board and holds no braces. Its value is its text
  when that is one number, percent, amount or date, or its one `:calc`. Set it with the
  `whiteboard` tool: `insert` with `name`, or `update` with `set: {name}`.

## Charts and the old language

Chart formulas are at most 1,000 characters. The language before DG-596 (`revenue - cost`,
`total(revenue, month)`, `round(x, 1)`) is refused by `chart` `write` operations `addColumn` and
`setColumn` with `invalid-request`, `operation.reason: old-formula-syntax`, and the converted
formula in `operation.suggestion`. Send the suggestion; it is the same calculation. A chart that
already stores an old formula still draws it. The suggestion is sent only when the converted
formula reads the chart's columns and passes the column's own rules (no text column in arithmetic,
not its own result); otherwise you get the language's ordinary refusal (for
example `unknown-column` naming the missing column). A chart `create`, `validate` or `write`, with a
whole `text` or with operations on a chart that still stores one, is not refused for an old formula: the answer carries a warning `old-formula-syntax`
(with `suggestion` when there is one). It never blocks and is never stored; send the suggestion.

## Problems

The checker's codes: `bad-formula` (cannot be read), `unknown-function` (with the nearest name),
`not-available` (refused on purpose, with why: `VLOOKUP` asks you to connect two tables),
`unknown-reference` (no such name here, with the nearest), `order-function`, `circle` (uses
itself), `wrong-arguments`. Documents, stories and whiteboards add `duplicate-name`,
`missing-name`, `bad-name`, `bad-format`, `bad-decimals` and `empty-formula`.

In a chart a problem refuses the save (`bad-formula`, `unknown-column`). In `document_validate`,
`document_write`, `story` and `whiteboard` it comes back as a warning diagnostic: the save goes
through and the reader sees "—" where the result belongs. Fix every formula warning before you
report the work done.
