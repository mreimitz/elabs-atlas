---
type: "Roadmap Item"
title: "One formula language for all Atlas assets"
description: "One Excel-syntax formula language and one engine, on an open-source function library, used by charts, tables, documents and whiteboards in the browser and on the server."
tags: ["roadmap", "DG-596"]
timestamp: "2026-12-18T18:46:51Z"
status: "done"
depends_on: []
mcp: "in-item"
---

# One formula language for all Atlas assets

## Goal

One formula language with Excel's syntax and functions, and one engine built on an open-source function library, used by charts, tables, documents, stories and whiteboards, in the browser and on the server. The chart formula language of DG-559 is replaced, and every saved chart formula is converted.

## Why it matters

Owner decisions of 2026-12-18 (34 revised, 47, 48, 49; [engine research](/Research/RS-45-user-tables/outputs/2026-12-18-formula-engines.md)). People already know Excel formulas. A home-grown language grows one function at a time, has to be learned, is translated with losses on every Excel import (DG-592), and would differ from asset to asset. With one language, a number in a sentence, a sum on a sticky note, a chart's computed column and a table's formula column are written the same way and give the same result everywhere.

## Milestones

- [x] **M1 Engine choice (spike, at most 3 days).** Measured `@sheetxl/formulas`, `@formulajs/formulajs`, IronCalc (WebAssembly) and Formualizer (WebAssembly) against the criteria under "Engine choice"; record the measurements and the choice in `docs/findings/` (append-only). None passed all six, so the fallback in that section applies: the Atlas grammar with the functions of `@formulajs/formulajs` (decision recorded in the finding). No product code changes in this milestone. The conformance cases' cached values were written by Atlas, not saved by Microsoft Excel; the owner's save in Excel and the re-run moved to DG-456.
- [x] **M2 The language module** `src/spec/formula/` (React free): grammar, checker, evaluator, column evaluator, function list, label reader and writer, the old-chart converter; the chosen library behind one adapter file; `docs/formula-language.md` (contract, function table generated from the function list).
- [x] **M2b The formula editor with IntelliSense.** `FormulaEditor` (Atlas, beside the module's browser code) on `CodeEditor` of `@elabs-ai/components-editor`, used by every place below, as the [IntelliSense concept](/Research/RS-45-user-tables/outputs/2026-12-18-formula-intellisense.md) specifies: completion of names after `{` (with kind and sample value) and of functions (with group, signature, meaning, example), ranking by the argument's kind, parameter help, hover, problems 0.5 s after typing stops with the message in the result line, fixes as a button and on Ctrl+., a live result for the sample (or the error in words), a searchable function list (ƒ), Enter to save, Escape closing a list before the card, labels shown and keys stored; Monaco's floating widgets in one host at the end of `<body>`; the editor code loaded when a formula field first opens; a plain text field with the same list and result line on phones. Atlas sets the one-line Monaco options and the floating-widget host itself; the two generic additions to the elabs components (a one-line mode of `CodeEditor`, a host for floating widgets) were not proposed in this item, because that library lives in another repository; they stay a follow-up for its owner.
- [x] **M3 Charts on the language.** `src/spec/chart-formula.mjs` becomes a thin adapter; the chart editor's formula help, the chart format doc and the server's chart digest use the new syntax.
- [x] **M4 Chart conversion.** A resumable operator command, in the operations image, rewrites every saved chart formula (head revisions) to the new syntax, one revision per chart ("Formulas moved to the Atlas formula language"), with the proof below built in; its run on a copy of production, the owner's reading of the report and the live run moved to DG-456.
- [x] **M5 Documents and stories.** Inline `:value` and `:calc` in Markdown documents and story slides; visual editor insert and edit; drawn the same in the editor, preview, published view, paged view and PDF.
- [x] **M6 Whiteboards.** Named numbers on stickies, text and shapes; `:calc` in their text; recalculated as the board changes.
- [x] **M7 Assistants.** MCP and guide changes below, contract bumps, skill reference.

- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says; a fresh assistant session with only MCP and the served skill writes a chart's share-of-month column with `ALLROWS`, a document with `:value` and `:calc`, a whiteboard sum over named stickies, and fixes a misspelt name from the diagnostics; that fresh-session check needs a live hosted server and moved to DG-456
## Scope

In: the language, the engine, charts and their conversion, documents, stories and whiteboards with values written in the asset itself. Out, each in its item: formula columns in tables over the row store (DG-583); calculations reading a table from a document, story or whiteboard (`ref=` on `:calc`, DG-593); Excel formula translation on import (DG-592, now almost one to one); formulas in diagrams (a later item if the owner wants it); localized function names and `;` separators (English only in this item).

## Specification

### Engine choice (M1)

Criteria, all measured, each with its number in the finding:

1. **Licence**: the licence file inside the published package (not the README) is MIT, Apache-2.0, BSD or ISC (ICU counts as MIT); the same for every runtime dependency.
2. **Same results in Node 22 and Chromium** for the whole fixture set.
3. **Excel conformance**: a fixture workbook `scripts/fixtures/formula/excel-conformance.xlsx`, at least 300 cases across the function list below, whose cached values were calculated by Microsoft Excel (the owner saves it once in Excel); a candidate passes at 98 % or more equal (numbers to a relative 1e-9, text exactly, errors by code); every difference is listed.
4. **Speed**: one column of 1,000,000 rows with `IF({a} > {b}, {a} - {b}, 0)` evaluated in Node in 1.5 s or less on the development Mac; `SUM(ALLROWS({a}, {g}))` with 1,000 groups in 2 s or less.
5. **Size**: what the browser bundle gains, WebAssembly included, is 200 KB gzip or less, loaded only where formulas are edited or drawn.
6. **Safety**: no `eval` or `new Function`; every function that reaches the network, the file system, the clock beyond `TODAY` or randomness can be left out (Atlas exposes only its own function list).

Preferred order when several pass: the smallest that passes 3 and 4. **Fallback** when none passes: the Atlas grammar of M2 with the functions of the best-scoring pure TypeScript library, its date functions wrapped to Excel serial semantics.

### The language

**Stored form.** English function names in capitals, `,` between arguments, `.` for decimals, references by key (`{revenue}`), no leading `=`. The editor shows and takes labels (`{Revenue}`), accepts a leading `=`, `×` and `÷`, and stores the canonical form. Renaming a column or value changes no stored formula.

**Operators**, with Excel's precedence, tightest first: unary `-`, `%` (postfix), `^` (left to right, so `2^3^2` is 64), `* /`, `+ -`, `&` (text), `= <> < > <= >=`. As in Excel, `-2^2` is 4. Literals: numbers, `"text"` with `""` for a quote, `TRUE`, `FALSE`.

**References** (decision 47):

| Where | `{Name}` means | Whole column |
| --- | --- | --- |
| Chart computed column, table formula column (row context) | This row's value of that column | `ALLROWS({Name})`, or `ALLROWS({Name}, {Group})` for the rows with this row's value of Group: a list |
| Document, story, whiteboard (no row context) | A named value of the same asset (`:value` or a named object); in DG-593 also a bound table's column, as a list | n/a |

**Atlas functions** beside Excel's: `ALLROWS` (charts and tables), and in charts only `RUNNING({x}[, {group}])`, `PREVIOUS({x}[, {group}])`, `FIRSTVALUE({x}[, {group}])` (decision 35 keeps row order out of tables: `order-function`).

**Function list, version 1** (only these; every other name is `unknown-function`, and the names under "Never" are `not-available` with a reason):

| Group | Functions |
| --- | --- |
| Logic | `IF IFS AND OR NOT XOR SWITCH IFERROR IFNA ISBLANK ISNUMBER ISTEXT ISERROR` |
| Numbers | `SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK MEDIAN PRODUCT SUMIF COUNTIF AVERAGEIF ROUND ROUNDUP ROUNDDOWN INT ABS MOD POWER SQRT CEILING FLOOR` |
| Text | `CONCAT TEXTJOIN LEFT RIGHT MID LEN UPPER LOWER PROPER TRIM SUBSTITUTE REPLACE FIND SEARCH TEXT VALUE REPT EXACT` |
| Dates | `TODAY DATE YEAR MONTH DAY WEEKDAY WEEKNUM DAYS DATEDIF EDATE EOMONTH WORKDAY NETWORKDAYS` |
| Atlas | `ALLROWS RUNNING PREVIOUS FIRSTVALUE` |
| Never | `NOW RAND RANDBETWEEN INDIRECT OFFSET CELL INFO WEBSERVICE FILTERXML HYPERLINK`; `VLOOKUP HLOOKUP XLOOKUP INDEX MATCH` answer "Connect the two tables instead" (DG-586) |

`TODAY()` is the organization's date in its time zone, fixed for one request. The list is exported once (`FORMULA_FUNCTIONS`: name, signature, one-line meaning, group, where available) and drives the editors' help, `docs/formula-language.md`, MCP `formulaFunctions` and the checker.

**Values and empties: Excel semantics.** An empty cell is 0 in arithmetic and `""` in text, as in Excel and Airtable (a change from DG-559, where an empty input made the result empty; see the conversion). Dates are typed values with Excel arithmetic (date ± number is a date, date − date a number of days); the adapter converts to and from serials where the library needs them. Lists (several links, `ALLROWS`) go into the aggregating functions; a list where one value is expected is `#VALUE!`.

**Errors** are values: `#DIV/0!`, `#VALUE!`, `#NUM!`, `#N/A`, `#NAME?`, `#REF!`. Tables show the code muted with a plain tooltip ("Divided by zero"). Charts draw an error as an empty point and list it in `errors`, as today. Documents, stories and whiteboards show "—" with the reason on hover; the author sees the reason in the editor.

**Checker codes** (the editors show the words in brackets): `bad-formula` ("Not complete yet"), `unknown-function`, `not-available`, `unknown-reference`, `order-function`, `circle` ("This calculation uses itself"), `wrong-arguments`.

### The module (M2)

`src/spec/formula/`: `parse(text) → ast`, `check(ast, context) → diagnostics` (context: the asset kind, the names and types it offers), `evaluate(ast, scope)`, `evaluateColumn(ast, columns, rowCount)` (vectorised, used by charts now and the table store in DG-583), `readFormula` and `showFormula` (labels ↔ keys: whole words, longest name first, never inside quotes or before `(`), `convertChartFormula(old) → {formula, exact}`. The library is imported only by `src/spec/formula/engine-adapter.mjs`. A property test: the evaluator never throws for any token sequence of up to 50 tokens.

### Chart conversion (M4, decision 48)

| DG-559 | New |
| --- | --- |
| `revenue - cost` | `{revenue} - {cost}` |
| `total(x)`, `total(x, g)` | `SUM(ALLROWS({x}))`, `SUM(ALLROWS({x}, {g}))` |
| `average(x[, g])` | `AVERAGE(ALLROWS({x}[, {g}]))` |
| `running(x[, g])`, `previous(x[, g])`, `first(x[, g])` | `RUNNING(…)`, `PREVIOUS(…)`, `FIRSTVALUE(…)` |
| `round abs min max` | `ROUND ABS MIN MAX` |

Empties: where a converted formula reads a column that has an empty cell in the chart's current data, the converter keeps today's result by wrapping it (`IF(OR({a} = "", {b} = "", …), "", …)`, `IF(ISBLANK({a}), "", …)` for one column) and the report lists the chart. Until the job has rewritten a chart, its stored old formula is drawn by the DG-559 language unchanged (`src/spec/chart-formula-dg559.mjs`), so no chart changes before the proof. A chart whose values the new formula does not reproduce on its current data (an error inside the formula next to an empty cell, text groups that differ only in case, a converted formula over the 1,000-character limit) is counted as failed, keeps its old formula and is listed in the report. The job is idempotent, resumable at any chart, touches head revisions only (published revisions and pins keep drawing from what they hold), and lists failures for the next run.

**Proof on a copy of production**: for every chart, the computed values before and after are equal (an old empty-and-reported cell equals a new error cell); the report counts converted, wrapped, skipped and failed. It runs in production only after the owner has seen it.

### Documents and stories (M5)

- `:value[19 %]{name="VAT"}`: a named number (or date, or text) shown inline in the document's number format; names are unique in the document (`duplicate-name`).
- `:calc[{Net} * (1 + {VAT})]{format=number|percent|currency:CHF|date decimals=0..6}`: shown as its result; the formula is the label text. Story slides take both, with the same renderer.
- Evaluated when the document is drawn; a publication stores each result with the revision and shows it as published, like a chart (decision 2).
- Visual editor: "Calculation" and "Value" in the insert menu; a small card with the formula (label help from `FORMULA_FUNCTIONS`), the format and the live result; clicking a result opens the card. The Markdown source bar shows the directive.

### Whiteboards (M6)

- A sticky, text or shape gains an optional `name` ("Use as a value" in its menu). Its value is its text when that is one number or date, or one `:calc`.
- `:calc[…]` in a sticky, text or shape is drawn as its result; `{Name}` refers to a named object on the same board.
- Changing a named object recalculates every calculation that uses it on the next frame; a cycle shows "—" with "This calculation uses itself".
- Placed documents and charts are not values in this item.

### Assistants (M7)

- `chart` tool: `contract` answers the new `formulaFunctions`; `setColumn` and `addColumn` take the new syntax; an old formula is refused with `invalid-request`, reason `old-formula-syntax`, and the converted formula in `suggestion`.
- `document_write`, `document_validate` and the `story` tool accept `:value` and `:calc` and report checker codes as diagnostics; the `whiteboard` tool accepts them in text and takes `name` on stickies, text and shapes.
- `guide` gains the topic `formulas` (the language and the function list); the served `atlas` skill gains a formulas reference.
- Contracts: refusing a formula that was valid is a breaking change, so the MCP contract moves to the next major version and the API contract to its next minor; `docs/managed-mcp.md` says so in the version list.

## Assistant parity

What a person does in this item: Write formulas with IntelliSense in charts, documents, stories and whiteboards: names and functions offered, problems and fixes, the result for a sample, the function list; name a value or an object.

| In the UI | Over MCP |
| --- | --- |
| The function list, what a function does | `guide` topic `formulas` and `chart contract formulaFunctions` answer `FORMULA_FUNCTIONS` (name, signature, meaning, example, where it works) |
| Names offered here | Each host's `validate` (or `dryRun`) answers the names a formula may use there, with their kind |
| Problems, fixes, the result | The same `validate`/`dryRun` answers the diagnostics with position and `fix`, and the result for a sample (`sample`: a row id in charts, nothing in documents and boards) |
| A chart's computed column | `chart` `addColumn` / `setColumn` with `formula`; an old formula is refused with `old-formula-syntax` and the converted one in `suggestion` |
| A document's or slide's value and calculation | `document_write`, `document_validate`, `story` take `:value` and `:calc` |
| A whiteboard's named value and calculation | `whiteboard` takes `name` on stickies, text and shapes, and `:calc` in their text |

Skill: Creates `references/formulas.md` in the served `atlas` skill (the language, the function list generated from `FORMULA_FUNCTIONS`, examples per asset); updates `references/charts.md` (new syntax, `ALLROWS`, `RUNNING`), `references/documents.md` (`:value`, `:calc`), the whiteboard guide and `references/tools.md`; the repository skill `atlas-diagram` routes formula questions to the new reference.

## Acceptance (pass/fail)

- M1: the finding holds the six measurements for each candidate and names the choice.
- Excel conformance 98 % or more on the fixture workbook; every difference listed in `docs/formula-language.md`.
- The fixture set gives the same results in Node 22 and in Chromium.
- 1,000,000 rows within the speed criteria above, measured in the gate's benchmark test.
- `IF(AND({Due} < TODAY() + 7, {Status} <> "Done"), "Soon", "")` gives `Soon` for Due 2026-12-22, Status "In progress", today 2026-12-17; with Status "Done" it gives `""`.
- `DAYS({Due}, TODAY())` gives `22` for Due 2027-01-08 and today 2026-12-17.
- `{revenue} / SUM(ALLROWS({revenue}, {month})) * 100` gives exactly the values of DG-559's `revenue / total(revenue, month) * 100` on its test fixtures.
- `RUNNING({x})` is `order-function` in table context and valid in a chart; `RAND()`, `INDIRECT("A1")` and `WEBSERVICE("https://example.com")` are `not-available`; `VLOOKUP(…)` is `not-available` with the connect hint.
- Every test of `scripts/tests/chart-formula.test.mjs`, `chart-source.test.mjs`, `chart-values.test.mjs` and `managed-mcp-chart.test.mjs` passes after its formulas are rewritten by `convertChartFormula` and nothing else.
- The chart conversion proof passes on the production copy and the owner has seen the report.
- A document with `:value[1000]{name="Net"}`, `:value[19 %]{name="VAT"}` and `:calc[{Net} * (1 + {VAT})]{format=currency:CHF}` shows `CHF 1,190` in the editor, preview, published view, paged view and PDF; its publication still shows `CHF 1,190` after the head changes Net to 2000.
- On a whiteboard, stickies named "Team A" (12) and "Team B" (8) and a text `Total :calc[{Team A} + {Team B}]` show `Total 20`; changing Team A to 15 shows `Total 23` without a reload.
- The formula editor passes the 12 scenarios of `planning/Research/RS-45-user-tables/outputs/prototype/checks/fxshots.mjs` against the hosted build (selectors may change, the scenarios and words may not): names after `{` and Tab to take one, functions while typing, parameter help with the current argument, a misspelt name fixed with Ctrl+., hover on a function, VLOOKUP and RUNNING refused in a table, the function list, an error result in words, a document following a changed value, a whiteboard following a changed sticky, a whiteboard calculation that needs itself, a chart's running total on a chosen row.
- Escape with the completion list open closes the list and keeps the card open; a second Escape closes the card.
- MCP: an old chart formula is refused with `old-formula-syntax` and the right `suggestion`; `guide` `formulas` lists exactly `FORMULA_FUNCTIONS`.

## Mockups

From the [formulas prototype](/Research/RS-45-user-tables/outputs/prototype/formulas-prototype.html) and the [tables prototype](/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html) (the column card), 1440 px wide:

- The editor: [names after `{`](/Research/RS-45-user-tables/outputs/mockups/fx-01-names.jpg), [functions while typing](/Research/RS-45-user-tables/outputs/mockups/fx-02-functions.jpg), [parameter help](/Research/RS-45-user-tables/outputs/mockups/fx-03-signature.jpg), [a misspelt name with hover](/Research/RS-45-user-tables/outputs/mockups/fx-04-misspelt.jpg), [the fix button](/Research/RS-45-user-tables/outputs/mockups/fx-05-fix-button.jpg), [hover on a function](/Research/RS-45-user-tables/outputs/mockups/fx-06-hover.jpg), [VLOOKUP explained](/Research/RS-45-user-tables/outputs/mockups/fx-07-vlookup.jpg), [the function list](/Research/RS-45-user-tables/outputs/mockups/fx-08-function-list.jpg), [an error result in words](/Research/RS-45-user-tables/outputs/mockups/fx-09-error-result.jpg)
- Documents: [values and calculations in the text](/Research/RS-45-user-tables/outputs/mockups/fx-10-document.jpg), [the calculation card](/Research/RS-45-user-tables/outputs/mockups/fx-11-document-card.jpg), [after a value changed](/Research/RS-45-user-tables/outputs/mockups/fx-12-document-changed.jpg)
- Whiteboards: [named values and sums](/Research/RS-45-user-tables/outputs/mockups/fx-13-whiteboard.jpg), [after a sticky changed](/Research/RS-45-user-tables/outputs/mockups/fx-14-whiteboard-changed.jpg), [the calculation card](/Research/RS-45-user-tables/outputs/mockups/fx-15-whiteboard-card.jpg)
- Charts: [a running total tried on a chosen row](/Research/RS-45-user-tables/outputs/mockups/fx-16-chart-card.jpg)

## Test / gate

`pnpm gate` (the module's unit and property tests, the conformance fixture, the benchmark); DB suite for the conversion job; walk steps for the chart editor, a document with calculations and a whiteboard with named values. The conversion proof runs once on the production copy, outside the gate.

## For the coding agent

- This item wins over the [engine research](/Research/RS-45-user-tables/outputs/2026-12-18-formula-engines.md) and the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md), section 7 (formulas), where they disagree.
- The library sits behind `engine-adapter.mjs`; nothing else imports it, so it can be swapped.
- The prototype's language (`planning/Research/RS-45-user-tables/outputs/prototype/src/formula.mjs`) and editor (`formula-editor.jsx`) show behaviour and words; the function list and semantics of this item and the chosen library are the specification, not the prototype's hand-written evaluator.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md): the [engine research](/Research/RS-45-user-tables/outputs/2026-12-18-formula-engines.md), the [formulas paper](/Research/RS-45-user-tables/outputs/2026-12-18-links-formulas-colour.md), the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
