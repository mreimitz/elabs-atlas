---
type: "Roadmap"
title: "User tables: delivery order, dependencies, mockups and the prototype"
description: "Delivery order of DG-583 to DG-596 after DG-582 (one formula language for all assets, formula columns, row store and table kind, editor, links and colour, workbooks and Create, publishing, live changes, forms and polls, downloads, Excel import, tables in other assets, history and erasure, launch acceptance), with the mockup index, how to use the prototype and its checks, and the decisions still open."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "planned"
---

# User tables

**Place in the order (owner decisions 2027-01-01):** Round 1, lane A. The four started items first, DG-595 last. See the [implementation plan](2027-01-01-implementation-plan.md).

The owner asked on 2026-12-17 for tables people keep themselves, first-class and connected to every asset, and on 2026-12-18 for the roadmap items, with every mockup attached and specifications clear enough for coding agents. Nothing here is shipped; every item is `planned`.

Research: [RS-45](../../Research/RS-45-user-tables/topic.md), above all the [draft contract](../../Research/RS-45-user-tables/outputs/2026-12-18-contract.md), with its [schema](../../Research/RS-45-user-tables/outputs/2026-12-18-table-format.schema.json) and [fixture check](../../Research/RS-45-user-tables/outputs/2026-12-18-contract-check.mjs) (15 of 15 pass).

## Delivery order

| Level | Item | Needs | What it delivers | MCP |
| --- | --- | --- | --- | --- |
| 0 | [DG-582](../completed/DG-582-sharing-changes-turn-under-load/item.md) Sharing changes under load | none | Sharing changes succeed under steady saves | n/a |
| 0 | [DG-596](../completed/DG-596-formula-language/item.md) One formula language | none | Excel syntax and one engine for charts, documents, stories and whiteboards; chart formulas converted | in-item |
| 1 | [DG-584](../completed/DG-584-table-row-store/item.md) Row store and table kind | DG-582 | Kind `table`, row store, rows API, rights, measured at one million rows | in-item |
| 2 | [DG-583](../completed/DG-583-table-formula-module/item.md) Formula columns in tables | DG-596, DG-584 | Formula columns, lists from links, sorting and filtering by them in the database | in-item |
| 2 | [DG-594](../completed/DG-594-table-history-and-erasure/item.md) History, restore, erasure | DG-584 | 90-day history, restore, erasure after G-RETENTION | in-item |
| 3 | [DG-585](../completed/DG-585-table-editor/item.md) Table editor | DG-584, DG-583 | Edit in place, views, opened row, undo, phone, elabs grid options | in-item |
| 4 | [DG-586](../completed/DG-586-table-links-and-colour/item.md) Links, lookups, rollups, colour | DG-585, DG-583 | Connected tables, several links, colour rules | in-item |
| 4 | [DG-589](../completed/DG-589-table-live-changes/item.md) Live changes and presence | DG-585 | Others' changes, who is here, clash, Shared folder roles | n/a |
| 5 | [DG-587](../completed/DG-587-table-workbooks-and-create/item.md) Workbooks, templates, Create | DG-586 | Workbook kind, map, shared choices, Create window type Table, templates | in-item |
| 6 | [DG-588](../completed/DG-588-table-publishing/item.md) Publishing | DG-587 | Move or fixed copy, one question always, workbook as one | in-item |
| 6 | [DG-592](../DG-592-table-excel-import/item.md) Excel import | DG-587, DG-583 | Any-shape Excel into workbooks, compared with the file | in-item |
| 7 | [DG-590](../DG-590-table-forms-and-polls/item.md) Forms and polls | DG-588 | Form kind, answers, totals, hidden names | in-item |
| 7 | [DG-591](../DG-591-table-downloads/item.md) Downloads | DG-588 | Page, Excel, CSV, PDF from one plan | in-item |
| 7 | [DG-593](../DG-593-table-in-other-assets/item.md) Tables in other assets | DG-588 | Documents, stories, whiteboards, calculations reading tables; every chart reads a table, existing charts moved | in-item |
| 8 | [DG-595](../DG-595-table-launch-acceptance/item.md) Launch acceptance | DG-589, DG-590, DG-591, DG-592, DG-593, DG-594 | Five-person test, integrated proof, targets at one million rows | n/a |

```text
DG-582 -> DG-584 -+-> DG-583 -> DG-585 -+-> DG-586 -> DG-587 -+-> DG-588 -+-> DG-590 --+
DG-596 -----------|-> DG-583            |                     +-> DG-592   +-> DG-591 --+
                  |                     +-> DG-589 ------------------------------------+-> DG-595
                  +-> DG-594 -------------------------------------------------------------+
                                                                         DG-593 ---------+
```

