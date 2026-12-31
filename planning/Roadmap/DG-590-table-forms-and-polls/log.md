# Forms and polls Update Log

## 2026-12-31

* **Built on a branch, not landed: the server stores a form's answers** (slice 590-B1, schema 178). A deleted answer and who wrote it are kept as long as the table's changes (`ATLAS_TABLE_CHANGES_DAYS`, 90 days when unset), so an erase of that person's answers still reaches it and an undelete brings it back as that person's. The database suite, with its measurements of a delete of 500 rows, one clean-up batch and the purge of a table with 200,000 changes, has not run yet; the numbers are recorded here after the run. Backup and restore of these entries is the next part.
* **Open: erasing an answer in a published copy after its source is gone** (supervisor decision 2026-12-31; new milestone in [item.md](item.md), built with DG-593). A copied row does not say whose answer it was, an erase reaches a copy only through its source table, and removing the source for good also removes its `form_answers` entries. After that nobody could find the person's answer in the copy. No data is affected today, because no form can be answered yet. Until the milestone lands, removing for good and erasure stay switched off.
* **Open: the Trash purge does not lock the tables it empties** (review of slice 590-B1). It locks documents and folders only, so it and the daily clean-up of table changes can meet in a deadlock, which PostgreSQL ends by aborting one of them. The purge gets its store locks, in id order, with the coming fix for answers in copies of a purged source (the point above).

## 2026-12-20

* **Open check from DG-615** ([table erasure](../completed/DG-615-table-erasure/item.md), review finding F2): answers a person gave in a table they can no longer open stay with the administrator while erasure is off. Before erasure is switched on, either this item's form page shows that person those answers and lets them erase them, or the owner accepts the administrator route. Recorded on the orchestrator's instruction of 2026-12-20.

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Carry-over from DG-584**: copying a table with its rows (`copyRows` in `server/managed/table-rows.mjs`) copies cells but not the private-answer and via-form flags. No private answers exist before this item. When forms add them, a copy must either keep the flags or leave private answers out. Found in the DG-584 rowfix review.
