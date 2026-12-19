# The shared table row store at one million rows (2026-12-18)

**Verdict: at the database level, the shared row store of the draft contract meets every
read and write target at 1,000,000 rows in one table and 10,000,000 in the store, with room to
spare.** The closest target is the sort by a looked-up value: 0.78 to 0.85 s against 2 s. The
large-table path of the contract, section 4.5 (a table of its own behind the same interface),
is therefore not triggered by these SQL-level numbers; the API run of a later deliverable
confirms or overturns that. **They are SQL-level numbers through a
node-postgres pool, not through the Atlas API, which does not exist yet.** The API run, the
reference machine and production-sized hardware remain open (see "What these numbers are not").
This is the measurement milestone of DG-584 (table row store and table kind).

## What was measured

- **Store**: the contract's section 4.2 shape. `table_rows` is hash-partitioned by `store_id`
  into 32 partitions, with `position numeric`, `cells jsonb`, `version int` and the audit
  columns, and primary key `(store_id, id)`. `table_links` holds the link index,
  `table_row_changes` the append-only change log with a gapless `seq` per store, and
  `table_stores` the per-store counter. Minimal `policy_state`, `sessions`, `subjects` and
  `documents` tables give the write guard something real to recheck.
- **Data**: 10,000,050 rows in 893 stores. They are one table of 1,000,000 rows, one of 100,000
  rows, a customers table of 10,000 rows and a regions table of 50, plus 889 filler tables of
  10,000 rows each. A measured row has 8 plain cells (text, choice, number, date, person, check,
  note) and a link to one customer, and each customer links to a region. About 225 bytes of
  `cells` a row. One number cell in every 100,000 rows is `{"v": "about 12", "bad": true}`, so
  the 1M table has 10 marked values and the 100k table has 1. There are 1,110,000 links in
  `table_links`. The filler tables have no link column.
- **Loading**: `INSERT … SELECT … generate_series`, indexes built afterwards, then
  `VACUUM ANALYZE` (the contract requires `ANALYZE` after a large import).
- **Whole-table queries** (filter, sort, sum, lookup sort) run as the contract says. Each is one
  transaction with `SET LOCAL enable_nestloop = off; SET LOCAL jit = off`, which is 3 round
  trips counted in the time.
- **Timing**: wall time in the client, including every round trip a question needs. Each read
  is warmed twice and timed 5 times; the table gives the median, and the raw file has min and
  max. Warm cache.
- **Edits**: one guarded statement per single-cell edit, in one round trip. The statement does
  four things:
  - It takes the `atlas.policy-queue` advisory lock shared and the policy row `FOR SHARE`, as
    every Atlas transaction has done since DG-582 (sharing changes no longer starved by saves).
  - It rechecks the policy epoch, the session (version, revoked, expiry), the person (not
    suspended) and the document (not in Trash).
  - It locks the row and compares its version.
  - It bumps the store's `change_seq` and appends the change with before and after values.

  The edits go to distinct rows of the 1M table, all through the one store counter. Alongside,
  a pool of 2 connections makes the sharing changes the way DG-582 does: the exclusive
  advisory lock plus `FOR UPDATE`, `epoch + 1`, 500 ms lock wait, up to 10 attempts. A writer
  whose guard is refused because the epoch moved rereads the epoch and retries.

## Machine

