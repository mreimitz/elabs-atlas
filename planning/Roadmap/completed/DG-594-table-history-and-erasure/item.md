---
type: "Roadmap Item"
title: "Table history, restore and erasure"
description: "Every row change is kept 90 days with person, time and old value; a cell, a row or a whole table can be brought back to a moment; answers and rows can be erased for good with a receipt, once retention is decided."
tags: ["roadmap", "DG-594"]
timestamp: "2026-12-19T15:52:49Z"
status: "done"
depends_on: ["DG-584"]
mcp: "in-item"
---

# Table history, restore and erasure

## Goal

People can see and undo what happened to their data, and personal data in answers can be erased for good (decision 6; [remaining areas](/Research/RS-45-user-tables/outputs/2026-12-18-remaining-areas.md), section 2).

## Why it matters

A shared list without history loses trust the first time someone overwrites a column. Erasure is required for answers with personal data; it is Atlas's first permanent deletion.

## Milestones

- [x] A row's changes (person, time, old and new value, via browser, assistant, form or import) for 90 days are served by the history API and MCP; the opened row's list moved to [DG-585](../../DG-585-table-editor/item.md), whose opened row shows its last changes
- [x] Restore one cell or one row to a change; restore a table to a moment within 90 days as one new change (owner decision 42), answered first as a list of what changes (`dryRun`), by the API and MCP; the screens that show the list and restore moved to [DG-585](../../DG-585-table-editor/item.md)
- [x] Deleted tables and workbooks wait in the Trash; restore brings back links where the other tables still exist, otherwise names as text
- [x] Changes older than 90 days are pruned daily in batches; the limit is an operator setting
- [x] Erasure moved to [DG-615](../../DG-615-table-erasure/item.md): G-RETENTION was not decided when the rest was built (plan 2026-12-18, risk "G-RETENTION is not decided")
- [x] The operator restore (`scripts/restore-managed.mjs`, `--table-rows`) brings a table's definition back together with its rows from the nightly row dump (DG-584, `docs/managed-runbooks.md` step 8c)
- [x] MCP `table` `history` (a row's changes) and `restore` with `dryRun`

- [x] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP (erasure with [DG-615](../../DG-615-table-erasure/item.md)), documented in `docs/managed-mcp.md`, with the contract version raised (MCP 5.21.0); the served skill is updated as that section says; the MCP suites prove each verb, and the fresh assistant session moved to pilot acceptance, [DG-456](../../DG-456-pilot-acceptance/item.md)
## Assistant parity

What a person does in this item: A row's changes, restore a cell, a row or the table to a moment, Trash and restore with links, erasure.

| In the UI | Over MCP |
| --- | --- |
| A row's changes | `table history {row}` |
| Restore a cell, a row, a moment | `table restore {cell | row | moment}` with `dryRun` answering the list of what changes |
| Trash and restore | `diagram_trash`, `deleted_restore` with the links rule |
| Erasure | `table erase`, moved to [DG-615](../../DG-615-table-erasure/item.md) with the milestone |

Skill: Adds history and restore to `references/tables.md`.

## Acceptance (pass/fail)

A cell changed by Ada and restored by Bea shows both changes; a table restored to yesterday changes exactly the rows changed since; an erased answer appears in no API answer, no shown state and no new backup (test reads all three).

## Mockups

None yet. The Changes section goes into the opened row, which is shown in [this mockup](/Research/RS-45-user-tables/outputs/mockups/live-03-same-field.jpg); design it with the editor's components.

## Test / gate

`pnpm gate`, `pnpm gate --db` (history suite).

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
