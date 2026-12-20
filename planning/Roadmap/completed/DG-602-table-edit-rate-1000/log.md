# Table edits at 1,000 a second Update Log

## 2026-12-20

* **Milestone 3, the measurement, and the owner's target (2026-12-20)**: two full-size runs
  (finding `docs/findings/2026-12-20-table-edit-rate-after-dg602.md`). On `13ad53c53`, at host
  load about 7, every one of 60,000 edits succeeded and the server kept 755 a second, with 1,353
  first-try 503s that all succeeded on retry. On main `fb501e216`, at host load 12 to 17 (a
  backup process near 96% of a CPU), it kept 478 a second; that run is recorded as overload. The
  ceiling is the table's one `table_stores` record, which every row write locks and takes its
  change number from, so one table's edits run one after another. The owner chose option (b) on
  2026-12-20: the target is about 750 single-cell edits a second on one table, and no
  group-commit item is opened. Milestone 3 is reworded to that target and ticked. Retired into
  DC-08 by this commit, with the 1,000 target and the first-try 503s as the deviation.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).

* **Slice 1, profile (2026-12-19)**: base `32fc014dcb`. The bench gained `--profile`
  (`scripts/table-api-bench.mjs`): the throwaway database starts with `pg_stat_statements`
  (`ATLAS_EPHEMERAL_DB_PROFILE=1`, `scripts/dev-managed.mjs`), and the summary adds the
  database container's CPU per answered edit (its cgroup `cpu.stat`) and every statement's
  calls, execution and planning time per edit. Run: 100,000 and 10,000 rows, 150 edits a
  second for 60 s over 16 sessions, 20 sharing changes a minute, database held to 2 CPUs and
  4 GB, host load 10.6 at start. All 9,000 edits answered 200 at first try; server median 9 ms.

  | Where | ms of database time per edit |
  | --- | --- |
  | Container CPU, all of it | 4.05 |
  | Planning, all statements | 1.76 |
  | Execution, all statements | 1.84 |
  | Rest (protocol, commit, write-ahead log) | about 0.45 |

  | Statement (source) | Calls per edit | Plan | Exec |
  | --- | --- | --- | --- |
  | Policy facts set read, recursive (`repositories/read-models.mjs`, `setSqlText`) | 1.01 | 0.90 | 0.22 |
  | Guarded row write, two credential variants (`table-rows.mjs`, guard `g`) | 1.00 | 0.53 | 0.78 |
  | Folder tree batch with owners and byte sizes (`read-models.mjs`) | 1.01 | 0.14 | 0.30 |
  | Byte sizes through `canonical_catalog_json`, nested | 14.1 | 0 | 0.29 |
  | Session with its person, batch (`read-models.mjs`) | 1.01 | 0.16 | 0.11 |
  | Policy epoch lock, shared | 1.02 | 0 | 0.08 |

  Every hot statement was planned on every call (plans equal calls), so the named
  statements of DG-584 save the parse but not the plan. Planning is the largest part. The
  plan for slice 2: keep a cached plan for these statements, then cut the byte counting an
  edit does not need, without loosening any rights check, the version check or a size bound.