|            |                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host       | Apple M4 Max, 16 cores, 64 GB RAM, macOS 26.7.3 (Darwin 25.6.0, arm64)                                                                                                                                                                      |
| Docker     | Docker Desktop VM, 12 CPUs, 37.4 GiB, kernel 6.12.76-linuxkit, local SSD                                                                                                                                                                    |
| PostgreSQL | 16.16 (`postgres:16.16`, aarch64, native)                                                                                                                                                                                                   |
| Client     | Node 22.22.0, `pg` 8.23.1, pool of 10 (Atlas's default) plus a policy pool of 2                                                                                                                                                             |
| Settings   | Image defaults except `max_wal_size = 4GB`: `shared_buffers` 128 MB, `work_mem` 4 MB, `effective_cache_size` 4 GB, `max_parallel_workers_per_gather` 2, `synchronous_commit` on, `random_page_cost` 4, `jit` on (off per whole-table query) |
| Run 1      | Container without limits                                                                                                                                                                                                                    |
| Run 2      | `--cpus=2 --memory=4g`, roughly the size of a small managed database server                                                                                                                                                                 |
| Load       | The machine was shared with other sessions. One-minute load was 6 to 11 at the start of each phase.                                                                                                                                         |

The local `postgres:16` tag on this Mac is an **amd64** image, which Docker runs emulated. A
first smoke run on it was about twice as slow on writes. The benchmark therefore pins the
native `postgres:16.16`. `pnpm dev` and the DB suites use `postgres:16` (see
`scripts/dev-managed.mjs`), so on this machine they may run an emulated PostgreSQL. That is a
side observation, not checked further here.

## Results against the targets

Medians of 5 in ms. "1M" is the 1,000,000-row table and "100k" the 100,000-row table, both
inside the 10,000,000-row store.

| Target (DG-584 acceptance; contract section 11)                                                       | Limit       | Run 1                      | Run 2 (2 CPUs, 4 GB)       | Result           |
| ----------------------------------------------------------------------------------------------------- | ----------- | -------------------------- | -------------------------- | ---------------- |
| 100k: page of 100 rows                                                                                | 20 ms       | 0.91                       | 0.90                       | pass             |
| 100k: page of 100 rows, two links deep (page, then customers by id, then regions by id: 3 statements) | 20 ms       | 2.40                       | 2.24                       | pass             |
| 100k: sum of a number column, type-checked (`marked: 1`)                                              | 300 ms      | 27.98                      | 32.09                      | pass             |
| 1M: page of 100 rows, first page                                                                      | 50 ms       | 0.81                       | 0.75                       | pass             |
| 1M: page of 100 rows at row 500,000, keyset cursor                                                    | 50 ms       | 0.70                       | 0.64                       | pass             |
| 1M: filter (`status = Open` and `amount > 5000`) and sort by `amount`, first 100                      | 1,000 ms    | 80.13                      | 121.98                     | pass             |
| 1M: sum of a number column, type-checked (`marked: 10`)                                               | 1,000 ms    | 145.57                     | 250.32                     | pass             |
| 1M: sort by a looked-up value (the customer's name), first 100, general way                           | 2,000 ms    | 784.55                     | 847.32                     | pass             |
| 1M: the same, sorted over `table_links`, then 100 rows by id (2 statements)                           | 2,000 ms    | 216.75                     | 219.58                     | pass             |
| Edits: 1,000 single-cell edits a second for 60 s                                                      | all succeed | 60,000 of 60,000, 999.97/s | 60,000 of 60,000, 999.98/s | pass (SQL level) |
| ... while 20 sharing changes a minute succeed                                                         | all succeed | 20 of 20, first attempt    | 20 of 20, first attempt    | pass (SQL level) |

Every type-checked sum skipped the marked values and counted them. The sum over the 1M table
returned `marked: 10, n: 1000000`, and over the 100k table `marked: 1`.

## Other numbers (no target)

| Question                                                                          | Run 1             | Run 2             |
| --------------------------------------------------------------------------------- | ----------------- | ----------------- |
| Round trip `SELECT 1`                                                             | 0.42              | 0.38              |
| 100k: page at row 50,000 by `OFFSET`                                              | 6.39              | 5.28              |
| **1M: page at row 500,000 by `OFFSET`**                                           | **60.63**         | **67.36**         |
| 100k: filter and sort                                                             | 20.47             | 21.85             |
| 100k: filter and sort with the count of all matches (12,498)                      | 26.12             | 28.71             |
| 1M: filter and sort with the count of all matches (124,999)                       | 128.37            | 177.70            |
| 100k: group by person (40 groups) and sum, type-checked                           | 65.63             | 65.38             |
| 1M: group by person and sum, type-checked                                         | 462.36            | 609.86            |
| 100k: sort by looked-up value, general way / over `table_links`                   | 91.97 / 21.69     | 93.58 / 26.41     |
| 100k / 1M: sort by looked-up value, general way, page at the middle               | 132.92 / 1,290.22 | 139.19 / 1,325.98 |
| 100k / 1M: sort by looked-up value, starting from the customers table, first page | 255.17 / 131.98   | 378.54 / 142.70   |

Edits in detail:

|                                                         | Run 1                           | Run 2                      |
| ------------------------------------------------------- | ------------------------------- | -------------------------- |
| One edit alone, p50 / p95                               | 0.70 / 1.07 ms                  | 0.52 / 0.69 ms             |
| 10 writers without pause (the whole pool), 10 s         | 3,891 a second                  | 4,021 a second             |
| Paced 1,000/s for 60 s: slowest and fastest full second | 998 / 1,003                     | 998 / 1,003                |
| Latency from the scheduled time, p50 / p95 / p99 / max  | 0.41 / 1.64 / 8.22 / 77 ms      | 0.56 / 1.81 / 2.58 / 46 ms |
| Sharing change, p50 / max                               | 1.81 / 11.63 ms                 | 1.79 / 5.37 ms             |
| Guard refused after an epoch change, then retried       | 35                              | 35                         |
| Change log after the run                                | gapless, `seq` = rows = counter | same                       |

The guard checks behaved as the contract asks. An edit with a stale row version was not
applied, and the statement returned the current value (what the `cell-changed` 409 carries). An
edit on a revoked session was not admitted.

## Indexes needed

- `table_rows` primary key `(store_id, id)`: fetching rows by id (links, keyset ties, edits).
- `table_rows (store_id, position, id)`: pages and keyset cursors. The plan for a deep keyset
  page is a plain index scan, 0.05 ms in the database.
- `table_links` primary key `(store_id, row_id, column_key, target_row_id)`: the sort over the
  link index.
- `table_links (target_store_id, target_row_id)`: the other direction. Only the "start from the
  customers table" variant used it here.

No index inside `cells` (the contract forbids one), and none was needed. Filter, sort, sum and
group are a parallel sequential scan of the partition that holds the table (2 workers), with a
top-N sort where there is a sort. The general-way sort by a looked-up value is a merge join. At
the default `work_mem` of 4 MB, it sorts the 1M rows by link id **on disk (about 265 MB
written per query)**.

## Sizes on disk

|                                                                                                     |                                                   |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `table_rows`, all 32 partitions, 10,000,050 rows                                                    | 4.20 GB (3.11 GB heap and TOAST, 1.09 GB indexes) |
| `cells` of the 1M table (`pg_column_size`)                                                          | 225 MB                                            |
| Partition holding the 1M table (`table_rows_p3`, 1,300,000 rows: the 1M table and 30 filler tables) | 605 MB with indexes                               |
| `table_links`, 1,110,000 links                                                                      | 225 MB with indexes                               |
| Database                                                                                            | 4.43 GB                                           |
| Load: rows / indexes / `VACUUM ANALYZE`                                                             | 55 s / 37 to 39 s / 5 s                           |

GB here is 10^9 bytes.

## What these numbers are not

- **Not through the API.** The acceptance list asks for times measured through the API. These
  are times through a node-postgres pool on the same machine. They leave out HTTP, the session
  check, the policy decision, JSON encoding and the AEAD cursor. None of that was measured, so
  no API number is claimed. The margins are wide for reads: a page took 0.8 ms of a 50 ms
  budget, a sum 0.15 to 0.25 s of 1 s, and a lookup sort 0.85 s of 2 s. For edits, the open
  question is whether one Atlas process can serve 1,000 authenticated HTTP requests a second;
  the database took 1,000 a second at about 25 % of what the pool reached unpaced. Here a
  refused guard costs one epoch read, while in Atlas it costs a new policy decision (35 a minute
  at this rate). The full-API edit run belongs to a later deliverable of DG-584.
- **The reference machine is not defined.** The contract and DG-584 name a reference machine
  but no document in the repository says which one. Run 2 (2 CPUs, 4 GB) is a stand-in for a
  small managed database, not a measurement of one. It ran on local NVMe, with the client on
  the same machine and a round trip of 0.4 ms. A managed database has network storage with an
  IOPS budget and a longer round trip, and a page two links deep makes 3 round trips. With
  under 4 GB of memory a cold 1M table would be read from disk. Cold-cache times were not
  measured.
- **One reader at a time.** No concurrent readers during the reads, and no reads during the
  edits.
- **Small rows.** About 225 bytes of `cells` a row. Scans grow with the table's bytes. A table
  at the 1 GB limit holds about 4 times the measured 225 MB of cells, so by a linear estimate
  (unmeasured) the 1M sum would take about 0.6 to 1.1 s and the filter and sort about 0.32 to
  0.49 s. The sum is then at the 1 s target. Rows over about 2 KB are moved to TOAST, which makes
  reading a cell dearer, and wide rows were not measured.
- **Statistics are fresh.** `ANALYZE` ran after the load. The fresh-table trap of RS-45 study 1
  (a row-by-row join chosen on stale statistics) was not exercised.
- **No rights in the reads.** The page, filter and sum queries carry no `private_answer`
  predicate, no hidden-column projection and no policy predicate; the API read adds them.
- **Best-case layout.** Each table was loaded in one piece and in position order, and no read
  ran after the edits. Real tables get interleaved inserts, dead tuples from edits and moved
  rows, so a page of 100 touches more heap pages than here.
- **The edits are the easy kind.** Each edit changes one cell of a different row. Clashes on
  the same row were checked once for correctness but not under load.

## What this means for DG-584

Owner decisions of 2026-12-18 on these numbers: build on the shared store; the reference
machine is this Mac (Apple M4 Max) with the database held to 2 CPUs and 4 GB, as in run 2. The
same targets are measured again through the API before DG-584 closes.

- The large-table path is **not needed** on these numbers. The contract's estimate (section
  4.5: a sort by a looked-up value "up to 2.5 s, which is too slow") came from scaling the
  100,000-row numbers tenfold. Measured, it is 0.78 to 0.85 s the general way and 0.22 s over
  `table_links`.
- **Deep pages must use the keyset cursor.** A page at row 500,000 by `OFFSET` takes 61 to
  67 ms, which misses the 50 ms page target; by keyset it takes 0.7 ms. The contract's AEAD
  cursors should carry `(position, id)` of the last row, never an offset.
- **Sort by a looked-up value**: use the link index where it applies, since it took 0.22 s
  against 0.8 s. The general way spills to disk at the default `work_mem`. If the general way
  stays, a `SET LOCAL work_mem` for that query is worth measuring (not done here). A middle page
  of the general way takes 1.3 s.
- **Writes**: one guarded statement per edit holds 1,000 a second for 60 s on one table, at
  about a quarter of what the pool can do. The store counter row is not a bottleneck at this
  rate. Sharing changes go through on their first attempt.
- **If the API run later misses a target**, the large-table path would need these parts (none
  built):
  - a `table_stores` field naming where the store's rows live;
  - a move that copies a store's rows and changes into a table of its own under the store's
    lock, keeping `change_seq` continuous;
  - the row API's queries dispatching by that field;
  - typed columns or expression indexes, allowed only on such a table, for the columns people
    sort and filter by.

  The owner decides whether to build it.

## Reproduce

From the repository root, with Docker running, after `pnpm install` and
`docker pull postgres:16.16` (check that `docker image inspect postgres:16.16` shows the
machine's architecture):

```sh
node planning/Research/RS-45-user-tables/outputs/2026-12-18-table-storage-bench-1m.mjs --docker
BENCH_DOCKER_ARGS="--cpus=2 --memory=4g" node planning/Research/RS-45-user-tables/outputs/2026-12-18-table-storage-bench-1m.mjs --docker
```

Each run takes about 4 minutes. It takes the machine's heavy lock and waits until the
one-minute load is below 12. It starts a throwaway container (`atlas-rs45-bench-<random>` on a
free loopback port) and removes it at the end, also on failure or interrupt. The JSON goes to
standard output (and to `OUT` if set). The raw output of both runs, including query plans, is
in `planning/Research/RS-45-user-tables/outputs/2026-12-18-table-storage-bench-1m-results.json`.