DG-582 and DG-596 start together; DG-596 also delivers on its own (charts, documents, stories, whiteboards) before any table exists. After DG-585, DG-586 and DG-589 run in parallel; DG-594 can run from DG-584 on. After DG-588, DG-590, DG-591 and DG-593 run in parallel.

## Why this order

- **DG-582 first** (owner decision 2026-12-17): row edits would otherwise starve sharing changes, measured at 20 edits a second.
- **The store before any screen**: the one-million-row decision (41, owner 2026-12-18) is measured in DG-584 before anything builds on it; if the shared store misses the targets, the large-table path is built there.
- **The formula language first** (owner decisions 34 revised, 47 to 49, 2026-12-18): one Excel-syntax language for every asset, chosen by a measured spike; formula columns, links, Excel import and calculations in documents all build on it.
- **Publishing before forms, downloads and other assets**: all three depend on the same rules for what may leave the owner.

## Mockups

43 pictures from the working prototype, 1440 px wide, in [the mockup folder](../../Research/RS-45-user-tables/outputs/mockups/index.md). Each item links the ones it needs. The names say the area: `editor-`, `links-`, `colour-`, `formula-`, `create-`, `workbook-`, `publish-`, `live-`, `forms-`, `download-`, `import-`, `docs-`.

## The prototype

- **Open it**: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. The square with the initials at the bottom left switches between Bea Novak (owner) and Eva Brandt (a colleague without rights). Reload to start fresh.
- **Its source** (`prototype/src/`): React on the elabs components; all data in the browser. It specifies behaviour and words, not code: `model.mjs` (solver, formulas, parsing), `editor.jsx` (app, tables, publishing), `parts.jsx` (cells, pickers, column card), `books.jsx` (Create window, workbook strip and map), `templates.mjs`, `forms.jsx`, `exports.jsx`, `imports.jsx` (the `budget-2027.xlsx` sample, already read), `team.jsx` (two simulated colleagues), `colour.jsx`, `merge.mjs` (undo of one's own changes).
- **Its checks** (`prototype/checks/`): 156 Chromium steps in eleven files, all passing on 2026-12-18. Each file is a list of named scenarios; the items say which apply. They expect the build at `/home/claude/v3/dist-editor/editor.html`; for the hosted build, keep the scenario and change the selectors.

## Decisions

All decisions are taken: 1 to 25 in the [one concept](../../Research/RS-45-user-tables/outputs/2026-12-17-one-concept.md), section 11, and 26 to 46 on 2026-12-18 ([contract](../../Research/RS-45-user-tables/outputs/2026-12-18-contract.md), section 13). The items quote the ones they rest on. Five differ from the first recommendation and changed items:

| # | Owner's decision | Changed in |
| --- | --- | --- |
| 32 | Who is here shows in the top right as on every other asset; which cell someone is in comes later with real-time collaboration | DG-589 |
| 36 | A palette of the theme's chart colours beside the four meanings; no free colours | DG-586, DG-592 |
| 43 | Whiteboards in version one, with documents and stories | DG-593 |
| 44 | Every chart's own rows move into a table automatically, existing charts included | DG-593 |
| 34, 47 to 49 | One formula language with Excel's syntax and functions on an open-source library; `{Column}`; chart formulas converted; documents, stories and whiteboards included | DG-596 (new), DG-583, DG-592, DG-593 |

## Assistants

Owner rule, restated 2026-12-18: an agent can do over MCP everything a person can do in the UI. No separate MCP item: each item carries a section "Assistant parity" (UI action → MCP verb), the served skill references it updates, and a check by a fresh assistant with only MCP and the skill. DG-595 repeats the whole script as an assistant and runs the DG-330 coverage check.

## Risks

| Risk | Where it is handled |
| --- | --- |
| One million rows are slower than the targets in the shared store | DG-584, measurement first, large-table path |
| A value from a closed table reaches someone | Raw-response tests in DG-584, DG-586, DG-588, DG-590, each failing when its check is removed |
| The elabs grid cannot take the options in time | DG-585, through `/update-brand-ui`; the editor waits for it |
| G-RETENTION is not decided | DG-594 moved erasure to [DG-615](../completed/DG-615-table-erasure/item.md); the rest shipped |
| People do not find the publish step | DG-595 five-person test, task thresholds |
| The chosen formula library misses the conformance or speed criteria | DG-596 M1: measured spike first, fallback named |
| Converting chart formulas changes a result (Excel treats an empty cell as 0) | DG-596 M4: wrapping where today's data has empties, proof on a production copy |
| Moving every chart's rows into tables changes a chart's picture | DG-593: resumable job, published revisions untouched, same-picture proof on a production copy before it runs |
