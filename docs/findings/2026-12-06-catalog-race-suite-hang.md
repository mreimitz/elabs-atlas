# A database suite lost its connection and then never exited (2026-12-06)

**Verdict: in the proof run `ATLAS_PROOF=1 pnpm gate --db all` on main at 250f5bab5, the suite
`managed-catalog-conversion-race` failed after 12 seconds with an uncaught
`Connection terminated unexpectedly` from `pg`, and then its process stayed alive at 0% CPU for
about 97 minutes, holding the machine's gate lock. Run alone afterwards on the same tree, the
suite passed (5 of 5). The cause of the dropped connection is not known.** No code changed for
this finding.

## What happened

- Run: started 10:01 CET in the supervisor's proof worktree pinned at 250f5bab5. Gate log
  `node_modules/.cache/atlas-gate/logs/2026-12-06T09-01-47-111Z-db.log` in that worktree
  (machine-local, not tracked).
- The suites before it passed, among them the hosted catalog suites (seed, routes, history).
- The race suite's only top-level test, "ordinary actions succeed while the catalog conversion
  runs" (`scripts/integration/managed-catalog-conversion-race.test.mjs:77`), failed at 12.2 s:
  `failureType: 'uncaughtException'`, `error: 'Connection terminated unexpectedly'`, raised from
  `pg/lib/client.js:204` on a socket close.
- The test process did not end. At 11:41 the test runner and the test process had run 1 h 38 min
  with 18 s of CPU between them. A builder's single DB suite (`managed-chart`) waited about 82
  minutes behind it and was not run.
- The supervisor stopped the gate with SIGINT (exit 130). The disposable PostgreSQL container
  was removed by the harness's cleanup before its log was read, so the database side of the
  dropped connection was not seen. The test runner and the test process outlived the gate,
  reparented to init, and were ended by hand.
- `node scripts/test-managed-db.mjs --suite managed-catalog-conversion-race` on the same tree
  right after: exit 0, 5 of 5 subtests passed.

## Reading

- The suite opens two plain `pg.Client` connections (`admin`, `db`) with no `error` listener;
  any server-side end of one of them surfaces as an uncaught exception rather than a test
  failure with context. Its `t.after` cleanup awaits `db.end()` and `pgStore.close()`, which
  may never settle once the connection is gone; that would explain the process staying alive.
- What ended the connection is open. The previous `--db all`, on d8150e617 (2026-12-05), passed
  this suite; its one failure was in `managed-store`, a PostgreSQL restart that did not come back
  within 20 s while Docker was busy.

## Suggested follow-up (not done)

- Give each DB suite a wall-clock bound in `scripts/test-managed-db.mjs`, so a suite that hangs
  fails with its name instead of holding the machine's lock for hours.
- Keep the disposable container's log (or print its last lines) when a suite fails, before
  cleanup removes it.
- Attach `error` listeners to the suite's own `pg.Client` connections so a dropped connection
  fails the test with its cause.
