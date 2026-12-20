# Formula module shared by charts and tables Update Log

## 2026-12-20

* **Box audit and retirement** (lead session, on main `4f116b537`; no checks run, owner decision 2026-12-20 14:02: one test run per batch). Every milestone landed in `4daf7846b` (tool contract 5.35.0, API contract 1.129.0), with the sort-once change (`dd92d8978`) inside it:
  * Definition with `formula` and its derived kind: `src/spec/table-formula.mjs`, `server/managed/table-define.mjs`; tests `table-formula`, `table-define`, `managed-table-kind`.
  * Reading rows with `evaluateColumn` and `hidden-source`: `src/spec/table-formula.mjs`, `server/managed/table-row-services.mjs` (`refuseHidden`, `hiddenColumns`); tests `table-formula-services`, `managed-table-formula` (database).
  * `to-sql.mjs` used by the rows page and `POST .../rows/query`: tests `formula-to-sql`, `formula-to-sql-conformance` and `managed-table-formula-query` (database).
  * 100,000-row limit and `too-large-to-sort`: `server/managed/table-rows.mjs`; tests `managed-table-formula-query`, `managed-mcp-table-define`.
  * Circles refused at save (`circle`): `src/spec/table-formula.mjs`, `server/managed/table-define.mjs`; tests `table-formula`, `managed-mcp-table-define`.
  * `order-function` and `ALLROWS` once per read (JavaScript up to its row limit, the database beyond): `server/managed/table-row-services.mjs`, `server/managed/table-rows.mjs`.
  * MCP `define`, `describe`, `query`: `server/managed/mcp/table-tools.mjs`; tests `managed-mcp-table-define`, `managed-mcp-table`; `docs/managed-mcp.md` 5.35.0 paragraph and the `tables.md` skill reference.
  * Targets at 1,000,000 rows: the filter answered in 433 ms (finding 2026-12-19) and the sorted first page in 1421 ms after sort-once (A/B above), both within 1.5 s. The count re-measure on a quiet machine is not a target of this item.
