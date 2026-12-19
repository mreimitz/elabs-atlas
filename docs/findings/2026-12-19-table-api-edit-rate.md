# Table rows through the API: reads and the edit rate (2026-12-19)

**Verdict: through the Atlas API, every read target of DG-584 (table row store and table kind) is
met at 100,000 and 1,000,000 rows. The edit target is not met. 1,000 single-cell edits a second
for 60 s, with 20 sharing changes a minute, all succeed. The server keeps about 500 a second
on the reference machine.** That figure includes the three speed-ups the owner chose on
2026-12-19. Without them, the server kept 254 a second, and 1,374 edits were answered 503 and
retried. On the same day the owner decided to accept about 500 a second for this item and to
move the 1,000 goal to a later item of its own (log of DG-584).

This follows the SQL-level measurement of
[2026-12-18](2026-12-18-table-store-1m-measurement.md), which measured the store without the
API.

## What was measured

- **Script**: `scripts/table-api-bench.mjs --ephemeral`. It starts a throwaway hosted Atlas with
  its own database and ports, signs in test identities, and loads two tables through the API
  (the large one partly by SQL when `--load-large auto` finds the API too slow). Then it times
  the reads and runs the edit load.
- **Command** of every run below:
  `ATLAS_EPHEMERAL_DB_IMAGE=postgres:16.16 node scripts/table-api-bench.mjs --ephemeral
  --rows-large 1000000 --rows-small 100000 --edit-seconds 60 --edit-rate 1000
  --sharing-per-minute 20 --db-cpus 2 --db-memory 4g --json <file>`.
- **Reference machine** (owner decision of 2026-12-18): Apple M4 Max, 16 cores, 64 GB. The
  Docker VM has 12 CPUs, and the database container is held to 2 CPUs and 4 GB. The Atlas
  server runs on the host, not limited.
- **Reads**: the median of 5 through the API, warm, as one signed-in person.
- **Edits**: 16 browser sessions share a schedule of 1,000 single-cell changes a second for
  60 s (60,000 edits) over both tables. Beside them, a sharing change is made every 3 s.
  Each edit is one `PATCH` of one cell with its version. A 503 is retried as the client would
  retry it. "Kept" is the number of edits answered divided by the time until the last answer.

## Results

| Run | Code | Edits kept/s | First answers 503 | Server median | DB time median |
| --- | --- | --- | --- | --- | --- |
| Before the speed-ups | `cbe3fed87` | 253.9 | 1,374 | 3,858 ms | 30 ms |
| Prepared statements and the cached tree | `0be77ef6b` | 458.8 | 0 | 2,199 ms | 17 ms |
| All three speed-ups | `607f89679` | 502.9 | 0 | 1,993 ms | 14 ms |

- All 60,000 edits of every run were answered 200 in the end. All 20 sharing changes succeeded
  on the first attempt.
- The two runs after the speed-ups are a fair pair: the host's 1-minute load at their start was
  8.5 and 7.8. An earlier pair, started at loads of 20 and 5, gave 404 and 466 a second.
- "Server median" is the time a request spent in the server. Almost all of it is waiting for a
  database connection, because the schedule sends twice what the database can take. "DB time"
  is the request's own time in the database.
- The limit is the database's 2 CPUs. 1,000 edits a second needs about 2 ms of database CPU per
  edit. The runs above spend about 4 ms (2 CPUs divided by 503 edits a second, with the sharing
  changes and the readers counted in).

| Read (limit) | Before | Cached tree | All three |
| --- | --- | --- | --- |
| 100,000 rows: a page of 100 (20 ms) | 22.21 ms, **missed** | 10.58 ms | 8.07 ms |
| 100,000 rows: a sum (300 ms) | 57.06 ms | 47.85 ms | 50.97 ms |
| 1,000,000 rows: a page of 100 (50 ms) | 16.33 ms | 9.55 ms | 8.37 ms |
| 1,000,000 rows: a filter and sort (1 s) | 555.96 ms | 528.89 ms | 527.23 ms |
| 1,000,000 rows: a sum (1 s) | 391.99 ms | 381.63 ms | 388.52 ms |

## The three speed-ups

1. **Named prepared statements.** The statements an edit sends every time (the policy lock, the
   fact reads, the row write) are prepared once per connection under a name taken from their
   text. This saves the planning work on each edit. The rest of a transaction goes unnamed once
   it changes a planner setting. No named statement expands a whole table row, so an add-only
   migration cannot break a prepared plan. `ATLAS_DATABASE_NAMED_STATEMENTS=off` turns it off
   (`docs/managed-storage.md`).
2. **The cached folder tree for a write transaction that has not written yet.** The epoch's
   cached tree was used only by reads. A write transaction now uses it too until its first
   write statement.
3. **The browser session check merged into the row service's transaction.** On the five rows
   routes, a browser session is checked inside the service's own transaction instead of in a
   transaction of its own before it (`docs/managed-identity.md`). API keys keep the separate
   check.

Measured on their own, at 150 edits a second before the session change:
- database CPU per edit fell from 6.0 to 3.7 ms;
- planning per edit fell from 2.7 to 1.6 ms;
- statements per request fell from 17.1 to 13.1.

## What these numbers are not

- They are not production numbers. Production-sized hardware is a pilot step (DG-456).
- The edit latency the client saw (a median of 36 to 88 s) measures the queue that builds when
  twice the possible rate is sent. It is not the latency of an edit at a rate the database can
  take; at 150 edits a second the median was 9 ms.
- A sharing change waited behind the queue of edits: a median of 22 ms, but the slowest took
  26 to 38 s after the speed-ups (120 s before).
- The host was shared with other work. The runs were started below a load of 9, but the load
  rose during them (up to 13).

# Citations

- Raw results: `bench-full-baseline.json`, `bench-pg-only-2.json` and `bench-pg-session-2.json`
  in the session scratchpad of the run. They are not kept in the repository.
- [The SQL-level measurement](2026-12-18-table-store-1m-measurement.md)
- [DG-584 item](../../planning/Roadmap/completed/DG-584-table-row-store/item.md)
