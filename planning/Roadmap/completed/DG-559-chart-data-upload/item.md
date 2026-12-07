---
type: "Roadmap Item"
title: "Chart data: file upload and column roles"
description: "Authors bring data by uploading a CSV or Excel file as well as by pasting; the grid shows each column's type and role, lets the author set what goes across, what is a series, what colours and what sizes, set formats and language, and add a computed column. Data is stored and versioned with the chart."
tags: ["roadmap", "DG-559"]
timestamp: "2026-12-07T21:43:48Z"
status: "done"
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
- [x] Column types detected and shown; roles set per column; number and date formats and the chart's language set here
- [x] Computed column from a small safe formula set; errors shown per cell
- [x] Limits enforced with plain messages; MCP can set data and roles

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
- 2026-12-07: First part of milestone 2 built: the use of each column is set in the Data view. Stacked on 8c2d88cfd (the DG-558 head). The milestone stays open for formats and the chart's language.
  - What it does: under each column's type the table head says what the chart uses the column for ("Categories", "Values", "Categories, Colour", or "Not drawn"). A menu with check marks changes it. The uses offered are the ones the chart's form reads.
  - Code: `columnRoles` in `src/chart/chart-encoding.mjs`, `setColumnRole` in `src/chart/chart-edit.mjs`, the menu in `src/chart/chart-editor-data.tsx`. No format change.
  - Product call (chart track): a menu with check marks, not a single choice, because one column can have two uses (categories that also set the colour). It makes the same edits as the inspector's "Columns" section. It replaces no control: the Data view shows no inspector, so a column's use could not be set there.
  - Product call (chart track): giving a use that only one column can have moves it from the other column. Value columns keep the data's order. The x column and the last value column cannot be taken away, only handed to another column. A key figure and the card forms have no such menu.
  - Found by the walk and fixed: adding a value column to a chart that read only one (`y: cost` to `y: [cost, gain]`) wrote the whole file afresh and lost the author's comments. The inspector's edit had the same fault. `src/chart/chart-text.mjs` now writes the list in place.
  - Found in the walk's screenshot and fixed: after Undo took an upload back, the report of that upload stayed on screen.
  - Proof: five tests in `scripts/tests/chart-encoding.test.mjs`, and one in `scripts/tests/chart-text.test.mjs` that failed before the comment fix. `chartEditWalk` passed with the new checks (use shown, column taken out and back, second use, report gone after Undo, comment kept in the saved file).
- 2026-12-07: Second part of milestone 2 built: number and date formats, the unit and the chart's language are set in the Data view. The milestone stays open until `chartEditWalk` has passed with the new checks.
  - What it does: a number or date column's head shows one of its values as the chart writes it. Its menu sets the style (plain, grouped, short; whole date, month, quarter, year), the decimals and the unit. A select above the table sets the language: English, German, French, Spanish, Italian, Portuguese or Dutch. Key figures, axes, labels, tooltips, the description for screen readers and generated words follow.
  - Code: `format` on a column and `language` on a chart in `src/spec/chart-source.mjs`; `src/spec/chart-language.mjs` (words, numbers, dates); `setColumnFormat` and `setLanguage` in `src/chart/chart-edit.mjs`; the controls in `src/chart/chart-editor-format.tsx`. The format is described in `docs/chart-format.md`, "Formats and language".
  - Product call (chart track): order of the remaining work is formats and language, then the computed column, then MCP.
  - Product call (chart track): the format belongs to the column and wins over the chart-wide number format, currency and date format, which are then not offered. The menu and the select replace no control; they stand in for those options. The menu also sets the unit, which had no control on a drawn chart.
  - Product call (chart track): the language alone changes separators, months and generated words, not the grouping. `short` follows the language (German shortens from a million on). Nothing an author wrote is translated.
  - Product call (chart track): card charts do not take a language or read a column's format yet, so neither control is shown there.
  - Product call (chart track): bars whose dates would get the same name write whole dates. A line chart's value axis gets the room its longest number needs, at most 132 px. Pointing at a bar writes the value out in full with its unit, also where the axis is shortened.
  - Product call (chart track): the reader's table and the download keep exact values; the table follows only the language. Pasting or uploading the same columns keeps unit and format; another type drops the format.
  - Limits of the chart library, documented: a number axis across stays plain, the time axes of drawings other than lines know month and year but not quarter, and the tooltip of stacked bars and the other drawings follows the language but not the column's style, decimals or unit.
  - Found in sample pictures and fixed: "4.000.000 EUR" ran past the card's left edge, and the tooltip of bars ignored the format.
  - Proof: `scripts/tests/chart-writing.test.mjs` (13 tests) and the 642 chart unit tests pass. Sample charts in three languages were drawn in Chromium and looked at. `chartEditWalk` has new checks for format, unit, language, the tooltip and the saved file.
