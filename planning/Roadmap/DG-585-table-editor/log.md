# Table editor Update Log

## 2026-12-19

* **From DG-594**: [DG-594](../completed/DG-594-table-history-and-erasure/item.md) shipped a row's changes and restore (cell, row, table at a moment, with `dryRun`) in the API and MCP; the screens moved here: the opened row's changes (milestone "The opened row slides over the grid") and the new milestone "Restore from the screen".

* **Owner decisions (2026-12-19, relayed by the orchestrator)**:
  * **Editor scope: its own steps only.** The prototype checks that need links, workbooks, publishing, forms or tables in other assets moved into those items' acceptance (DG-586, DG-587, DG-588, DG-590, DG-593); the acceptance section here was reworded to list the editor's own steps by name. Why: DG-586 cannot start before this item is retired, so keeping those checks here would hold the editor open until later items ship. The orchestrator took this as a lead decision on delivery order.
  * **Grid library: build now, swap later.** The elabs grid (`@elabs-ai/components-data` 6.0.0) lacks a draggable fill handle and a row grip that works with row virtualization. The editor builds on 6.0.0 with fill down by keyboard and paste; the drag handle and the big-table row grip arrive through `/update-brand-ui` when the library ships them. The first milestone stays open until then. The request to the library's owner is a hand-off note on this machine only; nothing is written to the library's repository.
  * **Row dragging: only small, plain lists.** The row grip shows for up to 80 rows and is hidden while the view is sorted or grouped; larger tables are ordered by sorting.
  * **Column width: per person until shared.** Resizing a column changes only that person's view (readers can resize too, the table's history stays clean); the width reaches everyone only with "Save for everyone". This fits the Assistant parity row that leaves width out of MCP as `ui-only`.
* **Stacked start (lead waiver, 2026-12-19)**: the orchestrator approved building the page shell slice (the table page, tabs, tools bar slot, read-only grid with paged rows, footer, empty and read-only states) before DG-583 is retired, under the owner decision of 2026-12-06 that dependent items may start stacked and land only in dependency order. Base `2a053b9d78`; it touches no DG-583 file; it lands only after DG-583 has landed.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
