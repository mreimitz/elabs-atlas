# Table editor Update Log

## 2026-12-19

* **From DG-583**: MCP `table` `define` ships with `addColumn` and `setColumn` (formula columns among them). This item extends `define` with views, colours and `removeColumn`, on the same refusals: Public tables need `editLive`, a reader is refused `not-found`.

* **Work in progress, none of it landed yet (status 2026-12-19 late evening)**: the page shell and the editing slice will land together as one commit; the people search is a separate slice. Both wait for their focused checks and a final review.
* **Page shell and cell editing: review history**:
  * Three review rounds on the editing slice ended with a pass (49 of 49 tests green). The orchestrator's own read-only review of shell and editing then asked for six fixes, all made:
    1. The save state said "saved" after a write the server refused or that failed; it now says "saved" only when every change of the write went through.
    2. A network failure in the middle of an edit lost the not-saved mark; the edit now stays, marked as not saved, and the offline message shows.
    3. Editing behaviour (offline hold and send on reconnect, Delete or fill as one undo step with Undo in the message, new-row undo and redo, paste past the last row) had no test that drove the real editing code; one was added that does.
    4. The page showed a second large title under the asset bar; it was removed, the asset bar keeps the title.
    5. "Clear ticks", "Try again" and "Set for ticked rows" used the bare button style; they now use the secondary style, because the asset bar holds the page's accent action.
    6. A refused new row was sent again when the new-row line lost focus with the same text; it is no longer sent twice.
  * The orchestrator approved landing the shell and the editing slice as one commit, after a fresh review of fixes 1 to 3.
* **Lead decisions (approved by the orchestrator)**:
  * Backspace clears the selected cells, as Delete does, with the same Undo (on a Mac keyboard the key labelled delete is Backspace).
  * A choice cell takes typed text to the first matching choice (exact, then starts with, then contains); text with no match stays as typed and is marked. "Add" as a new choice waits for the column operations of this item.
  * The message for a cell someone else changed says "someone else"; the item asks only that it says so, and there is no way yet to show a row editor's name.
  * Person cells stay read-only in the editor until the grid library offers a slot for a custom picker (request in the library hand-off note on this machine, item 5); the people search below serves that picker and MCP.
* **Owner decision (2026-12-19, 23:12 CET, relayed by the orchestrator): people search for person cells, yes**. A new read route searches the people Atlas knows: signed-in people of the caller's own tenant only, open to anyone who may write rows of the table, at least 2 typed characters, at most 20 results, answering id, display name and email only. In the same item: the MCP verb, a row in the MCP reference, the contract version bump, and a rights test on the raw server answer that refuses a reader and a stranger and fails when its rule is removed. Widening the existing people search for sharing was ruled out: it would change a shipped rights rule.
* **Owner decision (2026-12-19, 23:27 CET): email from the stored sign-in address**. The email shown is the address Atlas already stores at sign-in, read through the existing join; it is empty for people who sign in with Microsoft Entra and with the development sign-in, and the contract and the MCP reference say so. No new column, no migration, no live directory lookup. A stored email column would be a follow-up item, only if asked.
* **Lead calls on the people search (approved by the orchestrator)**: a search text that is too short or too long answers 400 `invalid-request`; personal API keys may call the route, as they may write rows; the MCP search text rule is shared with mention search, whose limits stay unchanged; an email outside 3 to 254 characters answers as empty, as the administration user list does.
* **Milestones each landing closes, once it lands**:
  * Page shell with cell editing closes "Undo and redo of the person's own changes only". "Table page" stays open until find, filter, sort, group, columns, colour and density work in the tools bar. "Cell editing by type" stays open for the person picker (library slot) and the choice "Add" (column operations).
  * The people search closes no milestone. It is part of "Cell editing by type" (the picker's data) and of "Assistant parity" (the person search over MCP).

* **From DG-594**: [DG-594](../completed/DG-594-table-history-and-erasure/item.md) shipped a row's changes and restore (cell, row, table at a moment, with `dryRun`) in the API and MCP; the screens moved here: the opened row's changes (milestone "The opened row slides over the grid") and the new milestone "Restore from the screen".

* **Owner decisions (2026-12-19, relayed by the orchestrator)**:
  * **Editor scope: its own steps only.** The prototype checks that need links, workbooks, publishing, forms or tables in other assets moved into those items' acceptance (DG-586, DG-587, DG-588, DG-590, DG-593); the acceptance section here was reworded to list the editor's own steps by name. Why: DG-586 cannot start before this item is retired, so keeping those checks here would hold the editor open until later items ship. The orchestrator took this as a lead decision on delivery order.
  * **Grid library: build now, swap later.** The elabs grid (`@elabs-ai/components-data` 6.0.0) lacks a draggable fill handle and a row grip that works with row virtualization. The editor builds on 6.0.0 with fill down by keyboard and paste; the drag handle and the big-table row grip arrive through `/update-brand-ui` when the library ships them. The first milestone stays open until then. The request to the library's owner is a hand-off note on this machine only; nothing is written to the library's repository.
  * **Row dragging: only small, plain lists.** The row grip shows for up to 80 rows and is hidden while the view is sorted or grouped; larger tables are ordered by sorting.
  * **Column width: per person until shared.** Resizing a column changes only that person's view (readers can resize too, the table's history stays clean); the width reaches everyone only with "Save for everyone". This fits the Assistant parity row that leaves width out of MCP as `ui-only`.
* **Stacked start (lead waiver, 2026-12-19)**: the orchestrator approved building the page shell slice (the table page, tabs, tools bar slot, read-only grid with paged rows, footer, empty and read-only states) before DG-583 is retired, under the owner decision of 2026-12-06 that dependent items may start stacked and land only in dependency order. Base `2a053b9d78`; it touches no DG-583 file; it lands only after DG-583 has landed.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
