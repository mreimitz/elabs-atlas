---
type: "Roadmap Item"
title: "Table editor"
description: "The page where people work in a table: edit in place like a spreadsheet, views, filter, sort, group, board, the opened row, undo of one's own changes, phone layout, all in the Atlas theme on the elabs grid."
tags: ["roadmap", "DG-585"]
timestamp: "2026-12-22T11:00:00Z"
status: "active"
depends_on: ["DG-584", "DG-583"]
mcp: "in-item"
---

# Table editor

## Goal

A person opens a table and works in it without an edit mode: click, type, paste, fill down, tick rows, open a row, switch views. Everything is drawn with the elabs components and follows the theme in light, dark and every brand.

## Why it matters

The editor decides whether people leave Excel for Atlas. Five simulated testers and a design review shaped the prototype's behaviour ([study 8](/Research/RS-45-user-tables/notes/2026-12-17-study-8-design.md), [study 9](/Research/RS-45-user-tables/notes/2026-12-17-study-9-break-it.md)); this item builds that behaviour on the real store.

## Milestones

- [x] The grid on the elabs `DataGrid` (`@elabs-ai/components-data` 6.1.0) has the options of decision 10: tick boxes per row; a drag grip for columns, and for rows in a plain list (not sorted, not grouped) of up to 80 rows; resize without covering narrow headers, each width kept per person until "Save for everyone"; no render loop when `data` changes identity. Keyboard fill down and paste stand in for the drag fill handle, which waits for the grid library and is not built here (lead decision 2026-12-20; the follow-up is named in the log)
- [x] Table page at `/tables/{id}`: title, views as tabs, one bar with the views left and Find, Filter and View options (sort, group, columns, row height) right, the grid, and a footer with the row count, the totals and the person's own look ([page concept](/Research/RS-45-user-tables/outputs/2026-12-22-sheet-concept.md), 2026-12-22; colour is DG-586)
- [x] Cell editing by type, keyboard model and paste of the specification below, writing through the rows API of DG-584 with `version`
- [x] Views: grid and board; filter, sort and group are the person's own until "Save for everyone"; a row being worked in stays in place until the person leaves it, then the bar says where it went
- [x] The opened row slides over the grid (decision 9): every field, its last changes, previous and next
- [x] Restore from the screen (from DG-594, whose API and MCP shipped): restore a cell or a row to one of its changes from the opened row, and the table to a moment within 90 days, each shown first as the list of what changes (the `dryRun` answer) before anything is written
- [x] Column card: add, edit, type change with the list of what stops, delete with "Hide it instead"; formula card with the first row's result (DG-583)
- [x] Undo and redo of the person's own changes only; a cell someone else changed since stays theirs and the message says so
- [x] Phone: rows as a list, one tap opens the row; 44 px targets
- [x] The column menu item "Only for us" (marks `internal`, owner decision 29) with its eye icon in the header
- [x] MCP `table` verb `define` with operations (add, set, remove and hide column; add, set and remove view), as the chart tool's operations; colour rules (`setColours`) moved to DG-586 (lead call LC-T3)

- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says. The fresh assistant session with only MCP and the served skill (a board view grouped by Status, a new column marked "Only for us", a filtered view saved for everyone) needs a live hosted server and moved to pilot acceptance, DG-456 (lead decision 2026-12-20)
## Scope

In: the table page for tables in folders and in workbooks; the table as shown in a document when opened. Out: links and their cards (DG-586), workbooks strip and map (DG-587), presence and others' changes (DG-589), publish dialog (DG-588), forms view (DG-590), download window (DG-591).

## Interaction specification

| Action | Result |
| --- | --- |
| Click a cell | Selects it. Typing replaces the value; Enter opens the editor; Tab and Shift+Tab move; arrows move; Escape leaves |
| Type in a choice or person cell | Opens the picker filtered by what was typed; Enter takes the first; a new word in a choice cell offers "Add" |
| Shift+arrows, drag | Selects a range; the sum of the numbers shows at the bottom |
| Ctrl+D | Fills down from the first selected row; one undo step |
| Delete on a range | Clears it; one undo step; "4 cells cleared" with Undo |
| Paste | A grid of cells from the clipboard; one value into a selected range fills it; values that do not fit stay as typed and marked; "12 cells pasted, 1 marked" |
| Space on a row, or the open icon | Opens the row |
| Tick boxes | Ticking rows and then changing one cell changes the same cell in all ticked rows (decision 10); the bar offers the same |
| New row line | Typing in it creates the row; clicking away keeps it |
| Ctrl+Z, Ctrl+Y | The person's own changes only |

**Words.** Use the prototype's words: "Only you see this" for a view changed but not saved, "Save for everyone", "Moved out of “Still open”" with Show, "No rows yet. Type below, or paste from a spreadsheet." Never "relation", "lookup", "rollup", "field".

**Visual states.** Empty table; table with marked values (question-mark icon with the reason as tooltip); read-only for a reader (no new-row line, no column menu items that change); a saving indicator "Saving" then "Saved"; offline refusal shown as a toast that keeps the typed value.

## Assistant parity

What a person does in this item: Views (add, rename, delete, save for everyone), filter, sort, group, hidden columns, board; columns (add, edit, change type, delete, hide, "Only for us"); undo of one's own changes.

