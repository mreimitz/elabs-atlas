# Search: write-path hardening of the part index Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).
* **Built (all five milestones)**: `tx.checkDeferredConstraints` (`server/managed/postgres.mjs`) runs the `beforeCommit` work before `SET CONSTRAINTS ALL IMMEDIATE`, so a dry run writes and checks the staged part rows and lexicon words; each callback runs once, so the commit finds it done. A flush resets the stage (`server/managed/repositories/search-text.mjs`): a row written after it is staged again and flushed before COMMIT (reset chosen over refuse, so no write is lost). A write of a row without an index (null, or undefined before schema 111) drops what an earlier write of the row staged. A flush whose part rows or words pass `SEARCH_FLUSH_TEXT_MAX` (4,000,000 characters) is split into several statements, the words still ascending across them; a save stays one statement. `beforeCommit` calls the write guard itself, not through `this`. A transaction with no `beforeCommit` work takes no extra turn of the event loop (the shared-read tests depend on that timing). `docs/managed-storage.md` "Writes" describes it.
* **Checks**: `scripts/tests/managed-search-index-writes.test.mjs` 10 of 10 (six new tests). Fail-without-fix: with the base store, the dry-run, staged-again and guard tests fail; with the base writer, the staged-again, last-write-without-index and split-flush tests fail; "a save that checks its constraints early still flushes once" is a guard that passes on both. The store's other unit files pass (after-commit, call-scope, request-cost, request-failed, write-memo, db-roles, mcp). DB suite `managed-search-part-index` 3 of 3, with a new test: a dry run's part rows are visible inside the transaction after the check and gone after the rollback, and a 400-part flush of about 9.6 million characters stores every part; W4 adds 4.7 ms (limit 15). No UI, no walk step, no migration, no contract change; the DG-480 columns and tables keep their shape and meaning.
* **Not in this item**: a row whose vectors are NULL after a failed write stays unfindable by the ranked query until a restart runs the repair (routed here from DG-480); this write-path work does not change that.
