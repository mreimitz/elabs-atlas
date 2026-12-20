---
type: "Roadmap Item"
title: "Formula columns in tables"
description: "Formula columns in tables on the Atlas formula language (DG-596): typed results, lists from links, worked out when read, and sorting, filtering and adding up by a formula column in the database through a SQL translation, within the one-million-row targets."
tags: ["roadmap", "DG-583"]
timestamp: "2026-12-20T13:06:41Z"
status: "done"
depends_on: ["DG-596", "DG-584"]
mcp: "in-item"
---

# Formula columns in tables

## Goal

A table column can be a formula in the Atlas formula language (DG-596). Its values are worked out when read (contract, principle 4), the same in the browser and on the server, and a person can sort, filter, group and add up by it over a table of up to 1,000,000 rows.

## Why it matters

Formula columns are what turn a list into a working table: days until a due date, a status from a condition, a price from rate and days. The language itself comes from DG-596 (owner decisions 34 revised, 47 and 48 of 2026-12-18); this item makes it work over the row store.

## Milestones

- [x] A column definition takes `formula` (stored with keys, DG-596's stored form) and no cells of its own; its kind (number, text, date, yes or no, list) is derived by the checker from the formula and the kinds of the columns it reads, not from its results
- [x] Reading rows (pages and the opened row) evaluates formula columns with `evaluateColumn` for exactly the rows answered; a formula reading a column the reader may not open answers `hidden-source` for that reader, never a value (contract, "Lookups never widen")
- [x] Lists: a formula whose result kind is list answers a list (a JSON array on the rows page), and `SUM`, `COUNT`, `AVERAGE`, `MIN`, `MAX` and `TEXTJOIN` take a list (`ALLROWS`); lists made by a cell with several links and by a lookup through it come with the link columns of [DG-586](../../DG-586-table-links-and-colour/item.md), which also owns sorting, filtering and grouping by a list-kind formula (closed by decision, lead 2026-12-19)
- [x] `src/spec/formula/to-sql.mjs`: a translation of the language to PostgreSQL for the functions flagged "SQL" in `FORMULA_FUNCTIONS`; `POST /tables/{id}/rows/query` uses it to sort, filter, group and add up by a formula column in the database
- [x] A column whose formula uses a function without a SQL form is still shown, but sorting, filtering or grouping by it is offered only up to 100,000 rows; beyond, the server refuses with `too-large-to-sort` and the words "Atlas can't sort a table this large by this column", and the rows page names such columns in `unsortableColumns`; the column menu that shows these words in the browser is part of the table editor, [DG-585](../../DG-585-table-editor/item.md) (closed by decision: this item ships no browser page, its Scope gives the editor to DG-585)
- [x] Circles: a formula that needs itself, directly or through other formula columns of the table, is refused at save (`circle`); across tables, DG-586 extends the check through links
- [x] Table rules of the language: `RUNNING`, `PREVIOUS` and `FIRSTVALUE` are `order-function` (decision 35); `ALLROWS` is allowed and computed once per read for the whole table, or per group, in the database
- [x] MCP: the `table` tool's `define` takes and checks `formula`; `describe` answers each formula column's formula with labels; `query` sorts and filters by formula columns as the browser does

- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised (tool contract 5.35.0); the served skill is updated as that section says; the fresh assistant session with only MCP and the served skill (add a formula column with a condition and a date, fix a misspelt column name from the diagnostics, sort by the column) needs a live hosted server and a new assistant session, and moves to [DG-456](../../DG-456-pilot-acceptance/item.md) (closed by decision, lead 2026-12-20)
## Scope

In: the above. Out: the formula card in the editor (DG-585 shows it, DG-586 adds lookups), the language and its functions (DG-596), formulas across tables other than through links (out of version one).

## Specification

- **SQL translation.** A function of DG-596's list is flagged "SQL" when a PostgreSQL expression gives the same result on the conformance fixtures (Excel empties: `COALESCE(x, 0)` in arithmetic and `''` in text; dates as `date`; division by 0 as `NULL` with an error marker). At least: the operators and `IF IFS AND OR NOT ISBLANK SUM AVERAGE MIN MAX COUNT COUNTA ROUND ROUNDUP ROUNDDOWN INT ABS MOD POWER LEFT RIGHT MID LEN UPPER LOWER TRIM CONCAT SUBSTITUTE TODAY DATE YEAR MONTH DAY DAYS EDATE`. Proof: for every fixture formula flagged "SQL", the JavaScript and SQL results are equal over the fixture table.
- **Targets**, measured in DG-584's benchmark at 1,000,000 rows: sorting by `{rate} * {days}` answers the first page in 1.5 s or less; filtering by `IF({due} < TODAY() + 7, "Soon", "") = "Soon"` answers in 1.5 s or less.
- **Errors in cells** show the code muted with DG-596's plain tooltip; sorting puts errors after values, as Excel does.

## Assistant parity

What a person does in this item: Write a formula column with the formula editor (names, functions, problems, fixes, the first row's result), sort, filter and add up by it.

| In the UI | Over MCP |
| --- | --- |
| Add or change a formula column | `table define addColumn` / `setColumn` with `formula` (labels or keys accepted; stored with keys) |
| See problems, fixes and the first row's result | `define` with `dryRun` answers DG-596's diagnostics (code, words, position, `fix`) and the result for a sample row (`sample: <row id>`, default the first) |
| Sort, filter, add up by a formula column | `table query` and `read` with `sort`, `filter`, `group` on the column, with the same 100,000-row limit and words for functions without a SQL form |

Skill: Adds formula columns to `references/tables.md`, pointing to `references/formulas.md` (DG-596) for the language.

## Acceptance (pass/fail)

- `IF(AND({due} < TODAY() + 7, {status} <> "Done"), "Soon", "")` gives `Soon` for the fixture row (Due 2026-12-22, Status "In progress", today 2026-12-17), the same in the browser, the API and SQL.
- `SUM({rate})` over a two-link list `[1450, 1100]` gives `2550`; over no links it gives `0` (Excel semantics).
- `RUNNING({x})` in a table is `order-function`.
- The JavaScript and SQL results are equal for every fixture formula flagged "SQL".
- The two targets above are met at 1,000,000 rows.
- Eva, who may not open the Suppliers table, gets `hidden-source` in the raw API answer for a formula reading a lookup into it; the test fails when the check is removed.

## Mockups

- [The column card while typing a condition, with the first row’s result](/Research/RS-45-user-tables/outputs/mockups/formula-01-condition.jpg)

## Test / gate

`pnpm gate` (unit tests reach the module). No browser walk.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
