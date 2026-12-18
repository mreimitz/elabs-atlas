---
type: "Roadmap Item"
title: "Table row store and table kind"
description: "Tables become an Atlas asset kind: the definition in revisions, the rows in a shared row store in PostgreSQL with guarded writes, a rows API under the existing policy, and the table tool for assistants, measured at one million rows."
tags: ["roadmap", "DG-584"]
timestamp: "2026-12-18T11:00:00Z"
status: "planned"
depends_on: ["DG-582"]
mcp: "in-item"
---

# Table row store and table kind

## Goal

A table is a managed asset of kind `table`. Its definition (columns, views, colour rules) is YAML in revisions like every Atlas source; its rows live in a row store beside it. People and assistants read and write rows through one API that the policy module decides on every call. It holds one million rows a table (decision 41) within the targets below.

## Why it matters

Everything else in the user tables plan builds on this item. A revision per edit fails (400 ms and 10.8 MB per cell at 100,000 rows, [concept](/Research/RS-45-user-tables/outputs/2026-12-17-user-tables-concept.md), section 4); the shared row store was measured and chosen. Edits must not starve sharing changes, which is why DG-582 comes first.

## Milestones

- [ ] Measure first, at commit time: the shared store at 1,000,000 rows in one table and 10,000,000 in all, with the benchmark of the concept ([script](/Research/RS-45-user-tables/outputs/2026-12-17-table-storage-bench.mjs)) extended to one million rows and to a sort by a looked-up value. Record results in `docs/findings/`. If a target of the acceptance list is missed, build the large-table path of the contract, section 4.5 (the table moves to a store of its own behind the same interface) in this item
- [ ] Migrations 138 onward create `table_stores`, `table_rows` (32 hash partitions by store), `table_row_changes`, `table_links`, with the columns, keys and rules of the contract, section 4.2; add-only with rollback notes like migration 136
- [ ] Kind `table` in `server/managed/asset-kinds.mjs`; create, read, save, revisions, Trash, move and copy work through the existing document routes; a copy asks "with rows" or "empty"
- [ ] The table format, version 1, is documented in `docs/table-format.md` and published as `schema/table.v1.json`, checked like the chart format; the draft schema and fixtures of RS-45 ([schema](/Research/RS-45-user-tables/outputs/2026-12-18-table-format.schema.json), [check](/Research/RS-45-user-tables/outputs/2026-12-18-contract-check.mjs)) become its tests
- [ ] Rows API of the contract, section 6.2: read pages, add, change, delete, with `dryRun`, `Idempotency-Key`, AEAD cursors; `cell-changed` 409 carries the current value and its author
- [ ] One guarded statement per write: it rechecks policy epoch, session and row version and appends the change, in one round trip
- [ ] Policy action `table.rows.write` with the row rules of the contract, section 5; reads by `document.read`; single-asset grants (DG-301) give Reader and Contributor their meaning for rows
- [ ] Type check in every sum and filter: a value that does not fit is skipped and counted, never fails a query
- [ ] Nightly row dump outside git and the restore step in `docs/managed-runbooks.md`
- [ ] MCP `table` verbs `describe`, `read`, `write` (add, change, delete, `dryRun`), contract version raised, rows in `docs/managed-mcp.md`
- [ ] `docs/managed-platform-contract.md`, `docs/managed-policy.md` and `docs/managed-storage.md` describe what was built

## Scope

In: storage, kind, format v1 for plain columns (`text`, `number`, `date`, `check`, `choice`, `person`) rows API, rights, limits, backup, the three MCP verbs. Out: formula columns (DG-583, on DG-596's language); links, lookups, rollups, several links and colour rules (DG-586); the editor (DG-585); live changes (DG-589); publishing (DG-588); history view and restore (DG-594).

## Specification

- **Definition and rows are separate.** A save of the definition never touches rows. Removing a column keeps the cells in `table_row_changes` for 90 days and drops them from `cells` only after the owner confirmed the list of what stops (one concept, section 6).
- **Keys never change.** Renaming a column changes its label only.
- **A value that does not fit is kept as typed** with a flag in `cells` (`{"v": "tbc", "bad": true}`), counted in every answer as `marked`.
- **Limits** of the contract, section 4.5 (1,000,000 rows, 200 columns, 1 GB a table, 32 KB a row): operator settings, `capacity-exceeded` 429 naming the limit.
- **Reads return solved rows**: formula columns worked out, values not readable for this person left out (`hiddenColumns` in the answer).
- **Positions** are fractional numbers so a row moves with one write.
- **Errors** of the contract, section 10.
- **Rows from a template** are created only when the person asks for examples (decision 19: a new table starts empty).

## Acceptance (pass/fail)

- The measurement milestone is recorded with numbers before any later milestone is merged.
- At 100,000 rows: a page of 100 rows under 20 ms, a sum under 300 ms. At 1,000,000 rows: a page under 50 ms, a filter and sort under 1 s, a sum under 1 s (measured through the API on the reference machine, median of 5).
- 1,000 single-cell edits a second for 60 s while 20 sharing changes a minute all succeed (needs DG-582).
- A revoked session's next write is refused; a person with Reader through a single-asset grant gets 403 on write; a person without access gets 404 on read.
- "about 12" in a number column is kept, marked, and a sum over the column adds the rest and reports `marked: 1`.
- The draft fixtures pass as tests of `schema/table.v1.json` and the validator.

## MCP slice

`table` with `describe` (meaning, units, ranges, the table's own weaknesses: marked values, dates after today), `read` (pages, filter, sort), `write` (add, change, delete; `dryRun`; repeated idempotency key belongs to its content). Rules 1 to 6 of [study 9](/Research/RS-45-user-tables/notes/2026-12-17-study-9-break-it.md).

## Mockups

None: this item has no screen. The editor of DG-585 shows the rows.

## Test / gate

`pnpm gate`, `pnpm gate --db` with the new storage suite, the benchmark script (not in the gate; result in `docs/findings/`).

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
