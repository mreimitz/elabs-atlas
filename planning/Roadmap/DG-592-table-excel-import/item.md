---
type: "Roadmap Item"
title: "Excel import into workbooks"
description: "An Excel or CSV file of any shape becomes a connected workbook: Atlas reads every sheet, finds tables, totals, summaries, lookups, lists and colour rules, translates formulas, compares its results with the values Excel saved, and creates nothing before the person agrees."
tags: ["roadmap", "DG-592"]
timestamp: "2026-12-31T19:23:52Z"
status: "active"
milestone: "R1-A"
depends_on: ["DG-587", "DG-583"]
mcp: "in-item"
---

# Excel import into workbooks

## Goal

The import of the [Excel paper](/Research/RS-45-user-tables/outputs/2026-12-18-excel-import.md), with the owner's decisions 37 (Atlas asks: workbook or document), 38 (always compare, differences shown) and 40 (importing again comes after version one).

## Why it matters

Most tables people bring to Atlas live in Excel today. Today's file import turns them into text (DG-388). A workbook that calculates like the file, and says where it does not, is the reason to move.

## Milestones

- [ ] The reader `src/chart/chart-xlsx.mjs` moves to a shared module and reads, besides values: formulas, number formats, Excel tables (table parts), defined names, data validation lists, conditional formatting, merged cells, hidden sheets and columns, comments, chart parts (series and their ranges); `.xlsm` reads the same and never runs macros; the same module runs in the browser (preview) and on the server (commit); ZIP-bomb guard as today
- [ ] The analyser: regions on each sheet (title, header, table, totals row, note, summary, list), several tables on one sheet separated by empty rows or columns, the header row anywhere, type of each column from its values and formats
- [ ] Formula translation: Atlas formulas use Excel's syntax and functions (DG-596), so a formula within a row keeps its functions and only its cell references become columns (`=C4*D4` in a table's row becomes `{rate} * {days}`); a function outside DG-596's list is treated as untranslatable; `XLOOKUP`, `VLOOKUP`, `INDEX/MATCH` into another sheet to a link plus a "shown from" column; `SUMIFS`, `COUNTIFS`, `AVERAGEIFS` and pivot tables to rollups; `SUBTOTAL` and `SUM` over a column to totals; external files, `INDIRECT`, `OFFSET` and anything else to values kept as typed, marked and listed
- [ ] Data validation lists to choices (a hidden sheet that only feeds them becomes nothing else); conditional formatting to colour rules, mapped to the nearest of the four meanings or the palette colours (DG-586), the rest listed under Not brought in; charts to Atlas charts reading the table (DG-593)
- [ ] The comparison: the new workbook is worked out and every calculated cell compared with the value Excel saved; differences listed with cell, both values and the cause
- [ ] `POST /folders/{id}/table-imports` answers the plan (nothing written); `…/commit` with the person's choices creates the workbook in one transaction; the Excel file is not kept afterwards (owner decision 2027-01-01)
- [ ] Import window: Sheets (list with what each becomes, the sheet drawn with its regions coloured, a switch per table), Formulas and rules (the comparison first, then each formula with its translation), Not brought in (each item with why); Name; Create workbook
- [ ] Files up to 200 MiB; one million rows imported in pages with progress and Stop; CSV with separator and encoding detected
- [ ] The Create window asks "A workbook or a document" for Excel; the document path is today's file import
- [ ] MCP `spreadsheet` `plan` (returns the plan and the comparison) and `commit`

- [ ] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says; a fresh assistant session with only MCP and the served skill imports the budget sample, reads the differences of the comparison and their causes, leaves one table out and creates the workbook, recorded in the item's log
## Scope

In: the above. Out: importing the same file again into an existing workbook (decision 40: after version one), Google Sheets and Numbers files.

## Assistant parity

What a person does in this item: Upload an Excel or CSV file, read the plan (sheets, regions, formulas, comparison, not brought in), switch tables off, create the workbook, follow progress, stop; Excel as a document.

| In the UI | Over MCP |
| --- | --- |
| Bring the file | `spreadsheet plan` answers a short-lived upload link; the file goes there in parts, up to 200 MiB |
| Read the plan and comparison | `spreadsheet plan` works it out, `spreadsheet status` reads it (no document made) |
| Choose and create | `spreadsheet commit {name, leftOut, suggestions, dates, savedValues}` |
| Progress, stop | `spreadsheet status`, `spreadsheet stop` |
| Excel as a document | `file_import` as today |

Operations behind the MCP tool `spreadsheet` (`putTableImportTransferPart` is the route of its upload link): `startTableImport`, `readTableImport`, `stopTableImport`, `sendTableImportPart`, `putTableImportTransferPart`, `finishTableImport`, `commitTableImport`.

Skill: Adds Excel import to `references/tables.md`.

## Acceptance (pass/fail)

- The fixture `budget-2027.xlsx` (built from `planning/Research/RS-45-user-tables/outputs/prototype/src/imports.jsx` `BUDGET` as a real file, checked in under `scripts/tests/fixtures/`) gives exactly the plan of the prototype: six sheets, four tables, two connections from formulas, the translations of `FORMULAS`, and the comparison 10 of 16 calculated cells (and 7 of 8 day rates) with each difference and its cause: “Brightlne” in Orders B7, which is not in Suppliers, moves three calculated cells and one day rate; “tbc” in Orders D8, which is not a number, moves three calculated cells. The third connection of the prototype, Rate history to Suppliers, has no formula in the file, so the window offers it as a suggestion.
- `planning/Research/RS-45-user-tables/outputs/prototype/checks/imp.mjs` (3 steps) against the hosted build.
- A file with a macro imports without running it; a file over the limit is refused before reading; a ZIP bomb is refused.
- A 1,000,000-row CSV imports in under 5 minutes with progress; Stop leaves nothing behind.

## Mockups

- [From a spreadsheet: choose a file](/Research/RS-45-user-tables/outputs/mockups/import-02-choose-file.jpg)
- [Every sheet and what it becomes](/Research/RS-45-user-tables/outputs/mockups/import-03-sheets.jpg)
- [Two tables on one sheet](/Research/RS-45-user-tables/outputs/mockups/import-04-two-tables-one-sheet.jpg)
- [Checked against the file](/Research/RS-45-user-tables/outputs/mockups/import-05-checked-against-file.jpg)
- [What stays out, and why](/Research/RS-45-user-tables/outputs/mockups/import-06-not-brought-in.jpg)
- [The workbook made](/Research/RS-45-user-tables/outputs/mockups/import-07-workbook-made.jpg)

## Test / gate

`pnpm gate` (reader and analyser unit tests with fixtures), walk step `tables-import`.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
