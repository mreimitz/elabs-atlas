# Forms and polls Update Log

## 2026-12-20

* **Open check from DG-615** ([table erasure](../completed/DG-615-table-erasure/item.md), review finding F2): answers a person gave in a table they can no longer open stay with the administrator while erasure is off. Before erasure is switched on, either this item's form page shows that person those answers and lets them erase them, or the owner accepts the administrator route. Recorded on the orchestrator's instruction of 2026-12-20.

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Carry-over from DG-584**: copying a table with its rows (`copyRows` in `server/managed/table-rows.mjs`) copies cells but not the private-answer and via-form flags. No private answers exist before this item. When forms add them, a copy must either keep the flags or leave private answers out. Found in the DG-584 rowfix review.
