# Linked tables at 100,000 and 1,000,000 rows, through the API (2026-12-22)

**Verdict: both targets of DG-586 (links, lookups and add-ups between tables) are met on the
development Mac.** A page of 100 rows showing a value two links away reads in 18.6 ms at 100,000
rows (target: under 20 ms). A page sorted by a looked-up value takes 1.08 s at 1,000,000 rows
(target: under 2 s). The first measurement missed the page target with 26.4 ms; one query was
changed, described below. The margin on the page is small, and the reference machine of the owner
decision of 2026-12-18 was not used.

## What was measured

`node scripts/table-links-bench.mjs --ephemeral`: a throwaway hosted Atlas with PostgreSQL in
Docker held to 2 CPUs and 4 GB, on an Apple M4 Max with 16 cores, load 2 to 4. Times are whole
HTTP requests as a signed-in person: 2 warm-up reads, then 5 timed ones.

- Regions: 100 rows, with a plain column `lead`.
- Suppliers: 1,000 rows, each linked to a region; `lead` is looked up there.
- Points: 100,000 rows in one table and 1,000,000 in another, each linked to a supplier; `rate` is
  looked up one link away, `lead` two links away. Rows were added by SQL with the cells, links and
  counters an API add writes, without its change log.

Every answer was compared with the values worked out in the script.

## Results (milliseconds, median of 5, lowest to highest in brackets)

| Read | Before the change | After | Target |
| --- | --- | --- | --- |
| 100,000 rows: a page, two links deep | 26.4 (25.8 to 30.3) | 18.6 (15.1 to 22.3) | 20 |
| 1,000,000 rows: a page, two links deep | 33.4 (32.2 to 37.3) | 29.3 (27.7 to 41.2) | none |
| 1,000,000 rows: sorted by a value one link away | 1,120 (1,025 to 1,563) | 1,079 (1,064 to 1,123) | 2,000 |
| 1,000,000 rows: filtered by a value one link away | 807 (790 to 837) | 815 (805 to 861) | none |
| 1,000,000 rows: sorted by a value two links away | refused | refused | none |

Three further rounds of the first read gave medians of 16.8, 15.9 and 15.8 ms after the change
(24.5, 24.2 and 24.1 before it). A page of a plain table took about 7 ms in the same rounds.

The refusal is the documented one (`too-large-to-sort`): past 100,000 rows the database sorts
through one link only. The column menu says so before anyone tries.

## What was changed

The trace of one request showed a third of its time (8 ms) in one query: it scanned up to 100,001
rows only to learn whether the table is past the size where some columns cannot be sorted. The
table's own row counter now settles that for a table within the size; the rows are counted only past
it. The rest of the time is about 20 short queries one after another: opening each of the two linked
tables with its access check takes about 2.5 ms, each read of linked rows about 1 ms.

## What these numbers are not

- Not the reference machine, not a production database, and not several people at once.
- Not the browser: the time to draw the page is not in them.
- Not a chain longer than two links.