- 2026-12-07: Milestone 3 built: a column can be worked out from the others. The milestone stays open until `chartEditWalk` has passed with the new checks.
  - What it does: a column's type list has a fourth choice, "Formula". It opens a menu in the column's head where the author writes a formula with the columns' names, such as `Revenue - [Net cost]` or `Revenue / total(Revenue, Month) * 100`. The column fills with the results and follows every change of the data. A cell that has no result says why ("Division by 0", "Too large"); the other cells keep theirs.
  - Code: `src/spec/chart-formula.mjs` (reads and works out a formula; nothing in it is run as code), `formula` on a column in `src/spec/chart-source.mjs`, `setColumnFormula` and `keepFormulas` in `src/chart/chart-edit.mjs`, the menu in `src/chart/chart-editor-formula.tsx`. The server's digest of a chart (`server/managed/document-flatten.mjs`) has the results too. The format is described in `docs/chart-format.md`, "Computed columns".
  - Product call (chart track): only the formula is stored, never its results. Storing both was the other option; results beside a formula can disagree with the data after an edit of the file.
  - Product call (chart track): the set is numbers, columns, `+ - * /`, brackets, `total`, `average`, `running`, `previous`, `first` (each with an optional column to group by), `round`, `abs`, `min` and `max`. Conditions, text and dates are left out: the formula serves one explanation, not a spreadsheet. At most 10 computed columns, 200 characters each.
  - Product call (chart track): an empty cell gives an empty result, not 0. Totals, averages and running sums skip empty cells.
  - Product call (chart track): the formula replaces no control and adds no button; it is a choice in the type list, and its plate stands only on a computed column. Nothing changes until the formula works. Enter, a click elsewhere or on the plate applies it; Escape leaves it.
  - Product call (chart track): results cannot be typed over, and a pasted block skips them. A column a formula uses cannot be removed, or turned into text where the formula calculates with it; the message names the formula. Choosing "Number" keeps the results as plain values.
  - Product call (chart track): new data works the column out again when its columns are there, also when the file has a column of the same name. Otherwise the column goes, and the upload's report names it.
  - Found while driving the menu in Chromium and fixed: closing it by a click on its own plate lost what was typed.
  - Also fixed: an edit of a card chart dropped a column's `format`.
  - Proof: `scripts/tests/chart-formula.test.mjs` (18 tests) and the chart unit tests pass, 723 with the digest's. The menu was driven in Chromium through every way of opening and closing it. `chartEditWalk` has new checks for the refusal, the results, the cell without a result, a changed cell and the saved file.
- 2026-12-07: Milestone 2 closed. On 4f363a08b, `chartCreateWalk`, `chartPlaceWalk`, `chartEditWalk` and `chartStoryWalk` passed, 191 of 191 checks, among them the new ones for formats, unit and language.
  - Found in that walk's pictures and fixed: with several value columns, every value was written with the first column's unit ("Gain 7,00 EUR", although only "Cost" is in EUR).
  - Product call (chart track): each value is written with its own column's unit, and a column without a unit borrows none. The value axis and the mean of all series name a unit only when all value columns share it. Code: `seriesUnit` in `src/spec/chart-values.mjs`.
  - Proof: a test in `scripts/tests/chart-writing.test.mjs` that fails with the old rule (60 EUR instead of 60 %). 724 chart unit tests pass. The tooltip of columns and bars was read in Chromium. `chartEditWalk` has a new check for it, which has not run yet.
- 2026-12-07: Milestone 4 built: an MCP client changes a saved chart's data without sending the whole text. The milestone stays open until the MCP contract has its new version number, which is set when this item moves onto the main that holds DG-558.
  - What it does: the `chart` tool's `write` takes nine more operations: `setData`, `addRows`, `removeRow`, `setCell`, `addColumn`, `setColumn`, `removeColumn`, `setRole` and `setLanguage`. Each makes the editor's own edit, so comments, untouched lines and what the chart draws stay. `contract` answers the languages, the formats and the functions of a formula.
  - Code: `server/managed/chart-operations.mjs`, `server/managed/mcp/chart-tools.mjs`, `replaceDataKept` in `src/chart/chart-edit.mjs` (moved out of the upload, which uses it too). Described in `docs/managed-mcp.md` and the skill reference `mcp/skills/atlas/references/charts.md`.
  - Product call (chart track): a column is named by its key and a row by its number, as in the file. Over MCP a number column takes only a number or nothing; the text "1,250" is refused, because it can be read in two ways.
  - Product call (chart track): card charts take the data operations too. Roles, language and column formats are refused there with the reason: a card chart's measures name the columns and say how values are written.
  - Limits: rows, columns, formulas, characters of a cell, series and the size of the whole chart are each refused with the count and the limit, in the editor, in an upload and over MCP.
  - Proof: 11 new tests in `scripts/tests/chart-operations.test.mjs`, one of them over all card starters, and three in `scripts/tests/managed-mcp-chart.test.mjs`; the skill reference's data example is applied by a test. 746 chart unit tests and 169 tests of the MCP surface pass.
