---
type: "Roadmap Item"
title: "Workbooks, templates and the Create window"
description: "Several tables become one workbook with tabs, a map of how they connect and shared choices; the Create window gets Table as its sixth type with six templates, your own templates, and a start that is empty unless people ask for examples."
tags: ["roadmap", "DG-587"]
timestamp: "2026-12-22T21:22:04Z"
status: "done"
depends_on: ["DG-586"]
mcp: "in-item"
---

# Workbooks, templates and the Create window

## Goal

Tables are created from the existing Create window (RS-43, DG-580) as the sixth type. Several tables that belong together live in a workbook: one asset with the tables as tabs at the bottom, a first tab that shows how they connect, and choices shared across them. Templates start people off: six from Atlas and their own.

## Why it matters

Decided on 2026-12-17 (decisions 17 to 20): the workbook is the package for people who work in the data, beside tables in documents for readers. The Create window is how every Atlas asset starts.

## Milestones

- [x] Kind `workbook` (format of the contract, section 3.2) with owned tables through `parent_document_id` (migration extends `document_parent_shape` and `check_document_parent()` to `table` under `workbook`, `doc`, `story`, `whiteboard`) and `documents.position`
- [x] Create window: type Table in `src/home/create/type-list.tsx`; groups Blank table, From a spreadsheet, One table (Task list, Risk register, Decision log), Several that work together (Suppliers and orders, Project plan, Application landscape), Your templates; the preview is the real result; Rows: Empty (default) or Examples, with the example rows shown faded and "Example rows. Your table starts empty."
- [x] Several tables: the preview shows the map; tabs below it show each table; Tables: All 3 or 2 of 3 to leave one out; a left-out table's links become text
- [x] Workbook page: tab strip at the bottom (map icon, tables, plus); tab menu: rename, let it stand alone, move to Trash (names stay as text where linked, with Undo); a table standing alone grows into a workbook by "Add a table beside it"
- [x] Map page: one sentence "What is this workbook for?", tables as cards with their columns, connections drawn and written as sentences, names not found counted; dragging a text column onto a table connects them
- [x] Shared choice lists (`lists` in the workbook): renaming a choice renames it in every table, row, filter and colour rule in one transaction
- [x] Save as a template: without rows (default) or with rows as examples; only me or everyone after a review (decision 18); a template never links back
- [x] The same tab strip and map appear in a document that holds two or more tables
- [x] MCP `workbook` `describe` (all tables and connections in one call), `create` (blank, template; `dryRun`), `add_table`

- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says. The fresh assistant session with only MCP and the served skill (creates a workbook from the Suppliers and orders template without one table, renames a tab, saves it as a template for itself) needs a live hosted server and moved to pilot acceptance, [DG-456](../../DG-456-pilot-acceptance/item.md)
## Scope

In: the above. Out: Excel import (DG-592; "From a spreadsheet" reads a paste and a CSV here, the Excel reader comes there), publishing a workbook (DG-588), forms in the Create window (DG-590).

## Interaction specification

Follow the prototype's Create window exactly (layout 1024 × 648, columns 160 / flexible / 424, title block with Name required and Create as the only accent, no Cancel), with these rules:

- Choosing a tile never loses the typed name.
- "Name this table" for one table, "Name this workbook" for several.
- The place picker under the preview: Personal, Into Rollout plan (a document), Into a workbook.
- Enter in the name field creates.
- The map fits the sheet; it is never cut.

## Assistant parity

What a person does in this item: The Create window (Table: blank, from a paste or CSV, templates, several tables, leaving one out), the workbook's tabs (rename, stand alone, Trash, add), the map and its sentence, shared choice lists, save as a template.

| In the UI | Over MCP |
| --- | --- |
| Create from blank, paste, CSV or a template | `workbook create {blank | template | paste | csv}`, `dryRun` answering the tables and map; `workbook templates` lists the templates the person may use |
| Leave a table out | `workbook create {leaveOut: [...]}` |
| Rename a tab, let it stand alone, Trash, add | `workbook` verbs `rename_table`, `detach_table`, `remove_table`, `add_table` |
| What the workbook is for | `workbook set {purpose}`; `describe` answers it with the map's sentences |
| Shared choice lists | `workbook set_list` (rename a choice everywhere in one transaction) |
| Save as a template | `workbook save_template {rows: "none" | "examples", audience: "me" | "everyone"}`; "everyone" goes through the proposal tools |
| Find a workbook | `find` kind `workbook` |

Skill: Adds workbooks and templates to `references/tables.md`.

## Acceptance (pass/fail)

The prototype checks pass against the hosted build: `planning/Research/RS-45-user-tables/outputs/prototype/checks/books.mjs` (14 steps) and `planning/Research/RS-45-user-tables/outputs/prototype/checks/new.mjs` Create steps, and `planning/Research/RS-45-user-tables/outputs/prototype/checks/breakit.mjs` "undo in another table says where" (moved from DG-585, owner decision 2026-12-19). Plus: a template made by Bea and used by Eva gives Eva new ids everywhere and no link to Bea's tables (raw-response test); a renamed shared choice changes every table in one revision of each and one undo.

## MCP slice

`workbook describe`, `create`, `add_table`; templates readable by the people who may use them.

## Mockups

- [Create window: one table, empty start with example preview](/Research/RS-45-user-tables/outputs/mockups/create-01-one-table.jpg)
- [Create window: several tables that work together](/Research/RS-45-user-tables/outputs/mockups/create-02-several-tables.jpg)
- [Workbook: how the tables connect](/Research/RS-45-user-tables/outputs/mockups/workbook-01-how-tables-connect.jpg)
- [Workbook: work across tables](/Research/RS-45-user-tables/outputs/mockups/workbook-02-work-across-tables.jpg)
- [Save as a template](/Research/RS-45-user-tables/outputs/mockups/workbook-03-save-as-template.jpg)
- [The same tabs inside a document](/Research/RS-45-user-tables/outputs/mockups/workbook-04-tabs-in-a-document.jpg)
- [From a spreadsheet: a simple file (paste and CSV here; Excel in DG-592)](/Research/RS-45-user-tables/outputs/mockups/import-01-simple-file.jpg)

## Test / gate

`pnpm gate`, walk step `tables-workbooks`.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
