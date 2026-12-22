---
type: "Roadmap Item"
title: "Links, lookups, rollups and colour rules"
description: "Tables connect: Atlas offers to connect a column whose names are in another table, shows values from there, adds up in the other direction, allows several links in one cell, and colours rows by condition, never widening what anyone may see."
tags: ["roadmap", "DG-586"]
timestamp: "2026-12-22T16:36:09Z"
status: "done"
depends_on: ["DG-585", "DG-583"]
mcp: "in-item"
---

# Links, lookups, rollups and colour rules

## Goal

A text column whose names are in another table is offered for connection once. A connected column can show more from the other table, the other table can add up in return, one cell can hold several links, and up to five colour rules mark rows. A person never sees a value from a table they cannot open.

## Why it matters

Connected tables are where Atlas competes with Airtable and beats a spreadsheet ([Airtable check](/Research/RS-45-user-tables/outputs/2026-12-17-airtable-check.md)). The backend was measured ([links study](/Research/RS-45-user-tables/notes/2026-12-17-study-1-links.md)); the interaction was tested by simulated users (study 9).

## Milestones

- [x] Column types `link` (with `many`), `lookup`, `rollup` in the format, store (`table_links` index, rebuildable) and solver; values worked out when read; sorting and filtering by looked-up values in the database with the query settings of study 1
- [x] The offer: a text column where at least 80 % of the names match exactly one row of another table the person may open shows the connect icon in its header; the card says how many are found and which stay as text; "Don't ask again" is remembered per column and table
- [x] "Show from …" adds lookup columns with switches; "Add up" in the other table with the sentence builder (For each supplier, add up Days of its points, all of them / only Open) and the first row as proof
- [x] Several in one cell: the picker stays open and ticks; values become lists; rollups count a row once per link; typing "A; B" links both
- [x] Deleted rows: a link to a deleted row shows its name as text with "deleted"; undo brings it back
- [x] Colour rules: up to 5, first match wins, four meanings from the theme (`--tone-attention`, `--tone-watch`, `--tone-good`, `--tone-note`) plus a palette of the theme's categorical chart colours (`--chart-1` onward, as many as the theme defines, at most 8), each mixed opaque on the card colour and stored by name, never as a colour value; text stays readable at 4.5:1 in light, dark and a second brand theme; no free colour picker (owner decision 36, 2026-12-18); row or cell, dates with "today" and "in 7 days"; the MCP `table define` operation `setColours` moved here from DG-585 (lead call LC-T3)
- [x] Rights: a lookup, rollup, formula or link name from a table the reader cannot open is absent for that reader (`hiddenColumns`); a circle across tables is refused (`circle`) with the path named
- [x] MCP `table query` (filter, group, add up over links, conditions on results, in the database) and `describe` names links and their gaps

- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says. The fresh assistant session with only MCP and the served skill (connects Orders to Suppliers, shows Day rate, adds up Days per supplier with the proof value, and colours overdue rows) needs a live hosted server and moved to pilot acceptance, [DG-456](../../DG-456-pilot-acceptance/item.md)

## Scope

In: everything above for tables in folders, workbooks and documents. Out: formulas across tables except through links (decided out), connections to rows of other workspaces.

## Interaction specification

- The connect icon sits in the header of the offered column; clicking opens the card: "Connect Supplier to Suppliers? You can then show more about each one, such as Phone or Day rate. 9 of 10 names are in Suppliers. “Brightlne” stays as text." Buttons: Don't ask again, Connect.
- After connecting, a name that is not found keeps its text with a question-mark icon "Not in Suppliers"; picking a row from the list fixes it.
- "Show from Suppliers" is a popover of switches, one per column of the other table; a new column appears to the right and scrolls into view.
- A rollup header shows the sum icon; its tooltip says "Days is added up from Rollout readiness".
- Several links: chips in the cell, the picker with ticks; a list of numbers shows "1,450, 1,100".
- Colour: tool "Colour" in the bar, popover "Colour rows that need it": When [column] [condition] [value], colour [meaning] [the row / the cell], Else when …; Rule button; at most 5.

## Assistant parity

What a person does in this item: The connect offer, connect, don't ask again, show from another table, add up, several links in one cell, colour rules.

| In the UI | Over MCP |
| --- | --- |
| See the connect offer | `table describe` answers `offers` (column, other table, names found, names left as text) |
| Connect, or don't ask again | `table define setColumn {type: "link", table, many}`; `define dismissOffer` |
| Show from another table | `table define addColumn {type: "lookup", via, column}` |
| Add up in the other table | `table define addColumn {type: "rollup", …}` with `dryRun` answering the first row's value, as the card's proof line |
| Several links in one cell | `table write` takes a list of row ids or names (`"Alder & Co; Delta Works"`) |
| Colour rules | `table define setColours` (up to 5 rules, tones or `chart-1` to `chart-8`) |
| Ask across tables | `table query` |

Skill: Adds connecting tables, lookups, add-ups and colours to `references/tables.md`.

## Acceptance (pass/fail)

The prototype checks pass against the hosted build: `planning/Research/RS-45-user-tables/outputs/prototype/checks/link.mjs` (25 steps), `planning/Research/RS-45-user-tables/outputs/prototype/checks/calc.mjs` (4), the link steps of `planning/Research/RS-45-user-tables/outputs/prototype/checks/breakit.mjs` ("change a column to another table: no white page", "delete a column that another list adds up"), and `planning/Research/RS-45-user-tables/outputs/prototype/checks/red.mjs` "P4 circle is refused and named" (moved from DG-585, owner decision 2026-12-19). Plus:

- At 100,000 rows, a page of 100 rows two links deep under 20 ms; at 1,000,000 a sort by a looked-up value under 2 s (or the large-table path of DG-584).
- A person who may open Rollout readiness but not Suppliers sees no Phone column and no supplier names except as typed text; the server answer contains no such value (test reads the raw response).
- Two people saving a circle at the same moment: one is refused (common lock of study 1).

## MCP slice

`table query`; `describe` lists links, their target tables (only those the caller may read) and unmatched names.

## Mockups

- [The offer to connect](/Research/RS-45-user-tables/outputs/mockups/links-01-offer-to-connect.jpg)
- [Show more from the other table](/Research/RS-45-user-tables/outputs/mockups/links-02-show-from-other-table.jpg)
- [Add up in the other direction](/Research/RS-45-user-tables/outputs/mockups/links-03-add-up.jpg)
- [Several suppliers in one cell](/Research/RS-45-user-tables/outputs/mockups/links-04-several-in-one-cell.jpg)
- [A colour rule](/Research/RS-45-user-tables/outputs/mockups/colour-01-rule.jpg)
- [Overdue rows coloured](/Research/RS-45-user-tables/outputs/mockups/colour-02-overdue-rows.jpg)

## Test / gate

`pnpm gate`, `pnpm gate --db` (links suite), walk step `tablesLinksWalk`.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
