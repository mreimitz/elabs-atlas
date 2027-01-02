---
type: "Roadmap Item"
title: "Tables in documents, stories and charts"
description: "Tables appear where Atlas content is: a list placed in a document, a table's view on a story slide fixed at publishing, every chart reading a table, its own rows moved there automatically, and a whiteboard card that opens a table."
tags: ["roadmap", "DG-593"]
timestamp: "2027-01-02T06:20:00Z"
status: "active"
milestone: "R1-A"
depends_on: ["DG-588"]
mcp: "in-item"
---

# Tables in documents, stories and charts

## Goal

Tables feed the other asset kinds (the [concept](/Research/RS-45-user-tables/outputs/2026-12-17-connected-tables.md) "one home, many uses", decisions 1 and 2, and owner decisions 43 and 44 of 2026-12-18: documents, stories and whiteboards in version one; chart rows move into tables automatically).

## Why it matters

The reason to keep data in Atlas rather than Excel is that one change reaches every document, chart and story that shows it.

## Milestones

- [ ] Document: a table placed in the text (`::table-asset{ref=ws/<id> view=<view id>}`), drawn with the document's own view of the table; a list in a document is live, a chart fixed at publishing (decision 2); the owned table follows DG-574 rules (DG-587 extended the parent check)
- [ ] Story: a slide shows a table's view, fixed at publishing like a chart; a step can highlight rows by a filter
- [ ] Chart reads a table: the chart format (`docs/chart-format.md`) gains `data.table` (`ref: ws/<table id>`, optional `view`), exclusive with inline `columns` and `rows`; the Data tab edits the table's rows in place, with the chart's column roles, units, formats and computed columns kept on the chart; a chart the person may read but whose table they may not read is drawn from the chart's last published revision, as for any closed source
- [ ] Every chart's own rows become a table, automatically (owner decision 44): a new chart's rows are created in an owned table (`parent_document_id` = the chart, DG-574 rules; the parent check extended to `table` under `chart`), and the table follows the chart's rights, Trash and history, never listed on its own
- [ ] The migration of existing charts: a resumable job (not one SQL migration) moves each chart head's inline rows into an owned table and saves one chart revision that reads it, summary "Rows moved to a table"; idempotent per chart (a chart already reading a table is skipped); earlier revisions, published revisions and story and document pins stay as they are and keep drawing from their own inline rows; a chart that fails validation after the move keeps its inline rows, is listed in the job's report and is retried by the next run
- [ ] Proof of the migration: on a copy of the production workspace, every migrated chart draws the same picture as before (the same SVG from `diagram_render`/chart render for the head, byte for byte or listed with the difference) and the same values in its data table; the report counts moved, skipped and failed; the job can stop and resume at any chart
- [ ] The `chart` MCP tool keeps its operations: `setData`, `addRows`, `removeRow`, `setCell`, `addColumn`, `setColumn`, `removeColumn` write into the owned table, so every call from before still works; `read` answers the rows as before, plus `data.table`; contract `contract` says so; `setData` also takes a reference to another table the person may read (the chart then reads that one and its owned table goes to Trash with Undo)
- [ ] Whiteboard: a card shows the table's name and first rows and opens it; no editing on the board
- [ ] Calculations reading a table (DG-596's `:calc` gains `ref=ws/<table id>` and optional `view=<view id>`): in a document, story slide or whiteboard text, `{Column}` is that column of the view as a list (`SUM({cost})`, `COUNTIF({status}, "Done")`); a reader who may not open the table sees "—" and the raw answer holds no number (test fails when the check is removed); the publication keeps the result as published
- [ ] Used in: the table's Used in panel lists every document, story, chart and board that reads it
- [ ] Deleting or taking back a table that others read shows the list first
- [ ] Links, values shown from another table, add-ups and colour rules work in a table placed in a document, story or whiteboard as they do on the table's own page (from DG-586)
- [ ] The publish window of a document, story or whiteboard covers its tables: lists stay live, charts show today's numbers with "As of" and an update icon when newer numbers exist (decision 2); columns hidden in the document but going along are named; private sources are asked about as for a table, nothing preselected (from [DG-588](../completed/DG-588-table-publishing/item.md))
- [ ] After publishing, a chart or a new table inside a public document asks once before it shows private values; a chart left out stays with its owner with a lock icon (from [DG-588](../completed/DG-588-table-publishing/item.md))
- [ ] A workbook with its tables, and a table inside one, can be copied; until then the copy is refused with the reason (from [DG-588](../completed/DG-588-table-publishing/item.md))
- [ ] A folder publication takes tables, workbooks and documents that hold tables, with the answers about private sources, in the interface and over `folder_publish` and `folder_publish_preview`; until then they stay out with the reason `holds-tables`; a fixed copy taken without a chart's revision checks neither internal columns nor single values out of a whole table, so this slice decides both itself (from [DG-588](../completed/DG-588-table-publishing/item.md))
- [ ] The publishing steps of the prototype checks `breakit.mjs`, `red.mjs` and `link.mjs` that go through a document or a chart pass against the hosted build, with raw-response tests for a person without rights (from [DG-588](../completed/DG-588-table-publishing/item.md))
- [ ] A person's form answer can be erased from every copy that Atlas knows to hold it, by the person and by an administrator: a table is not removed from the Trash for good while such a copy is there, an entry skipped for this names the documents that hold it, and a fixed copy whose table is already gone does not go to Public again (supervisor decision 2027-01-02, replaces the decision of 2026-12-31 to keep whose answers the surviving copies hold). Until this lands, removing for good and erasure stay switched off, and neither this item nor DG-590 is retired
- [x] A restored published copy shows no row that was deleted or erased in its source after the backup; a copy whose source no longer exists comes back only when the operator names it and confirms the preview (supervisor decision 2026-12-31)
- [ ] A row deleted in a table leaves every published copy at once, also a copy that was made from another copy; open until the database cases have passed
- [ ] MCP: the document, story and whiteboard tools accept the table directive and placement
- [ ] MCP: an assistant that reviews a request which submits a chart itself reads the chart's rows by that request (`readProposalChartRows`, `GET /api/v1/proposals/{proposalId}/chart-rows`), in the chart tool or as an argument of it, with its row in docs/managed-mcp.md, the skill reference and the MCP contract number

- [ ] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says; a fresh assistant session with only MCP and the served skill places a table's view in a document with a sum over it, and points a chart at the table, recorded in the item's log
## Assistant parity

What a person does in this item: Place a table in a document, on a slide, on a board; a chart reading a table; calculations reading a table; Used in; deleting a table others read.

| In the UI | Over MCP |
| --- | --- |
| Place a table | `document_write`, `story`, `whiteboard` take `::table-asset` and a table placement |
| Chart reads a table | `chart` `setData` takes a table reference; the old operations write into the owned table |
| Calculations reading a table | `:calc[...]{ref=ws/<table id> view}` in the same tools |
| Used in | `activity used-in` lists the documents, stories, charts and boards that read a table |
| Delete a table others read | `diagram_trash` answers `usedBy` and needs `confirm: true` when it is not empty |

Skill: Updates `references/documents.md` (table directive, calculations reading a table), `references/charts.md` (`data.table`, owned tables) and the whiteboard guide.

## Acceptance (pass/fail)

The document steps of `planning/Research/RS-45-user-tables/outputs/prototype/checks/new.mjs` and `planning/Research/RS-45-user-tables/outputs/prototype/checks/breakit.mjs` against the hosted build, among them `planning/Research/RS-45-user-tables/outputs/prototype/checks/breakit.mjs` "a renamed choice carries through: sums, views, chart" and "drag a table onto the document in the tree", and `planning/Research/RS-45-user-tables/outputs/prototype/checks/edtest.mjs` "connections follow an edit" (moved from DG-585, owner decision 2026-12-19); a change of a number in a table reaches a live list in a document at once and a published chart only after Update; the migration proof above passes on the production copy before the job runs in production, and the owner sees its report.

## Mockups

- [A list in a document, charts reading it](/Research/RS-45-user-tables/outputs/mockups/docs-01-list-in-document.jpg)
- [Two tables in a document share the tab strip](/Research/RS-45-user-tables/outputs/mockups/workbook-04-tabs-in-a-document.jpg)

## Test / gate

`pnpm gate`, walk steps `tables-documents`, `tables-stories`.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