| In the UI | Over MCP |
| --- | --- |
| Add, rename, delete a view; board view | `table define` operations `addView`, `setView`, `removeView` (`kind: grid | board`) |
| Filter, sort, group, hide for oneself | `table read` takes `filter`, `sort`, `group`, `hidden` for the call, and `query` takes `view`, `filter` and `groupBy` (a count or a sum has no order and no columns to hide, lead decision 2026-12-20); the person's own look stays kept in their browser (owner answer "just them, until shared"), so no personal view is stored over MCP |
| Save a view for everyone | `table define setView {forEveryone: true}` |
| Add, edit, delete, hide a column | `table define` `addColumn`, `setColumn`, `removeColumn`, `hideColumn`; a type change with `dryRun` answers what stops working, as the card lists it |
| "Only for us" | `table define setColumn {internal: true}` |
| Undo one's own change | `table restore` of one's own change (DG-594); until then `write` with the old value |
| Not offered (UI only) | Column width, density, row height, scroll: browser only, said in the served skill's `references/tables.md`; no `x-managed-mcp.exclusions` family, because the contract lists a family only with operations (orchestrator 2026-12-20) |

Skill: Extends `references/tables.md` with views and columns, and the `define` operations in `references/tools.md`.

## Acceptance (pass/fail)

The prototype's editor checks pass against the hosted build, adapted to its selectors. Only the steps that belong to the editor count here; steps that need links, workbooks, publishing, forms or tables in other assets moved to those items' acceptance (owner decision 2026-12-19, see the log):

- `planning/Research/RS-45-user-tables/outputs/prototype/checks/edtest.mjs`: 21 of 23 steps, all except "connections follow an edit" (DG-593) and "form adds a row" (DG-590). Two of them read as decided (orchestrator, 2026-12-20; see the log's acceptance map): "deleting a used column names what stops" names the formulas and views that use the column here, and charts are named with "connections follow an edit" in DG-593; "nothing but undo brings the start back" reads as lead call 2b: the keys undo cell and row edits, and column and view changes go back through the toast's Undo, a restore of the revision before. "Add three rows by typing" reads "a typed new row starts empty apart from the filtered value (an "is" filter)": columns have no default value (decision 2026-12-20).
- `planning/Research/RS-45-user-tables/outputs/prototype/checks/red.mjs`: the 5 editor steps "P7 a cell with a line break stays one cell", "P8 values without a column are counted", "P9 values with two readings are marked, not guessed" (closed by decision 2026-12-20: "1.234" is read as a number, as built; see the log), "40 rows: heads and add line stay" and "round 2: escape from the column menu keeps the place". "P4 circle is refused and named" moved to DG-586; the other 14 steps need publishing and moved to DG-588.
- `planning/Research/RS-45-user-tables/outputs/prototype/checks/breakit.mjs`: the 6 editor steps "number to text warns first", "editing a second column does not take over the first form", "tick three rows, change one: all change; also from the bar", "keyboard: fill down, clear and paste one value in choice columns", "typed new row survives clicking away; undo works from the new line" and "corner square goes when its row is filtered away". The link steps belong to DG-586, "undo in another table says where" to DG-587, the publishing steps to DG-588, the form step to DG-590, "a renamed choice carries through: sums, views, chart" and "drag a table onto the document in the tree" to DG-593.
- `planning/Research/RS-45-user-tables/outputs/prototype/checks/new.mjs`: the 12 table steps 1–11 and 15 ("colleague: no checks, no grips, no fill handle"). Steps 7 and 8, the row grip and "no grip while sorted", are proved by the row grip's walk steps W130 to W139 (branch `wp/DG-585-rowmove`; decision 2026-12-20). Step 11's "the date reads like the grid" means the same day in the prototype's form: "14 Jan" in the grid, with its year when the day is more than 200 days away, and "14 Jan 2027" in the opened row; what is typed, copied and stored stays 2027-01-14 (2026-12-22, replacing the decision of 2026-12-20). The two fill-handle steps wait for the grid library's fill handle and are not part of this item (lead decision 2026-12-20, the first milestone); fill down by keyboard and paste is checked by the `breakit.mjs` step above.

Plus:

- A reader through a single-asset grant sees no editing affordance and every write attempt is refused by the server.
- Light, dark and a second brand theme are captured and checked against the theme (no hard-coded colour, as the RS-44 rule requires).
- At 100,000 rows the grid scrolls at 60 frames a second with rows fetched in pages, measured in a night run by `scripts/table-scroll-measure.mjs` (decision 2026-12-20, replacing the earlier move); a reading on the owner's reference machine stays with pilot acceptance, DG-456.
- A column removed in one save and added again in a later save gets a new key, never the removed column's key, so cells kept for the removed column never reappear under it (left open by DG-584, see its log).

## MCP slice

`table define` with operations; refused for readers; `dryRun` answers the new definition and what would stop.

## Mockups

- [Edit in place: a choice cell open](/Research/RS-45-user-tables/outputs/mockups/editor-01-edit-in-place.jpg)
- [Phone: rows as a list](/Research/RS-45-user-tables/outputs/mockups/editor-02-phone.jpg)
- [Dark theme](/Research/RS-45-user-tables/outputs/mockups/editor-03-dark.jpg)
- [The grid with a colour rule (rule itself in DG-586)](/Research/RS-45-user-tables/outputs/mockups/colour-02-overdue-rows.jpg)

## Test / gate

`pnpm gate`; the browser walk steps for tables (`--walk -- --only tableEditorWalk`, new).

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
