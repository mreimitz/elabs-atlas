---
type: "Research Output"
title: "User tables: the published view and downloads"
description: "How tables, workbooks and documents with tables leave Atlas: an interactive page, Excel, CSV and PDF, one rule for what goes in, what stays out for customers, and who may download."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T03:00:00Z"
status: "review"
---

# User tables: the published view and downloads

Proposal. Everything described as "built" exists in the prototype only.

## 1. What Atlas has today

- A diagram downloads as YAML, SVG, PNG or an interactive page; a chart as PNG, SVG, an interactive page or PDF; a document as PDF or Markdown, for the organization or for a customer; a story only as PDF ([platform contract](../../../../docs/managed-platform-contract.md), "Browser export materialization" and "Export records").
- Every download asks the person to agree that the file leaves Atlas's control (`acknowledgeUngoverned`), and Atlas records it. Only operators read the records.
- A document for a customer leaves out every internal part. Diagrams know `audience: internal` for zones and nodes.
- A chart's data can already be downloaded as CSV from the chart itself; that is not recorded.

## 2. The rule

**One plan decides what a file holds, and every format follows it.** The page, the Excel file, the CSV and the PDF get the same columns, rows and words. What the plan leaves out is named in the window before the download, and never left out in silence.

A file is always **as of** the moment it was made and says so on its first line. It is never updated. Live data stays in Atlas.

## 3. The formats

| Format | For | What it holds |
| --- | --- | --- |
| Interactive page | Reading without Atlas | One file. Search, sort and the tabs of a workbook work; a connected name opens its row when that table is in the file, and is plain text when it is not. Colour rules show. Nothing can be changed. Forms are not in it: answers are sent in Atlas only |
| Excel | Working on with Excel | One sheet per table, values as they are, numbers and dates as real numbers and dates, connected names as text, several links as "A; B". A last sheet, "About", says for every column what it holds and how it is calculated |
| CSV | Other programs | One table. Offered only for one table |
| PDF | Printing, sending | The view's columns. A wide table turns to landscape; the header repeats on every page; text never shrinks below a readable size, columns are left out instead, and named |

A document with tables keeps its existing PDF and Markdown downloads. A table in it is drawn as the document shows it. Above a few hundred rows the PDF asks once: all rows, the first 50 with "and 250 more in Atlas", or leave the table out.

## 4. What stays out

- **Columns only the owner sees** (left out at publishing), and everything worked out from them.
- **For a customer:** columns marked **"Only for us"** (new, in the column menu, the table counterpart of `audience: internal`), everything worked out from them, and every answer that was sent only to the owner.
- **Columns hidden in the view**, unless the person chooses "All columns".
- **Rows the person cannot open** never reach a file, because the plan is made from what this person reads.

## 5. Who may download

- The owner, always.
- People let into a table or workbook, unless the owner switches off "People let in may download a copy".
- Everyone who can open it in Public.
- Someone who only fills in a form: never, because they cannot open the table.

## 6. Built in the prototype

The Download window for a table, a workbook and a document: the four formats with a live preview of each, columns as the view shows them or all, "for people in our organization" or "for a customer", what stays out and why, "Only for us" in the column menu, and the switch in "Who can open it". Seven steps checked in Chromium. No file is written: the window shows what would be in it.

## 7. Not decided, not built

- Real files. The interactive page needs a table snapshot next to the existing diagram and chart snapshots (12 MB limit today).
- A row limit for the page.
- Excel formulas instead of values (see the Excel import paper: the same translation backwards).
- Whether downloads by people let in are recorded like the owner's.

## 8. Decisions

All decisions here were taken by the owner on 2026-12-18, as recommended.

| # | Question | Decision or recommendation |
| --- | --- | --- |
| 26 | What goes into a file? | Decided 2026-12-18: One plan for every format; what stays out is named |
| 27 | May people let in download? | Yes, unless the owner switches it off |
| 28 | Excel with values or with formulas? | Decided 2026-12-18: Values and an About sheet |
| 29 | "Only for us" columns | Decided 2026-12-18: Yes, the table counterpart of internal parts |

# Citations

- [Platform contract](../../../../docs/managed-platform-contract.md)
- [Forms and polls](2026-12-17-forms-and-polls.md)
- [One concept](2026-12-17-one-concept.md)
