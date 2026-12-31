# Tables in documents, stories and charts Update Log

## 2026-12-31

* **Started**: the first slice is rules and database only (migration 175). A table can belong to a chart, one per chart, and follows it in rights, Trash, restore, purge, move and backup. Nothing creates such a table yet, so no milestone is ticked and no screen changes.
* **Decision (owner)**: a deleted row leaves a published chart at once, also when the chart reads its own table. Undo does not bring it back there until the next publication.
* **Trash rule**: the table of a chart goes to the Trash only with the chart. One that a later step sends there alone (the chart then has other data) comes back as a table of the library, never into the chart.
* **Refused for now, with the reason**: copying a chart that has its own table, copying or merging a board that holds such a chart, and making a chart's table from an import or a backup.
* **Open for the slice that first creates such a chart**: a chart with a table cannot be moved to the library; publishing a document whose chart has a table leaves the table out without saying so; a chart's table restored alone in the Public area comes back unpublished. The first two must be handled in that slice.

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
