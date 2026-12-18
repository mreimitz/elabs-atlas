# Sharing changes get their turn under load Update Log

## 2026-12-18

* **Milestone 2, two designs measured, (a) chosen**: both measured with the same harness (`scripts/integration/helpers/measure-sharing-load.mjs --matrix`, real store, throwaway PostgreSQL 16, 2.2 ms added per round trip), 20 sharing changes per case, limit 2 s.

  | Case | today | (a) fair queue | (b) epoch recheck |
  |---|---|---|---|
  | Changes that succeed, every loaded case | 0/20, refused at about 5 s by the statement timeout (`57014`), so DG-152's retries never fire | 20/20 | 20/20 |
  | Slowest change, one process: 20/s, 30/s, 60/s, 20 typists | refused | 471, 533, 2235, 550 ms | 475, 556, 2263, 663 ms |
  | Slowest change, two processes: 20/s, 30/s, 60/s, 20 typists | refused | 508, 460, 632, 445 ms | 425, 442, 787, 403 ms |
  | Round trips per save during bursts (alone: 41) | 41 | 41 to 43 | median 79, maximum 90 to 101 |

  - (a): every transaction takes the advisory lock `atlas.policy-queue` (shared, or alone for a change) in the filter of the statement that already locks the policy row; PostgreSQL queues later shared requests behind a waiting change. Branch `wp/DG-582-queue`.
  - (b): ordinary saves decide without the shared lock and recheck the policy epoch, the session and its version in the writing statement. Branch `wp/DG-582-recheck`, commit 0203ef3d1.
  - Choice: (a). It adds no round trip and no statement, and needs no retry work on each write path. Its cost is the stall behind a long shared holder: while a change waits, everyone who asked after it waits too (measured before the bound below: slowest save 2.7 s at 30/s and 4.2 s at 60/s behind an 11 s read of another process, 11 of 51 quick-fail reads refused).
  - The stall is bounded: a change waits at most 500 ms per attempt (10 attempts, about 6 s in all, as before), and changes take their own two connections, so they never queue behind saves for a connection.
  - 60/s on one process is near the save pool's capacity (10 connections, about 182 ms per save): the slowest change at 60/s is the slowest save there, not a policy wait.
* **Milestones 3 to 6, state on `wp/DG-582-queue`**: changes run on their own two connections and wait at most 500 ms per attempt (10 attempts).
  - 60/s, one process, measured again (machine load 9 to 12): 20/20 changes, median 749 ms, slowest 867 ms (was 2235 ms); in the suite run 20/20, slowest 1462 ms. Saves reached only 40 to 45 a second (the save pool of 10 connections is full), so the suite's case "60 saves a second, one process" stops on its own check that the stream was reached (302 of 1542 saves found no free document). Every other case passes: 30/s slowest 559 ms, 20 typists 599 ms, two processes at 60/s 856 ms and 20 typists 464 ms. Whether one process must carry 60 saves a second is an owner question; the check is not loosened.
  - Long holder through the real store (`managed-store`): a 2.5 s read in another process, saves at 30/s; no quick-fail read and no save refused, slowest under 1.5 s, the change succeeds; with a 9 s read the change fails with `transaction-retry-required` (`55P03`). Without the bound: 1 of 9 quick reads refused, slowest 2356 ms.
  - Milestone 4 (`managed-write-routes`): under 30 saves a second, a removed grant gives 404 on the guest's next folder, document and write request and drops the room from Shared; a revoked session gives 401 on the next write. With the session lookups' revocation filter taken out the write answered 201. Grant half: no cache or remembered decision is involved. The folder and document reads and the write decide with facts loaded in their own transaction, the Shared listing reads its candidates from the grants (`listGrantedCandidates`), and the access tree cached by epoch holds folder structure only; taking out the epoch advance left the test green. With the policy's access decision taken out (`access()` in `server/managed/policy.mjs`, the grant rank against the minimum), the guest's next folder read answered 200 where 404 is expected; restored, 13 of 13 pass.
  - Milestone 5: a save alone takes 41 round trips; 41 to 43 during bursts.
* **Owner decision, milestone 3**: 60 saves a second counts with two server processes, where it passes. One process saturates its save pool of 10 connections near 40 a second, so the suite holds it to 40 a second ("40 saves a second, one process"); the two-second limit and 20 of 20 are unchanged. Milestone 3 reworded to match.
* **Milestones 1 and 3 met** (`node scripts/test-managed-db.mjs --suite managed-sharing-under-load`, throwaway PostgreSQL):
  - With `server/managed/postgres.mjs` at the base (before the fix): every loaded case fails, the first sharing change refused after about 5 s (30/s 5044 ms, 40/s 5039 ms, 20 typists 5247 ms, two processes at 60/s 5043 ms and 20 typists 5076 ms); 1 pass, 6 fail.
  - At head: 7 of 7 pass, 20/20 changes in every case. Slowest: 30/s 574 ms, 40/s one process 1151 ms, 20 typists one process 715 ms, 60/s two processes 774 ms, 20 typists two processes 462 ms. Round trips per save 41 to 42.
* **Review round 1 (opus wp-reviewer): PASS**, no blocking finding; its `pnpm gate` exit 0 in 359 s. Taken up from its non-blocking findings:
  - Unit tests in `scripts/tests/managed-request-cost.test.mjs`: an ordinary transaction still asks 3 times (9 statements), and the policy-lock statement takes the queue shared with `FOR SHARE` and alone with `FOR UPDATE`. With the advisory lock taken out of the statement, the second test fails; restored, 28 of 28 pass.
  - `docs/managed-storage.md` names the stall of a transaction opened while the same request already holds the queue shared.
  - Left open, recorded here: more than two concurrent changes in one process queue for the policy pool's two connections, up to the 3 s connection wait, and a connection wait that runs out is not asked again; the harness makes changes one after another. During bursts a save took 41 to 43 round trips against 41 alone; the cause of the extra two is not traced, and the suite asserts the save alone. The base failure of the two `managed-store` DG-582 subtests is argued from the diff (later shared reads join the long read), not run; the nightly DB proof runs them at head.
* **Review round 2 (opus, after the rebase onto 5045d17b9): PASS.** No transaction is opened inside another anywhere in `server/managed` (AST scan of 493 call sites); every hypothetical nesting is bounded by the 500 ms or 2 s lock timeout or the 3 s connection wait; `schemaServableNow` never touches the queue. Non-blocking: no unit test proves that a change runs on the policy pool with 500 ms; the `managed-store` suite covers it.
* **Landed** on main as one commit. `pnpm gate` on the rebased branch: every step green except one unit test, `whiteboard-leave-uploads`, red on main since DG-542 (b559c78d1, bisected) and unrelated to this item; fixed on main by its own commit (366027685), after which the file passes 34 of 34. DB suites run on this branch: `managed-sharing-under-load` 7/7, and per the builder `managed-store` 27/27, `managed-write-routes` 13/13, `managed-shutdown` 6/6. The full proof (`--db all`, `--full`) runs in the nightly supervisor proof.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-12-17

* **Initialization**: Created roadmap item [item.md](item.md).
