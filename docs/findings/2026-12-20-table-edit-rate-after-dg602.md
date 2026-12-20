# Table edits through the API after DG-602 (2026-12-20)

**Verdict: after DG-602, one table keeps about 750 single-cell edits a second on the reference
machine, against about 500 before it. The original target of 1,000 a second is not met.** All
60,000 scheduled edits succeed, but some are first answered 503 and succeed on retry. On
2026-12-20 the owner lowered the target to about 750 single-cell edits a second on one table, and
DG-602 closes on that target.

This repeats the measurement of [2026-12-19](2026-12-19-table-api-edit-rate.md), which kept about
503 edits a second. The command and the machine are the same.

## What was measured

- **Command**: `ATLAS_EPHEMERAL_DB_IMAGE=postgres:16.16 node scripts/table-api-bench.mjs
  --ephemeral --rows-large 1000000 --rows-small 100000 --edit-seconds 60 --edit-rate 1000
  --sharing-per-minute 20 --edit-sessions 16 --db-cpus 2 --db-memory 4g --json <file>`. The
  first run below added `--profile`.
- **Reference machine** (owner decision of 2026-12-18): Apple M4 Max, 16 cores, 64 GB. The
  Docker VM has 12 CPUs, and the database container is held to 2 CPUs and 4 GB.
- **Edits**: 16 sessions share a schedule of 1,000 single-cell changes a second for 60 s, with a
  sharing change every 3 s. A 503 is retried as a client would retry it. "Kept" is the number of
  edits answered divided by the time until the last answer.

## Results

| Run | Code | Host load at the edits | Edits kept/s | First answers 503 | Server median, p95 | DB time median |
| --- | --- | --- | --- | --- | --- | --- |
| After DG-602's cached plans | `13ad53c53` | 7.4 | 755 | 1,353 | 1,219 ms, 1,779 ms | 9 ms |
| Main after the schema fix | `fb501e216` | 10.3 to 17.1 | 478 | 7,003 | 1,574 ms, 5,974 ms | 12 ms |

Every edit and every sharing change succeeded in both runs.

The second run is recorded as overload, not as the rate. A backup process used about 96% of a CPU
during the run, and the host load was 12 at the start, 17 during the reads and 10 at the edits.
The edit path did not change between the two commits apart from the schema fix, which changes how
one statement reads the session row, not how many statements an edit sends.

The first run profiled the database. Each edit cost 2.08 ms of database CPU over 26.4 statements,
with 6.6 ms of execution time. Sampled every 200 ms, the database's busy sessions waited on
`Lock:tuple` 957 times and `Lock:transactionid` 610 times, against 477 samples on the CPU and 64
on `IO:WALSync`.

## Why the rate stops near 750

Every row write takes the table's one record in `table_stores` with `FOR NO KEY UPDATE` and draws
the next change number from it (`server/managed/table-rows.mjs`). Edits to one table therefore run
one after another, each holding that lock through its own commit. CPU per edit is no longer the
limit; the lock waits are. Batching the edits of one table into one commit could raise the rate,
but the owner chose not to open that work.

## Reads in the same runs

Every read target was met in the first run, including the large table's filter and sort at a
median of 906 ms against a 1,000 ms limit. In the overloaded second run that read's median was
1,500 ms, so it failed. It needs a run on a quiet machine before anyone acts on it.

## Not measured here

- The sharing change that took 15 s in the first run and 28 s in the second. Its trace is queued
  as a separate run.
- Production-sized hardware: DG-456 keeps the line "The table targets measured through the API on
  production-sized hardware" (from DG-584).
