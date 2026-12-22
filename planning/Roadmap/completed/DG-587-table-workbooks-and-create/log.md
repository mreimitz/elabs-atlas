# Workbooks, templates and the Create window Update Log

## 2026-12-22

* **Built** on `d476a9055`: the kind `workbook` with owned tables (migration 173), the Create window's type Table, the tab strip, the map, shared choices, templates, undo that says in which table it acted, and the MCP tool `workbook`. API contract 1.150.0, tool contract 5.55.0.
* **Walk step**: `tablesWorkbooksWalk` (`scripts/tests/helpers/tables-workbooks-walk.mjs`), the name `--only` takes; this item calls it `tables-workbooks`.
* **Tool verbs** are spelled with a hyphen (`rename-table`, `set-list`), as every facade's are; the item wrote them with an underscore.
* **A shared list is copied into each table** that uses it, so a table never needs another text to be read. A save that makes the two differ is refused (`shared-choices`).
* **Trash**: a table goes to the Trash alone and comes back to its workbook; a chart in a document still cannot.
* **A table that is published, a private copy, or under review** cannot get a workbook around it; the refusal says to use a copy.
* **Pasted sheets**: a column becomes a choice when it has at most 6 different words and at least 2.5 filled cells for each. A first column headed "Name" gives rows called "row" and the view "All rows".
* **Fixed on the way**: the count on a filtered choice column was wrong on `d476a9055`.
* **Fixed on the way** (from DG-589): with live changes on, rows read again while an edit was still being written put the old value back on the page until the next read; the server held the new one. Such an answer is no longer taken (`src/managed/tables/table-read-guard.ts`).
* **Limits**: undo across tables lives in the page and is gone after a reload; undoing a column change stays separate. Renaming a choice in a table that stands alone does not reach filters in other tables.
* **Moved**: the publish steps of `books.mjs`, publishing a workbook with its tables, and "Save as a template" for a person who reads only the published version to [DG-588](../../DG-588-table-publishing/item.md); Excel sheets to [DG-592](../../DG-592-table-excel-import/item.md), as this item's scope says; the fresh assistant session to [DG-456](../../DG-456-pilot-acceptance/item.md).
* **Completion**: Table workbooks and creating tables shipped

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
