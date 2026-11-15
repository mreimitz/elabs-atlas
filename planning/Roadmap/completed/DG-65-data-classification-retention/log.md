# DG-65 log

## 2026-10-10

* **Owner decision (2026-10-10, close-out batch)**: Permanent purge (step 4) and recording the approved retention periods in the data-handling document (the retention part of step 1) move to their own internal-v1 item [DG-125](../../DG-125-permanent-purge/item.md), blocked on the G-RETENTION and G-OPS owner decisions (recorded through DG-123). Soft delete, restore, the Trash screen, lifetime revision history and the deny-purge policy stay delivered here; nothing is permanently deleted until DG-125 ships.

* **Landed (next-wp v1 close-out)**: `docs/managed-data-handling.md` refreshed for migrations 012-018, personal API keys and Git backup credentials (local Docker token encrypted with AES-256-GCM in the operations config; Azure reads `ATLAS_BACKUP_GIT_SSH_KEY`). Merge `ccce7208`. Retention periods and the operations gate (G-RETENTION, G-OPS) are written as undecided owner gates; nothing is claimed as decided.

* **Gates before retirement (next-wp v1 close-out)**: `pnpm check` (3,151 tests pass, 0 fail) and `pnpm format:check` at `31a03ed5`; full `node scripts/test-managed-db.mjs` 362/362 at `31a03ed5`; browser walk `scripts/tests/managed-e2e-browser.mjs` 280/280 at `30ce4ec1` (the only code change after `31a03ed5` is one walk wait, ESLint clean).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-65-data-classification-retention.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.

* **Owner gate (next-wp batch 1)**: Retention decisions (step 1) and permanent purge (step 4) wait on G-RETENTION; named operators wait on G-OPS. Batch 1 writes the data-handling inventory with retention marked undecided.

* **Landed (next-wp batch 1)**: Step 1 inventory `docs/managed-data-handling.md` (commit 340099a, merge dbce367). 21 data categories; operators unassigned (G-OPS); classification and retention undecided (G-RETENTION). Checks: Prettier clean; all 35 cited tables verified in migrations 001-006. Step 1 stays open until G-RETENTION and G-OPS resolve. Follow-up: link the doc from the contract and storage docs.

* **Landed (next-wp batch 4)**: Step 2 route module `server/managed/routes/deleted.mjs` (softDeleteDocument, listDeletedDocuments, getDeletedDocument, restoreDeletedDocument) with `deletionAdapter`, implemented but not yet mounted (wiring and contract flip run in the batch's solo wiring step). Interpretation recorded: the managed model has stable document IDs and no unique paths, and duplicate titles are already allowed on create, so restoring next to a newer same-titled document keeps both rather than conflicting; conflict handling covers stale If-Match (412), concurrent restore and document-in-use (409). Commits 8e0a87c..8955844 plus suite registration, merged to main. Independent security review: one HIGH (the deleted list leaked counts of hidden tombstones, the same class as the earlier live-list leak) fixed in round 1 by rewriting `scanDeleted` with the live-list look-ahead/budget algorithm, returning the evaluated policy version, and authorizing a `folderId` filter first; mutation-checked tests. Orchestrator reviewed the rewrite and gated the branch merged with main: pnpm check exit 0 (1003/1003); node scripts/test-managed-db.mjs exit 0 (16 suites, 0 fail); Prettier clean. Not verified: through `createManagedServer` (unmounted); budget-stop residual on PostgreSQL. Open: docs/managed-storage.md (~line 219) and docs/managed-data-handling.md still describe the old scan/unwired routes; permanent purge waits on G-RETENTION.

* **Mounted (next-wp batch 4)**: softDeleteDocument, listDeletedDocuments, getDeletedDocument and restoreDeletedDocument are live on the managed server (see the DG-77 log for the seam commit and gates); stale storage and data-handling docs corrected. Step 2 is implemented server-side; a trash/restore UI does not exist yet. Steps 1 and 4 wait on G-RETENTION and G-OPS.