* **Slice 2, cached plans (2026-12-19)**: base `7e4acf5c24`, branch `wp/DG-602`.

  Cause. With `plan_cache_mode` at `auto`, PostgreSQL plans a named statement custom five
  times, then keeps a generic plan only when its estimate costs no more than the custom
  average. Probe on the bench database (`PREPARE`, eight `EXECUTE`s each): the facts set read
  and the guarded row write stayed custom every time (0 generic, 8 custom), because the
  generic estimate assumes ten array elements and every `table_rows` partition (set read
  custom cost 3,724 to 10,564, generic 20,949 to 27,791; guard 1,019 against 1,211). The
  generic plan is cheaper to run all the same. The folder seed, the session recheck and the
  token read were sent unnamed (row `*`, `ROW_STAR_READS`), so they were planned on every
  call whatever the mode.

  Change.
  - A table row edit (add, change, remove) runs `store.transaction(fn, {genericPlans: true})`
    (`server/managed/table-row-services.mjs`, `WRITE_OPTIONS`). The store folds
    `set_config('plan_cache_mode','force_generic_plan',true)` into that transaction's policy
    lock statement (`server/managed/postgres.mjs`, `GENERIC_POLICY_LOCK_STATEMENTS`): no extra
    round trip, and the setting ends at commit or rollback. No other transaction changes it;
    with `ATLAS_DATABASE_NAMED_STATEMENTS=off` it is never sent. Per-transaction only: no
    database or role setting, no migration.
  - `SEED_FOLDERS_SQL` and `SESSION_SUBJECT_SQL` (`repositories/read-models.mjs`) list their
    columns and are named; each returns its row's width, and a row of another width (a later
    add-only migration) falls back to the reads it replaces.
  - Byte counting is not cut: the canonical byte values feed the read-budget charges, and
    changing `canonical_catalog_json` needs a migration. No size bound changed.

  Pool mode. Atlas assumes a direct connection or a session-mode pool
  (`docs/managed-storage.md`). Prepared statements need that; the generic-plan setting does
  not, since `set_config(..., true)` is transaction-local and so safe behind a
  transaction-mode pooler, where `ATLAS_DATABASE_NAMED_STATEMENTS=off` also stops sending it.

  Cold case, throwaway database (rolled back): 50,005 documents, 20,044 folders, a table at
  the bottom of a 40-folder chain, 1,001 table grants, 208,007 folder grants, 50 owners per
  chain folder. `EXPLAIN (ANALYZE, BUFFERS)`, second run of each, warm cache:

  | Statement | Mode | Root node estimate | Buffers | Plan ms | Exec ms |
  | --- | --- | --- | --- | --- | --- |
  | Facts set read | custom | Nested Loop Left Join cost=3730..13558 | shared hit=1027 | 1.089 | 2.863 |
  | Facts set read | generic | Nested Loop Left Join cost=21021..30850 | shared hit=1027 | 0.023 | 2.911 |
  | Folder seed | custom | WindowAgg cost=15769..16262 | shared hit=636 | 0.257 | 425.5 |
  | Folder seed | generic | WindowAgg cost=161..275 | shared hit=6479 | 0.040 | 334.9 |
  | Guarded write | custom | Result cost=1019 | shared hit=165 | 1.062 | 1.529 |
  | Guarded write | generic | Result cost=1212 | shared hit=165 | 0.053 | 0.875 |

  Same plan shape and buffers for the set read and the guard; the generic plan does not hurt
  the cold case. The folder seed's 330 to 425 ms there is the byte counting over about 8,000
  grants, the same in both modes (existing behaviour, not this change).

  Checks: unit tests `managed-store-plans` (8 pass), `managed-session-subject-read` (9),
  `managed-set-reads` (20) and 21 other files reaching the changed modules, one at a time,
  all green except `managed-mcp` (1 fail: the default `tools/list` is 61,468 bytes against a
  60 KB budget, failing the same way with this change reverted; not from this slice). Revert
  proof: with `postgres.mjs` and `table-row-services.mjs` reverted the three new
  `managed-store-plans` tests fail; with the two statements unnamed the named-statement test
  fails; with all three modules reverted the two session tests fail. One database run, 8
  suites green (`managed-store` with the new DG-602 subtest, `managed-identity`,
  `managed-facts-reads`, `managed-statement-budget`, `managed-read-differential`,
  `managed-write-statement-budget`, `managed-table-rows`, `managed-table-rows-api`, the last
  holding the stale-version `cell-changed` and missing-right `forbidden` refusals).

  After numbers (rebased on `5e5f40d110`, light profile: 100k and 10k rows, 150 edits a second
  for 60 s, 16 sessions, 20 sharing changes a minute, database at 2 CPUs and 4 GB, same
  command as slice 1). Two runs, both exit 0, all 9,000 edits answered 200:

  | Measure | Slice 1 | Run 1 (18:01) | Run 2 (18:24) |
  | --- | --- | --- | --- |
  | Database CPU per edit | 4.05 ms | 2.57 ms | 2.02 ms |
  | Planning per edit | 1.76 ms | 0.07 ms | 0.06 ms |
  | Execution per edit | 1.84 ms | 4.75 ms | 2.36 ms |
  | Statements per edit | 26.3 | 26.3 | 26.3 |
  | Server median, edit | 9 ms | 7 ms | 6 ms |
  | 10k-row add (API) | 33,715 rows/s | 45,249 rows/s | 29,907 rows/s |
  | 100k-row add (API) | 33,907 rows/s | 43,394 rows/s | 22,709 rows/s |
  | Host load at the edits | 10.4 | 8.2 | 19.1 |

  Both runs had one stall of the bench itself. Run 2 sampled the database's busy sessions
  every 200 ms (`pg_stat_activity`, new in the bench's `--profile`). The bench sent nothing
  for up to 6.5 s (lag from schedule), in seconds 8 to 13 no edit completed, and the database
  had no active session then. The slowest database time of any edit was 160 ms, while the
  server's slowest answer was 1,454 ms. The host load rose to 19 to 21 during the run (other
  sessions' work), so the stall was the machine starving the bench's own process. The
  backlog then arrived at once (1,001 in flight). Only in that burst, seconds 14 to 16, did
  edits wait on each other (`Lock:tuple` and `Lock:transactionid`, the one store row each
  edit's change number is drawn from). That burst also explains run 1's higher execution
  time (482 in flight, 22 first-try 503s). Outside the stall both runs kept 150 a second.

  The bulk adds are not slower than in slice 1: faster in run 1 and within the host noise in
  run 2, which was measured at load 17 to 21 against slice 1's 10.6. So the generic-plan
  setting stays transaction-wide (the scoped fallback was not needed).

  Milestone 2 is met: database CPU per edit is 2.0 to 2.6 ms, against 4.05 ms in slice 1,
  with the same 26 statements and every rights check and the version check unchanged. The
  1,000-a-second measurement (milestone 3) runs on the supervisor's queue tonight, after
  the nightly proof:
  `ATLAS_EPHEMERAL_DB_IMAGE=postgres:16.16 node scripts/table-api-bench.mjs --ephemeral
  --rows-large 1000000 --rows-small 100000 --edit-seconds 60 --edit-rate 1000
  --sharing-per-minute 20 --db-cpus 2 --db-memory 4g --profile --json <file>`.
  One risk to watch there: every edit draws its change number from the table's one store
  row, so at 1,000 a second the hold time of that row lock sets the ceiling.

  Rebase re-check on `5e5f40d110`: main's table change since the base (DG-594, restore)
  adds new routes and one filter on the copy path, not on the edit path. Unit tests
  `managed-store-plans` (8), `managed-session-subject-read` (9), `managed-set-reads` (20),
  `dev-managed` (38), `table-api-bench` (5), `managed-statement-names` (12) and
  `managed-revocation-window` (29) green, one at a time.
