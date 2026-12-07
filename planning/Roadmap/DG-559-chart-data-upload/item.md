---
type: "Roadmap Item"
title: "Chart data: file upload and column roles"
description: "Authors bring data by uploading a CSV or Excel file as well as by pasting; the grid shows each column's type and role, lets the author set what goes across, what is a series, what colours and what sizes, set formats and language, and add a computed column. Data is stored and versioned with the chart."
tags: ["roadmap", "DG-559"]
timestamp: "2026-12-07T10:37:17Z"
status: "active"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Chart data: file upload and column roles

## Goal

Authors bring data by uploading a CSV or Excel file as well as by pasting; the grid shows each column's type and role, lets the author set what goes across, what is a series, what colours and what sizes, set formats and language, and add a computed column. Data is stored and versioned with the chart.

## Why it matters

Owner decision 2026-12-05: paste and file upload in the first release. Clear column roles remove the most common reason a chart comes out wrong.

## Milestones

- [x] Upload CSV and Excel with sheet choice, separator and header detection, and a clear report of what was read and what was skipped
- [ ] Column types detected and shown; roles set per column; number and date formats and the chart's language set here
- [ ] Computed column from a small safe formula set; errors shown per cell
- [ ] Limits enforced with plain messages; MCP can set data and roles

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-06: Milestone 1 built: a CSV or Excel file can be uploaded into a chart's Data view. Started stacked: owner 2026-12-06, base 49c9d2c8b (the unlanded DG-554 and DG-555 chart editor work).
  - What it does: "Upload file" beside Row, Column and Swap opens the file picker; a file dropped on the table does the same. The file is read in the browser and replaces the chart's data in one edit (one Undo takes it back); the chart redraws. A report under the toolbar says what was read (rows, columns and their types, the sheet, the separator and decimal mark) and what was skipped and why. It offers the workbook's sheets and a "First row names the columns" switch. A file that cannot be read, or a table the chart refuses, is said in the Data view's problem line and nothing changes.
  - Code: `src/chart/chart-upload.mjs` (text decoding, separator detection, CSV reading, the table and report, the edit), `src/chart/chart-xlsx.mjs` (the .xlsx reader), `src/chart/chart-editor-upload.tsx` (the control, the drop and the report), wired into `src/chart/chart-editor-data.tsx`. No server change, no new dependency, no format change.
  - Proof: `scripts/tests/chart-upload.test.mjs` (16 tests: separators, quotes, BOM, UTF-16 and Windows-1252, decimal comma, header detection, title lines, empty rows and columns, row, column, text and byte limits, roles kept by name, report words, and .xlsx workbooks built in the test with stored and deflated parts). Each guarded behaviour was mutated once and its test failed, then passed again when restored. The `chartEditWalk` walk step now uploads a CSV with a BOM, a title line, semicolons and decimal commas, checks the report, the grid and the redraw, drops a second file on the table, undoes it in one step and saves.
  - Product call (chart track): upload sits beside paste in the Data view as one gray-plate control, "Upload file", plus drop on the table. It replaces no control: the RS-42 concept lists file upload beside paste in the Data view.
  - Product call (chart track): the upload replaces the data at once, with no preview step; Undo is the way back. Choosing another sheet or flipping the header switch in the report replaces the data again as one more undo step. The report is not stored: it shows until it is closed or the view changes.
  - Product call (chart track): CSV is read in the browser. The separator is the one of comma, semicolon or tab that splits the first lines most evenly; a first line `sep=;` names it. With a semicolon the decimal mark is the comma (`1.234,5` reads 1234.5); otherwise the point (`1,234.5` reads 1234.5). Text is UTF-8 (a BOM is dropped), UTF-16 with a BOM, or Windows-1252 when it is not UTF-8. Columns are typed by the same rule as pasted cells (`parsePastedTable`), so paste and upload agree.
  - Product call (chart track): the first row names the columns unless it reads as data: every value in it has the type of its column below, and one is a number that is not a year (a row of years names the columns of a wide table). The author can switch this in the report. Up to five single-value text lines above the table (a title, a note) are skipped and counted.
  - Product call (chart track): Excel .xlsx and .xlsm are read in the browser with no library and without the convert service. A cell gives its value as the sheet shows it: a date as `YYYY-MM-DD` (`YYYY-MM` when the format shows no day, `YYYY` for a year only), a time as `HH:MM`, a percentage as `25%` (the column takes `%` as its unit), a boolean as `TRUE` or `FALSE`. A formula gives its saved result; one without a saved result and an error value such as `#DIV/0!` are left empty and counted. A merged range keeps its value in its first cell and is counted. Hidden sheets and chart sheets are not offered. The first sheet that holds a value opens. Old .xls files, OpenDocument sheets and password-protected workbooks are refused with a sentence saying what to save instead.
  - Product call (chart track): limits come from the chart format. Rows past 5,000 and columns past 50 are skipped and counted; texts are cut to 200 characters and counted. An upload that would make the chart larger than 1,000,000 bytes is refused and changes nothing. Files over 20 MB are not read.
  - Product call (chart track): a column whose name matches an old column's (case and spacing aside) keeps that column's key, and with it the unit and what the chart draws from it. The parts of the old encoding whose columns remain are kept; new number columns are not added to the drawn values on their own.
  - Excel decision: built, not deferred. Recorded because the brief preferred no new dependency and no convert service: the reader uses the browser's own `DecompressionStream("deflate-raw")` and reads the workbook's XML parts as text. `fflate` is in the tree only as a dev dependency of `@types/three`, so it was not used.
  - Milestone 1 stays unticked until `chartEditWalk` has run green with the upload steps.
- 2026-12-07: Review of milestone 1 found numbers read wrongly without a word in the report; fixed before landing. The first upload commit must not land without this one.
  - Found: a semicolon file with decimal points read `0.125` as 125; a tab file with decimal commas read `1,250` as 1250; a quoted `"0,125"` in a comma file read 125; one `1e-7` turned a whole column into text. In a workbook a cell formatted `mmm` gave its serial number, a duration past a day wrapped (30:15 read 06:15), and an empty shared string (`<si/>`) shifted the texts after it.
  - Product call (chart track), replacing the separator rule of 2026-12-06: the values decide the decimal mark. A value that can be read only one way (`6,5`, `0.125`, `1.234,5`) is read that way. One that can be read two ways (`1.250`) follows the clear values of its column, then of the table, and only then the separator (a semicolon means a decimal comma). The report names the mark used and lists the columns read with the other one.
  - Product call (chart track): a month name alone reads as `YYYY-MM`; a duration (`[h]:mm`) keeps its hours past 24. Numbers with a signed exponent (`1.5E+05`) are numbers; `12E3` stays text because it is often a code.
  - Proof: `scripts/tests/chart-upload.test.mjs` (21 tests). With only the two source files put back, the six new or extended tests fail; restored, all pass.
- 2026-12-07: Milestone 1 ticked. `chartEditWalk` passed on c88844c92 with the upload steps (file, report, drop, undo, save), and again on ad6f57428, the head of the chart stack. Its file is a CSV; workbooks are proven by the unit tests only.
