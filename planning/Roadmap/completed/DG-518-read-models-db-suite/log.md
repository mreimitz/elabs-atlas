# Read-models DB suite: XID bump too small when it runs alone or first Update Log

## 2026-12-06

* **Retirement check (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: the last milestone (the suite passes alone and inside the whole DB run) is met: the fix is 69d815c60 and the supervisor's green `--db all` stamps on 610cfc7dc, 1659c7f0e and 651284d8c all contain it (git merge-base --is-ancestor 69d815c60 on each). The 2026-12-05 run log records the 610cfc7dc run as green (3728 s).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-12-02

* **Initialization**: Created roadmap item [item.md](item.md).
* **Reproduced and fixed (test only).** Alone on 531a5d42, subtest 21 failed: the fresh server stood at 1727 after the restore, past the proposal's creation xid 1682. The subtest now measures a full restore's cost on the fresh server with a probe restore and allocates source IDs past its current ID plus twice that cost plus 500. Alone after the fix: 22 of 22 pass. Whole-run proof left to the test supervisor.
