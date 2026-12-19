---
type: "Roadmap Item"
title: "Table history, restore and erasure"
description: "Every row change is kept 90 days with person, time and old value; a cell, a row or a whole table can be brought back to a moment; answers and rows can be erased for good with a receipt, once retention is decided."
tags: ["roadmap", "DG-594"]
timestamp: "2026-12-18T18:14:48Z"
status: "planned"
depends_on: ["DG-584"]
mcp: "in-item"
---

# Table history, restore and erasure

## Goal

People can see and undo what happened to their data, and personal data in answers can be erased for good (decision 6; [remaining areas](/Research/RS-45-user-tables/outputs/2026-12-18-remaining-areas.md), section 2).

## Why it matters

A shared list without history loses trust the first time someone overwrites a column. Erasure is required for answers with personal data; it is Atlas's first permanent deletion.

## Milestones

- [ ] The opened row lists its changes (person, time, old and new value, via browser, assistant, form or import) for 90 days
- [ ] Restore one cell or one row to a change; restore a table to a moment within 90 days as one new change (owner decision 42), shown first as a list of what changes
- [ ] Deleted tables and workbooks wait in the Trash; restore brings back links where the other tables still exist, otherwise names as text
- [ ] Changes older than 90 days are pruned daily in batches; the limit is an operator setting
- [ ] Erasure (blocked until G-RETENTION is decided; if it is not decided when the rest is done, this milestone moves to a follow-up item): erase an answer or row for good, with its changes, link entries and entries in shown states, writing a receipt without content; "My answers" lets a person export and erase their own; an administrator can erase one person's answers seeing counts only; erased data in backups is re-erased after a restore from the receipts
- [ ] The operator restore (`scripts/restore-managed.mjs`) brings a table's definition back together with its rows from the nightly row dump (DG-584, `docs/managed-runbooks.md` step 8c); until then `table` is an open kind in `server/managed/content-coverage.mjs`
- [ ] MCP `table` `history` (a row's changes) and `restore` with `dryRun`

- [ ] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says; a fresh assistant session with only MCP and the served skill restores a table to an hour ago after a `dryRun` and reads one row's changes, recorded in the item's log
## Assistant parity

What a person does in this item: A row's changes, restore a cell, a row or the table to a moment, Trash and restore with links, erasure.

| In the UI | Over MCP |
| --- | --- |
| A row's changes | `table history {row}` |
| Restore a cell, a row, a moment | `table restore {cell | row | moment}` with `dryRun` answering the list of what changes |
| Trash and restore | `diagram_trash`, `deleted_restore` with the links rule |
| Erasure | `table erase` (with G-RETENTION; moves with the milestone) |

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
