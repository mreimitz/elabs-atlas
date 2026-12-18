---
type: "Research Output"
title: "User tables: importing Excel workbooks of any shape"
description: "How an Excel file becomes a workbook: Atlas reads every sheet, finds tables, totals, summaries and lookups, translates formulas, compares its results with the file, and creates nothing before the person agrees."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T03:00:00Z"
status: "review"
---

# User tables: importing Excel workbooks of any shape

The owner asked on 2026-12-18 how Atlas imports Excel files of any complexity into workbooks. Proposal; the prototype shows it with one prepared file.

## 1. What Atlas has today

- **Import a file** (DG-388) turns a PDF, Word, PowerPoint or Excel file into a Markdown document through the deployment's convert service. An Excel file becomes text with tables in it; formulas, lists and connections are lost. The uploaded file is kept beside the draft.
- **Charts** read the sheets of an `.xlsx` in the browser without any library (`src/chart/chart-xlsx.mjs`, DG-559): saved values only, merged cells and formula errors counted.
- The **Create window** of the prototype reads a pasted list, a CSV file, and a simple two-sheet file.

## 2. The rule

**Read everything, create nothing until the person agrees, drop nothing in silence.** The import window shows what Atlas found on every sheet, what it will make, what it translated and what it could not. The file itself is kept beside the workbook, as file imports do today.

## 3. What Atlas looks for

| In the file | In Atlas |
| --- | --- |
| An Excel table, or a block with a header row, anywhere on a sheet | A table |
| Title rows, merged titles, notes above or below | The workbook's name, a table's description |
| Several blocks on one sheet, separated by empty rows or columns | Several tables |
| A totals row (`SUBTOTAL`, `SUM` over the column, a word like "Total") | Sums at the bottom, not a row |
| A sheet where every number adds up another sheet (`SUMIFS`, a pivot table) | An "Add up" column in the table it describes, or a chart; not a table |
| `XLOOKUP`, `VLOOKUP`, `INDEX/MATCH` into another sheet | A connection, and the looked-up column "shown from" there |
| A formula within a row (`=D5-E5`, `IF`, dates, text) | An Atlas formula, in the language of the links-and-formulas paper |
| A drop-down list (data validation) | A choice column with those choices; a hidden sheet that only feeds lists becomes nothing else |
| Conditional formatting | A colour rule, where it fits the four meanings |
| A chart sheet or a chart | An Atlas chart that reads the table |
| Hidden columns, comments | Hidden in the view; notes on the row |

## 4. What stays out

Macros (Atlas never runs code from a file), links to other files and addresses built from text (`INDIRECT`, `OFFSET`), whose values are kept as typed and marked, print layout, and anything else the window lists. Nothing is left out without a line saying what and why.

## 5. Checked against the file

Atlas works the new workbook out once more and compares every calculated cell with the value Excel saved. The sample shows why this matters: 13 of 16 cells match, and the window names the three that do not, with one cause. A misspelled supplier was never found by Excel's lookup either; Excel took its rate from another file. Without the comparison nobody would notice that the budget changes.

## 6. Values that do not fit

As everywhere in the concept: "tbc" in a number column stays as typed and is marked, a name that is not in the connected table stays as text and is marked, and the counts are in the footer.

## 7. Importing again

A second import of a file that was imported before offers **"Update Budget 2027"**: rows are matched by the first column (or by a hidden Atlas id column in a file Atlas downloaded), changed cells are shown before anything is written, and rows only in Atlas stay. This is not in the prototype.

## 8. Where the reading runs

Values and formulas can be read in the browser, extending the chart reader, so a file never has to leave the person's machine to be previewed. Formula text, styles, validation and conditional formatting are parts of the same SpreadsheetML that reader opens today. The convert service stays for turning a file into a document. A server-side reader is needed only for files over the browser's comfortable size; limits follow the file import (16 MiB).

## 9. Built in the prototype

"From a spreadsheet" in the Create window offers a prepared `budget-2027.xlsx` with six sheets: an Excel table under a merged title with a totals row, a plain list, two tables side by side, a summary of sums, a hidden sheet of choices, and a chart sheet. The window shows each sheet with its regions marked, every formula with its translation, the comparison with the file, and what stays out. Create makes a connected workbook of four tables that calculates like the file. Reading a real `.xlsx` beyond values is simulated. Three steps checked in Chromium.

## 10. Decisions

Decisions 37 to 40 were taken by the owner on 2026-12-18, as recommended.

| # | Question | Decision or recommendation |
| --- | --- | --- |
| 37 | Excel into a workbook, beside the document import | Yes; the Create window asks "a workbook" or "a document" |
| 38 | Compare results with the file before creating | Yes, always shown |
| 39 | Formulas Atlas cannot translate | Decided 2026-12-18: Kept as values, marked, listed |
| 40 | Importing the same file again | Update the workbook after showing the changes, not in version one |

# Citations

- [Platform contract](../../../../docs/managed-platform-contract.md), "File import (DG-388)"
- [Hosted MCP](../../../../docs/managed-mcp.md), "File imports"
- [Links, formulas and colour](2026-12-18-links-formulas-colour.md)
- [Create window, templates and workbooks](2026-12-17-create-templates-workbooks.md)
