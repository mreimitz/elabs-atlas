---
type: "Roadmap Item"
title: "Downloads of tables and workbooks"
description: "Tables, workbooks and documents with tables download as an interactive page, Excel, CSV or PDF from one plan, with what stays out named, Only for us columns and private answers kept from customers, recorded like other exports."
tags: ["roadmap", "DG-591"]
timestamp: "2026-12-31T13:14:58Z"
status: "active"
milestone: "R1-A"
depends_on: ["DG-588"]
mcp: "in-item"
---

# Downloads of tables and workbooks

## Goal

The Download window of the [downloads paper](/Research/RS-45-user-tables/outputs/2026-12-18-published-view-and-export.md): four formats, one plan, what stays out named, files as of a moment and never updated.

## Why it matters

People will take data to Excel and to customers anyway. A download that follows the same rules as publishing keeps private and internal data in Atlas and records who took what.

## Milestones

- [ ] `POST /tables/{id}/download-plan` and `/workbooks/{id}/download-plan` (contract, section 6.6) answer tables, columns, rows, what stays out and why, and the file name, decided for the caller
- [ ] Download window: formats Interactive page, Excel workbook, CSV (one table only), PDF; Columns as the view shows them or all; For people in our organization or a customer; the facts line; Download; previews of each format as in the prototype
- [ ] Interactive page: snapshot kind `table` beside diagram and chart snapshots (`src/viewer/`), 12 MB limit, search, sort, tabs, links inside the file, colour rules, totals; forms not included
- [ ] Excel: one sheet per table, real numbers and dates, links as names, several as "A; B", an About sheet with every column and how it is calculated; no formulas (owner decision 28)
- [ ] PDF: the view's columns; landscape when wider than portrait allows; header repeated; text never below 9 pt, columns left out instead and named; above 300 rows the document PDF asks: all, first 50, or leave out
- [ ] Customer: `internal` columns and everything worked out from them stay out; private answers stay out (`holds-private-answers` is never answered with a file)
- [ ] `createExportRecord` accepts kinds `table` and `workbook`, formats `html`, `xlsx`, `csv`, `pdf`, recorded before the file is handed over
- [ ] People let in may download unless the owner switches it off (`download_allowed`, decision 27)
- [ ] The colour rules of a table keep their colours in every format that can carry them (from DG-586)
- [ ] MCP `table download_plan` (the plan, never a file)

- [ ] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says; a fresh assistant session with only MCP and the served skill asks for a customer plan and reads which columns stay out, recorded in the item's log
## Assistant parity

What a person does in this item: Download as interactive page, Excel, CSV or PDF, for our organization or a customer; the owner's download switch.

| In the UI | Over MCP |
| --- | --- |
| See what a download holds | `table download_plan` and `workbook download_plan` (columns, rows, what stays out and why) |
| Get the file | Follows the owner's exclusion of the `exports` family (2026-11-12): no file over MCP unless the owner changes that decision |
| The download switch | `asset_access_set {downloadAllowed}`; `asset_access_get` answers it |

The operations planned for MCP: `planTableDownload`, `planWorkbookDownload`, `listTableDownloadRows`, `getDownloadSetting` and `setDownloadSetting`.

Skill: Adds downloads to `references/tables.md`, including why the file itself is not offered.

## Acceptance (pass/fail)

`planning/Research/RS-45-user-tables/outputs/prototype/checks/export.mjs` (7 steps) against the hosted build. Plus one test that builds all four files from one plan and compares their columns and rows; a customer download of the fixture contains no internal column in any format (file-content test).

## Mockups

- [Interactive page, links inside the file](/Research/RS-45-user-tables/outputs/mockups/download-01-interactive-page.jpg)
- [Excel with the About sheet](/Research/RS-45-user-tables/outputs/mockups/download-02-excel.jpg)
- [PDF, wide table in landscape](/Research/RS-45-user-tables/outputs/mockups/download-03-pdf.jpg)
- [For a customer: what stays out](/Research/RS-45-user-tables/outputs/mockups/download-04-for-a-customer.jpg)

## Test / gate

`pnpm gate`, walk step `tables-download`.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