- 2026-12-07: Three faults in how charts are drawn, reported from real pictures, fixed on this stack. They belong to no milestone; no open item covered them.
  - The label of a reference line was crossed by a data line. On a line chart it now takes the first free place along the line, above or below it. Code: `referenceLabelPlace` in `src/chart/chart-sheet-model.mjs`.
  - Columns a third wide beside a large chart were low, with tilted raw dates ("2026-01"). They are now as tall as the chart beside them, with smaller margins, and bars write dates as dates ("Jan 2026") upright. A line chart's axis writes months and years the same way. A row of small charts only stays low.
  - The difference of two percents was written in percent ("+7 %"). The figures `change` and `largest-gain` now write percentage points ("+7 pp"), in the chart's language. Code: `differenceUnit` in `src/spec/chart-values.mjs`.
  - Limit: on a column chart the label of a reference line is the chart library's and can still lie over a bar.
  - Proof: seven tests in `chart-sheet-model`, `chart-combined`, `chart-writing` and `chart-values` fail with the old code and pass with the new. 750 chart unit tests pass. The charts were drawn in Chromium at several widths and looked at. The changed check in `chartEditWalk` has not run yet.
- 2026-12-07: A chart with very many rows no longer stalls its Data view, for readers and in the editor.
  - Measured in Chromium, development build: the reader's table of 5,000 rows and 46 columns took 5.2 s to open, now 0.3 s. The editor's grid of 5,000 rows and 5 columns took 5.3 s to open and 0.7 s for each typed character, now 0.6 s and 0.14 s.
  - Product call (chart track): pages of rows, not a list that grows on request. The grid would be slow again once it had grown, and row 4,900 would be many steps away. A page has 50 to 500 rows, fewer the more columns there are.
  - Product call (chart track): the pager (a list of pages and two arrows) stands under the table and stays in view. It replaces no control, because the other rows cannot be reached without it. A table that fits one page has none. Adding a row shows the page it is on; an upload starts at the first page.
  - Code: `rowPage` in `src/chart/chart-frame.mjs`, `src/chart/chart-row-pager.tsx`.
  - Limit: the browser's own search finds only the rows on the page shown.
  - Proof: three new tests in `scripts/tests/chart-data-table.test.mjs` fail when all rows are on one page. `chartEditWalk` has a new check with 600 rows, which has not run yet.
- 2026-12-07: Milestone 3 closed. On 32992bdbe `chartCreateWalk`, `chartEditWalk` and `chartStoryWalk` passed, among their checks the new ones for the formula, each value's own unit, months written as such and the 600 rows.
  - `chartPlaceWalk` failed there on one check, which looked for the date "Dec 26". The axis writes months as "Jan 2026" since the three drawing faults were fixed. The check now reads that wording, and it also fails when a panel has fewer than two dates to compare. The step passed alone afterwards, 25 of 25 checks.
  - Found in the walk's picture and fixed: in the editor a row of the table showed under the bar with the pages. A new check in `chartEditWalk` fails without the fix (a gap of 24 px); with it the step passed, 126 of 126 checks.
- 2026-12-07: Server side checked on this stack, before the move onto main. The database suites `managed-chart`, `managed-story-references` and `managed-story-manifest` passed (20 tests), and so did the MCP server's own test file, `managed-mcp` (113 tests).
  - Milestone 4 stays open: the MCP version number and its history entry come after the move, and the database suites run again there.
- 2026-12-07: The packaging test found three modules missing from the file lists of the images: `src/chart/chart-encoding.mjs` for the server, `src/spec/chart-language.mjs` and `src/spec/chart-values.mjs` for the operations image. Staging refuses an image with such a gap, so the build would have failed. The lists in `scripts/build-managed.mjs` now name them; `managed-packaging` passed 23 of 23 and `managed-shared-spec-staging` 16 of 16. No image was built.
- 2026-12-07: Found in a phone picture and fixed: in the small panels of a split chart the two dates ran into each other ("Jan 2026Jul 2026"). Since months are written by `sheetXTicks`, the second label was the middle of the year. A small panel now names its first and its last date, as its comment always said.
  - Proof: a new test in `chart-writing` fails without the fix; the 303 tests of the 26 files that use the chart sheet pass. In a real browser the new check of DG-560's offline page failed before and passes now.
- 2026-12-07: Milestone 4 closed. The item stands on the main that holds DG-558, as tool contract 4.50.0; the API contract keeps its number.
  - Proof on 40451f530e: the database suites `managed-chart`, `managed-story-references` and `managed-story-manifest` passed (20 tests), and so did `chartCreateWalk`, `chartPlaceWalk` and `chartEditWalk` on the hosted server (168 checks) and the test files of the MCP server, `managed-mcp` and `managed-mcp-surface` (123 tests). The 74 chosen unit test files passed (1240 tests) before main's last merges.
  - Not checked: touch, a real screen reader and an image build.
