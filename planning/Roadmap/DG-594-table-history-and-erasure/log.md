# Table history, restore and erasure Update Log

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Carry-over from DG-584**: removing a column (`removeColumnCells` in `server/managed/table-rows.mjs`) writes the removed cells, private answers included, into the change log. Filter private cells out of the change log, or out of what history shows, before this item exposes history to anyone. Found in the DG-584 rowfix review.
