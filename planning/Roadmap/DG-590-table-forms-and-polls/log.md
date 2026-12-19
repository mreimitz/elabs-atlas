# Forms and polls Update Log

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Carry-over from DG-584**: copying a table with its rows (`copyRows` in `server/managed/table-rows.mjs`) copies cells but not the private-answer and via-form flags. No private answers exist before this item. When forms add them, a copy must either keep the flags or leave private answers out. Found in the DG-584 rowfix review.
