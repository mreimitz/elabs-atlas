# Table history, restore and erasure Update Log

## 2026-12-19

* **Started** from `55482d4b2` (DG-584 retired). Deliverables: history and restore (API, MCP), Trash restore with links, daily prune and operator restore.
* **Erasure moved** to [DG-615](../../DG-615-table-erasure/item.md), allocated once this item landed on main: G-RETENTION is not decided (plan 2026-12-18, risk row "G-RETENTION is not decided": "DG-594 moves erasure to a follow-up; the rest ships").
* **History polish, product calls** (review of the history and restore deliverable):
  * (1) A private form answer is never listed, changed or added back by a restore; one deleted since stays deleted. A deleted row's privacy is kept only in its changes, so whatever writes a private answer's change (a form's answer, its deletion) marks it `"@private": true` on that side, as it records `@position`; the restore leaves any row with such a change alone (`PRIVATE_KEY`, `privateRows` in `server/managed/table-history.mjs`). Nothing writes such a change yet: the form answer work must set the mark.
  * (2) A copy of a table with its rows leaves private answers behind, and a copied row's link to one with them. The contract (RS-45, section on private answers) names publications, fixed copies and customer downloads but not a table copy; a copy has its own sharing, so it must not show answers sent only to the owner.
  * (3) Finding the change at a moment reads only the last `changesPerRestore` + 1 changes, by change number on the change log's primary key, and the last 90 days; never the store's whole log.
  * (4), (5) A restore's limits are operator settings beside the other table limits: `ATLAS_TABLE_CHANGES_PER_RESTORE` (50000 changes read), `ATLAS_TABLE_ROWS_PER_RESTORE` (5000 rows changed) and the new `ATLAS_TABLE_BYTES_PER_RESTORE` (100000000 bytes: the cells of the changes read, both sides, and the current cells of the rows they touch, summed in the database before any is read). Past one: 429 `capacity-exceeded` naming `changesPerRestore`, `rowsPerRestore` or `bytesPerRestore`.
  * (7) A restore shows in a row's history as ordinary edits by the person who restored, through the channel they used (browser or assistant), not as a kind of its own.
  * (8) A single deleted row comes back only through a table restore to a moment before its deletion; version one has no undelete for one row.
  * Known gaps of the operator restore (`scripts/restore-managed.mjs --table-rows`), recorded, not built: it writes no audit row per table store it restores, and the row dump's hash is not part of the plan digest that `--apply --expect-plan` checks.

* **Landed** on main as `98e204ad43` (API contract 1.118.0, MCP 5.21.0, migration 160): a row's changes, restore of a cell, a row or the table at a moment with `dryRun`, Trash restore with links, the daily prune of changes older than 90 days (`table-changes`, limit as an operator setting) and the operator restore with `--table-rows`. Checks: 28 unit files, 10 DB suites (144 s), the managed and ops images with their smoke runs, planning, words and the MCP reference check, all green; the supervisor reran 18 unit files on the landed tree. No browser walk: the item changed no screen.
* **Moved to DG-585**: the screens, the opened row's list of changes and restore with the list of what changes, are the table editor's ([DG-585](../../DG-585-table-editor/item.md), milestones "The opened row slides over the grid" and "Restore from the screen").
* **Moved to DG-456**: the fresh assistant session that restores a table to an hour ago after a `dryRun` and reads one row's changes ([DG-456](../../DG-456-pilot-acceptance/item.md)).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Carry-over from DG-584**: removing a column (`removeColumnCells` in `server/managed/table-rows.mjs`) writes the removed cells, private answers included, into the change log. Filter private cells out of the change log, or out of what history shows, before this item exposes history to anyone. Found in the DG-584 rowfix review.
