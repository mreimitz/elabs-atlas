# Sorting and filtering by formula columns at 1,000,000 rows (2026-12-19)

**Verdict: one of the two DG-583 targets is met and one is missed.** Filtering a page by
`IF({due} < TODAY() + 7, "Soon", "") = "Soon"` answers in 433 ms (target 1.5 s). Sorting the
first page by `{rate} * {days}` answers in 1,790 ms, which misses the 1.5 s target by 290 ms
(19 %). Counting every row that filter keeps took 1,312 ms, but one of its five timed requests
failed without an answer, so that extra measurement is not proven. The machine was shared and
loaded during both runs (load average 10 to 15). Both formulas ran in the database through their
SQL form (`src/spec/formula/to-sql.mjs`); no value was worked out in JavaScript.

## What was measured

- **Script**: `scripts/table-api-bench.mjs --ephemeral` (DG-584's API benchmark), extended for
  DG-583. Every row gets three more cells: `rate` (1 to 97), `days` (1 to 30) and `due` (a date
  spread over 730 days from 2026-01-01). The table gets two formula columns: `price`
  (`{rate} * {days}`) and `when` (`IF({due} < TODAY() + 7, "Soon", "")`). Three new timings:
  - `large.formulaSort`: `GET .../rows?limit=100&sort=-price`.
  - `large.formulaFilter`: `GET .../rows?limit=100&filter=[{"key":"when","op":"is","value":"Soon"}]`.
  - `large.formulaCount`: `POST .../rows/query` with that filter. This is not one of the item's
    targets; it times the same filter over the whole table and is held to the same 1.5 s.
- **Command**: `ATLAS_EPHEMERAL_DB_IMAGE=postgres:16.16 node scripts/table-api-bench.mjs
--ephemeral --rows-large 1000000 --rows-small 1000 --load-large sql --deep-fraction 0.01
--edit-seconds 1 --edit-rate 10 --sharing-per-minute 0 --edit-sessions 1 --db-cpus 2
--db-memory 4g --json <file>`. The edit load is cut to a token run because this measurement
  is about reads; DG-584's edit figures are in
  [2026-12-19-table-api-edit-rate.md](2026-12-19-table-api-edit-rate.md).
- **Machine**: Apple M4 Max, 16 cores, 64 GB; Docker VM 12 CPUs. The throwaway database
  container (PostgreSQL 16.16, arm64) was held to 2 CPUs and 4 GB. The Atlas server ran on the
  host, not limited. The large table was loaded by SQL (500 rows through the API, the rest by
  SQL, then `ANALYZE`); the loaded-cells check passed.
- **Reads**: the median of 5 timed requests after 2 warm-ups, as one signed-in person, with the
  JSON answer read and parsed. On the day of the run, TODAY was 2026-12-19, so the filter kept
  491,829 of 1,000,000 rows.
- **Machine load**: other sessions shared the machine. Each run started once the 1-minute load
  average fell below 10, but it rose again during the reads.

## Results

| Timing                                              | Target   | Run 1 (`60c88e82e`)     | Run 2 (`deb7e336f`, rejected) |
| --------------------------------------------------- | -------- | ----------------------- | ----------------------------- |
| Page sorted by `price`                              | 1,500 ms | **1,790 ms (miss)**     | 2,924 ms                      |
| Page filtered by `when`                             | 1,500 ms | 433 ms                  | 469 ms                        |
| Count of that filter                                | 1,500 ms | 1,312 ms, 1 of 5 failed | 2,790 ms                      |
| Stored column: filter and sort (`large.filterSort`) | 1,000 ms | 581 ms                  | 598 ms                        |
| Stored column: sum (`large.sum`)                    | 1,000 ms | 407 ms                  | 409 ms                        |
| Load average during the reads                       |          | 13.7                    | 12.6                          |

Run 1 is the delivered code; the server code at the branch head is identical to it. Run 2
tried `OFFSET 0` on the formula's subquery so that each row works the formula out only once. It
was slower at the same load (the stored-column timings barely moved), so it was reverted.

The failed count request in run 1 got no HTTP answer at all (status 0 in the client; the
connection ended). The other four requests answered between 1,298 and 2,484 ms. Run 2 had no
such failure. The cause was not found.

## What would close the sort target

The sort works out `price` for all 1,000,000 rows and keeps the top 100 (a top-N sort). Each row
reads two cells from its JSON, checks their types and multiplies them. That costs about 1.2 s
more than a sort by a stored number. Two ways to answer the first page without touching every
row:

1. **An index on the expression**: an index on `(store_id, <the formula's SQL form>)` created
   when a formula column with a SQL form is saved, and dropped when that column changes. The
   first page then reads 100 index entries. Cost: one index for each sortable formula column,
   kept up to date on every row write. The row store is hash-partitioned, so the index lands on
   every partition.
2. **A stored generated value**: the formula's value written into the row when it is saved and
   indexed like a stored column. Cost: every write that changes an input column also rewrites
   the value, and a formula edit rewrites the whole table.

Either one also speeds up the whole-table count. Neither one is built here. The choice changes
the row store's schema and write path, so it belongs to a follow-up item or to an owner
decision on whether to accept 1.8 s.

## Not measured

- A formula without a SQL form. Up to 100,000 rows it is worked out in JavaScript; past that it
  is refused. Its speed at 100,000 rows was not timed.
- ALLROWS over 1,000,000 rows.
- A quiet machine. These figures come from load averages of 10 to 15. A quiet run is likely
  faster, but that was not shown.
