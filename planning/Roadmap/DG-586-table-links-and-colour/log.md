# Links, lookups, rollups and colour rules Update Log

## 2026-12-20

* **From DG-583 (retirement)**: lists from a cell with several links and from a lookup through it, taken by `SUM`, `COUNT`, `AVERAGE`, `MIN`, `MAX` and `TEXTJOIN`, with DG-583's acceptance rows that need links: `SUM({rate})` over a two-link list `[1450, 1100]` gives `2550` and over no links `0`; a person who may not open the target table gets `hidden-source` in the raw API answer for a formula reading a lookup into it, proven by a test that fails with the check removed. Circles across tables through links stay this item's, as DG-583 said.
* **Open check carried from the DG-583 review**: the MCP table query's people path (the person-picker lookup the DG-585 pickers added) does not yet apply the hiddenColumns filter that DG-583 gave the row reads. Before this item closes, a person column hidden from the caller must not show through the people path, proven by a test that reads the raw server answer and fails with the filter removed.

## 2026-12-19

* **From DG-583**: sorting, filtering and grouping by a formula column whose result is a list (the SQL form covers no list kind).
* **Carried over from the link work**: sorting the rows page by a link column needs the live-store SQL and the row-read check; a database test that reads the raw answer for link cells; the kept text for a link whose target the reader cannot open; refuse link writes into a row in Trash.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
