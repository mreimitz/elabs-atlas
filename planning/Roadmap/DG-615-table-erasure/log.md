# Erasure of table answers and rows Update Log

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).

* **Moved from DG-594**: erasure waits for the retention decision (G-RETENTION), so [DG-594](../completed/DG-594-table-history-and-erasure/item.md) shipped history and restore and moved erasure here, with the milestone that a deleted private answer keeps its `"@private"` mark (DG-594 log, product call 1).

* **Slice S1, milestone 2 (the deleted answer keeps its mark)**: the two change writers that can reach a private answer now write the mark themselves, from the row's `private_answer` column, so no caller can forget it. A row deletion gains an `includePrivate` option for a caller that may delete answers (forms, DG-590; none today) and marks such a row's change `"@private": true` on its `before` side; without the option a private answer stays skipped as gone, as before. A column's removal marks a private answer's change on both sides, which closes the DG-584 carry-over (its changes were unmarked). `PRIVATE_KEY` now lives in `server/managed/table-rows.mjs`, where the changes are written; `table-history.mjs` imports and re-exports it.
  * DB test (`scripts/integration/managed-table-history.test.mjs`, "a private answer deleted by the server keeps its mark"): a deletion without the option skips the answer; with it, the change carries the mark; a table restore to before the deletion lists and adds back only the open row, and the answer's history stays not-found. The column-removal test now expects the mark on both sides.
  * Fail without the fix: with the mark removed, both tests fail (the change has no mark); with the mark assertion also removed, the restore lists the private answer to add back, the leak the mark prevents.
  * Also fixed: DG-602 had put the policy lock's statement in two copies, which reddened the lock-site count of `scripts/tests/managed-db-roles.test.mjs` on main. One text now builds all four statements; their SQL is unchanged.
  * Ran: DB suites managed-table-rows 16/16, managed-table-rows-api 40/40, managed-table-history 12/12 (twice, before and after the lock fix); unit files table-rows, managed-table-history, managed-statement-names, managed-revocation-window, table-rows-dump, managed-mcp-table, managed-db-roles, managed-store-plans, managed-lock-access, managed-session-subject-read, managed-set-reads, managed-store-bounded, managed-retry-bounds, managed-after-commit, managed-request-cost, managed-write-memo, all green. No new transaction; MCP unchanged in this slice.
  * S2 to S4 (erasure) wait for the owner's retention decision.

