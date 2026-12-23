---
type: "Roadmap Item"
title: "Publishing tables and workbooks"
description: "Tables and workbooks go to Public under one rule: private data becomes visible only after one explicit question, nothing preselected, shown as a fixed copy of today; a personal table moves, a shared one goes as a fixed copy, a workbook goes as one."
tags: ["roadmap", "DG-588"]
timestamp: "2026-12-23T01:55:52Z"
status: "done"
depends_on: ["DG-587"]
mcp: "in-item"
---

# Publishing tables and workbooks

## Goal

Publishing works for tables and workbooks (documents that hold tables follow with [DG-593](../../DG-593-table-in-other-assets/item.md)), as decided in the [one concept](/Research/RS-45-user-tables/outputs/2026-12-17-one-concept.md), section 5, and decisions 1 to 5, 15 and 16.

## Why it matters

Ten simulated testers found four ways for private data to reach Public; all were closed in the prototype ([study 9](/Research/RS-45-user-tables/notes/2026-12-17-study-9-break-it.md)). The rules must hold on the server, not only in a dialog.

## Milestones

- [x] Publish a personal table: it moves (one pointer, `table_stores` unchanged); a table from a Shared folder goes as a fixed copy by default; rows can be changed by only you, you and named people, or everyone who can open it
- [x] Values from a table only the author can open: one question per source, three answers (show as today, leave out, publish that table too), **nothing preselected** (decision 16); "show as today" stores a fixed copy of only the rows in use and only the columns shown, in `table_shown_states` (built for tables and workbooks; the copy is stored as table stores of their own kinds, see the log; charts and documents: [DG-593](../../DG-593-table-in-other-assets/item.md))
- [x] After publishing, one question always for a table or workbook: connecting a column, switching on one more column, choosing a row not yet in the copy, an added-up column; the owner's yes is enough (decision 15) and is recorded (`table.exposure.confirm`). A chart and a new table inside a public document: [DG-593](../../DG-593-table-in-other-assets/item.md)
- [x] Leaving out: the column stays with its owner with a lock icon; everything worked out from it is locked too; the choice is remembered (charts: [DG-593](../../DG-593-table-in-other-assets/item.md))
- [x] A workbook publishes as one; only sources outside it are asked about
- [x] While a request waits, its columns are fixed; a new column or chart is refused with a message; rows go on living and the reviewer sees how many changed since
- [x] Take back from Public: everything that went along comes back, named before
- [x] Deleting a row removes its details from every fixed copy, chart and published copy at once
- [x] A table that holds private form answers cannot go to Public (`holds-private-answers`), also when the answer arrives while the request waits (forms come in DG-590; the check and test are here)
- [x] The prototype steps `link.mjs` 9 to 14, the questions about a private source of a connected column when a table is published, pass against the hosted build (from DG-586) (for tables and workbooks, walk step `tables-publish`; the steps that go through a document: [DG-593](../../DG-593-table-in-other-assets/item.md))
- [x] The publish steps of the prototype check `books.mjs` pass against the hosted build, and "Save as a template" is offered only to a person the server lets save one, also for a published table or workbook (from DG-587)
- [x] MCP: `table` and `workbook` publish through the existing proposal tools with the same questions as arguments; a call without an answer for a private source is refused naming the source

- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP for tables and workbooks, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says. Documents with tables and folder publications that take tables: [DG-593](../../DG-593-table-in-other-assets/item.md); the run by a fresh assistant session: [DG-456](../../DG-456-pilot-acceptance/item.md)
## Scope

In: the above. Out: forms publishing (DG-590), downloads (DG-591).

## Interaction specification

The publish dialog is one page that opens on the result. Words from the prototype: "“Rollout plan” goes to Public › Projects with everything in it. Everyone signed in can read it.", "Rollout readiness shows Phone and Day rate from Suppliers, which only you can open.", options "Show them as they are today (Only the 5 suppliers used here, nothing else about them)", "Leave Supplier, Phone and Day rate out (You keep them, others do not see them)", "Publish Suppliers too (Everyone would see all 6 suppliers with …)". The send button stays disabled with "Choose for Suppliers first" until every question is answered. Cyril Frei reviews it first; "Rows you change while he does go along, nothing else."

## Assistant parity

What a person does in this item: Publish a table, document or workbook; row rights; the questions about values from private tables; the one question after publishing; leave out; take back.

| In the UI | Over MCP |
| --- | --- |
| Publish | The existing `proposal_submit`, `folder_publish` and `folder_publish_preview` take tables and workbooks; the preview names every source that needs an answer |
| Answer the questions | `sourceAnswers: [{source, answer: "show" | "leave-out" | "publish"}]`, no default: a missing answer is refused naming the source |
| Row rights | `table define setRights {rows: "owner" | "named" | "everyone", people}` |
| The question after publishing | A change that would widen a publication is refused with `needs-confirmation` naming what becomes visible; the same call with `confirm: true` goes on |
| Leave out, locked | `describe` marks left-out columns and charts; `define` refuses changes that would bring them back without `confirm` |
| Take back | The existing take-back of a publication takes tables and workbooks and answers everything that comes back |
| Read a publication | `publication_read` and `published_read` read table publications |

Skill: Adds publishing and the questions to `references/tables.md`; `references/tools.md` names the new arguments of the proposal tools.

## Acceptance (pass/fail)

The publish steps of `planning/Research/RS-45-user-tables/outputs/prototype/checks/breakit.mjs` (10 steps) and `planning/Research/RS-45-user-tables/outputs/prototype/checks/books.mjs` (publish a workbook) pass against the hosted build, and the 14 publishing steps of `planning/Research/RS-45-user-tables/outputs/prototype/checks/red.mjs` (all its steps except the 5 editor steps of DG-585 and "P4 circle is refused and named" of DG-586; moved from DG-585, owner decision 2026-12-19). Plus, as raw-response tests for Eva (no rights): no private value appears through publish, fixed copy, chart, an added column after publishing, a new row picked after publishing, or a deleted row; each test fails when its server check is removed.

The steps of these scripts that publish through a document ("Rollout plan") or a chart are judged in [DG-593](../../DG-593-table-in-other-assets/item.md), which builds that window; the table and workbook steps are judged here.

## MCP slice

Publishing through the existing proposal tools, with `answers` per private source; `describe` of a published table says which columns are fixed and as of when.

## Mockups

- [Publish a document: one question, nothing preselected](/Research/RS-45-user-tables/outputs/mockups/publish-01-document.jpg)
- [Afterwards in Public: list live, charts as of today](/Research/RS-45-user-tables/outputs/mockups/publish-02-in-public.jpg)
- [Publish a personal table: it moves, or a fixed copy](/Research/RS-45-user-tables/outputs/mockups/publish-03-table.jpg)
- [What a colleague without rights sees](/Research/RS-45-user-tables/outputs/mockups/publish-04-colleague-view.jpg)
- [Publish a workbook as one](/Research/RS-45-user-tables/outputs/mockups/publish-05-workbook.jpg)

## Test / gate

`pnpm gate`, `pnpm gate --db` (publication suite), walk step `tables-publish`.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