* **Closed by decision**:
  * Lists from a cell with several links and from a lookup, and the acceptance rows that need them (`SUM` over a two-link list; Eva's `hidden-source` through a lookup into Suppliers), come with the link columns of [DG-586](../../DG-586-table-links-and-colour/item.md), which also holds sorting and grouping by a list-kind formula (moved 2026-12-19).
  * The column menu's words for a table too large to sort, and the formula card with the first row's result, are the table editor's: [DG-585](../../DG-585-table-editor/item.md) (its column card milestone names this item). The server answers the words; the browser part is DG-585's by this item's Scope.
  * The fresh assistant session over MCP needs a live hosted server and a new assistant session: moved to [DG-456](../../DG-456-pilot-acceptance/item.md).
* **Retired** into DC-08 (managed platform) with these deviations and gaps.

* **Sort-once A/B** (branch `wp/DG-583-sort-once`, base `93dad8957`, change `dd92d8978`): a formula column is worked out once a row when rows are sorted, filtered or counted. The morning bench read a large formula count of 1914 ms, against 1272 ms the night before, so both trees were measured back to back on one machine with `node scripts/table-api-bench.mjs --ephemeral --edit-seconds 1 --sharing-per-minute 0`. Medians of 5 reads at 1,000,000 rows, base against change:
  * Count: 1913 against 1867 ms. There is no regression. Both are over the 1500 ms target at this load.
  * Sort: 3070 against 1421 ms.
  * Filter: 699 against 663 ms.
  * At 100,000 rows: count 228 against 196, sort 381 against 162, filter 101 against 108 ms.
  * Load average during the reads was 13.5 (base) and 13.1 (change); during the edits, 17.1 and 13.5.
  * The answers are equal on both trees: count 493199, sort first 2910 and ordered.
  * Results: `.local/bench/dg583-ab-base.json` and `.local/bench/dg583-ab-new.json` in the sort-once worktree. They are not tracked.
  * Open: the count's 1500 ms target gets one re-measure on a quiet machine, in the supervisor's night run.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-12-19

* **Combined for landing** (branch `wp/DG-583-query`, rebased onto main `37157cf80d`). Four reviewed deliverables joined the query work:
  * **List results**: a formula column whose result kind is list answers a JSON array on the rows page. A list made with `ALLROWS` stays `#VALUE!` in a row, by design.
  * **Engine**: one hidden-source check (`refuseHidden`); a formula's cells are worked out without SQL when asked; `unsortableColumns` comes on the first page only; a new service `hiddenColumns` names the columns the caller cannot see the sources of.
  * **Hold**: the rows list and query routes keep a slow answer open for up to 55 s (`TABLE_ROWS_WAIT_MS`). Before, the server's 15 s idle limit closed the connection and the caller saw status 0. Proven by revert (socket hang up without the fix).
  * **MCP**: `table` `define` adds and changes columns (`addColumn`, `setColumn`) with a sample row; `describe` reads hidden sources through `hiddenColumns` and no longer answers `unsortableColumns`. MCP 5.35.0, API contract 1.129.0 (set at landing).
* **Lead decisions**:
  * `ROUND` beyond ±300 digits answers `#NUM!` in the database and a number in JavaScript: a documented known difference.
  * `TODAY()` is the server's date; Atlas has no organization time zone yet. Recorded gap.
  * `define` on a Public table needs `editLive` and makes no Personal copy; a person who may only read is refused `not-found`. `define` scope here is `addColumn` and `setColumn`; views, colours and `removeColumn` go to [DG-585](../../DG-585-table-editor/item.md).
  * Sorting, filtering and grouping by a list-kind formula moved to [DG-586](../../DG-586-table-links-and-colour/item.md).
  * Gap: the 55 s hold assumes the 5 s statement timeout; a timeout configured higher (up to 60 s) can still outlast it. `hiddenColumns` has no route; a route added later needs its own rights test.
  * A person who may only read a table and saves a broken formula for real is answered `validation-failed` with diagnostics, while a dry run answers `not-found`: inconsistent, leaks nothing (the diagnostics come from text that person may read). Recorded, not changed.
  * Open risk, outside this item: `columnRows` reads up to 100,001 rows to learn that a table is too large.
* **Checks on the combined head**: 21 unit files green, among them `managed-mcp` (115, the tools/list size budget holds), `managed-contract`, `managed-authoring-capabilities`, `managed-mcp-table`, `managed-mcp-table-define`, `table-formula`, `formula-to-sql`, `managed-slow-service-wait`, `managed-packaging` and `managed-revocation-window`; `mcp:reference --check` and `words:check` green. Engine review: PASS. MCP review: round 1 FIX (a dry run of a broken formula answered no diagnostics against the real content services; the define tests were not provable by revert), fixed with tests proven by revert; round 2 found one test that could not fail, removed (the service test covers a later page). Also fixed in round 1: the rows adapter did not pass `hiddenColumns` through, so `describe` named no hidden column on the hosted server. The sort target is measured again at night on this head (owner decision: at or under 1.5 s it lands as is).

* **Query by formula columns** (branch `wp/DG-583-query`). The rows page (`GET .../rows`, `sort` and `filter`) and `POST .../rows/query` (`filter`, `sum`, `groupBy`) name formula columns. A formula reading only plain columns of its own table runs in the database through its SQL form (`to-sql.mjs`); TODAY is bound as the request's day, the same day the JavaScript evaluation of that read uses. Other formulas (a function without a SQL form, a link, a lookup or another formula read) are worked out in JavaScript for every row up to 100,000 rows, and the database sorts and filters those values, so both paths order text the same way (the database's default collation, as stored text). Past 100,000 rows such a sort, filter or group answers 422 `too-large-to-sort` with the column menu's words, "Atlas can't sort a table this large by this column", and the page's new `unsortableColumns` names those columns so the menu can say so before it is asked. Order: values, then errors, then empty values, in both directions (Excel's). A formula reading a table its reader may not open is never sorted, filtered, grouped or added up for that reader: 403 `hidden-source`, the same code its cells show; `hiddenColumns` now names it on an empty page too (carry-over). ALLROWS past 100,000 rows is worked out in the database when the formula has a SQL form; an ALLROWS formula without one still answers #CALC! there. A float overflow in a SQL form reruns the read from JavaScript values. Proof: `scripts/integration/managed-table-formula-query.test.mjs` (DB suite `managed-table-formula-query`), with the rights check, the empty-page names, the bound TODAY and the collation each reverted by hand and seen red. Not done here: the list-kind carry-over (a list-kind formula answers #VALUE! where SUM, COUNT, AVERAGE, MIN, MAX and TEXTJOIN take a list) lives in `src/spec/table-formula.mjs`, outside this deliverable's files.
* **Formula query targets measured** ([finding](../../../../docs/findings/2026-12-19-formula-query-bench.md)): at 1,000,000 rows, a page filtered by `IF({due} < TODAY() + 7, "Soon", "") = "Soon"` answers in 433 ms (target 1.5 s, met). A first page sorted by `{rate} * {days}` answers in 1,790 ms, which misses the 1.5 s target by 290 ms (machine load 13.7). Closing it needs an index on the formula's expression or a stored generated value, either of which changes the row store; an owner decision or a follow-up item is required. An `OFFSET 0` try was slower (2,924 ms) and was reverted.

* **Started** from `55482d4b2` (DG-596 and DG-584 retired). Deliverables: the SQL translation with its JavaScript-equals-SQL proof; formula columns in the definition, worked out when read, with `hidden-source`; then the query by formula columns with the 1,000,000-row targets, and MCP last.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
