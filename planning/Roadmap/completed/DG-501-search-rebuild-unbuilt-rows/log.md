# Search: rows without vectors are rebuilt without a restart Update Log

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).

* **Built**: `server/managed/search-text.mjs` (`retrySearchRepair`, the after-commit request at the four unextracted write paths, bounded and coalesced per store, logs `search-index-retry`, `search-index-retry-overflow`, `search-index-retry-failed` with counts or a code only); `server/managed/postgres.mjs` (each after-commit callback receives the store that committed); `server/managed/composition.mjs` (enables the retry for its store, registers `search-index-repair` after `db-telemetry`, stops the retry on close); docs: `docs/managed-storage.md` "Writes", `docs/managed-deployment.md` daily jobs, `docs/managed-platform-contract.md` daily jobs list (every job on main, no API or version change).
* **Checks**: 10 touched unit files 105/105 (`managed-search-retry` new, `managed-after-commit`, `managed-search-index-writes`, `managed-db-telemetry`, `managed-mcp-call-scope`, `managed-request-cost`, `managed-revocation-window`, `managed-daily-jobs`, `managed-composition-ports`, `managed-boundary`); `managed-contract.test.mjs` 60/60; DB suite `managed-search-part-index` 4/4 in 478 s (one run, new retry test included); fail-without-fix against stub seams only: each new unit test fails with its change reverted (base store, no after-commit request, no wait/run cap, no stop check, job not registered) and passes restored; prettier, ESLint, `pnpm words:check`, reference-engine name scan clean. No `pnpm gate` (builder brief).
* **Not verified**: the new DB test's fail-without-fix (proven by reading: on the base tree the import of the retry fails); `npx tsc`; no browser or hosted check (server-only change, no UI).

* **Landed** (a22e9950, supervisor stack16): fast gate green and DB suite `managed-search-part-index` green on the stack (supervisor report 2026-12-01). Retired.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
