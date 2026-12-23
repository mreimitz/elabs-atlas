# Publishing tables and workbooks Update Log

## 2026-12-23

* **First part built: a single table in Public.** A personal table moves (the same rows from then on), a table from a Shared folder goes as a fixed copy by default. The publish window asks once per table the readers may not open, with nothing chosen beforehand: show as today, leave out, or publish that table too. The request fixes the columns; the reviewer sees the number of rows and how many changed since. "Take back" in the document menu names what happens first. Naming a private row, or adding a column with private values, after publishing asks once (`table.exposure.confirm`). Over MCP: `proposal_submit` with `rows` and `sourceAnswers`, `table define setRights`, `describe` with the left-out columns and the waiting request. Contract 1.151.0, tools 5.56.0, migration 174.
* **Still open: more than one table at a time.** Workbooks, documents with their own tables, and folder publications with answers; the milestones stay unticked until those are in.
* **Storage differs from the item's text**: a fixed copy is a table store of its own kind (`copy`, `source`, `numbers`) with its rows, not one entry in `table_shown_states`. Deleting or erasing a row therefore removes its copies in the same transaction, and a restore cannot bring them back (the condition DG-615 waits for, for single tables).
* **Decisions made while building**:
  * A change of columns while a request waits is refused with a message, for every way of writing (page, HTTP, MCP); rows stay editable.
  * The publish window keeps its two existing steps (Where, Review and send) with the table's questions in the second, instead of the one-page window of mockup 03: the first step is shared with every other kind.
  * `table define` cannot bring a left-out column back into Public, so it takes no `confirm` for it: the answer belongs to the publication, and publishing again asks again.
  * People who may not show a private source are not asked; Public does not show that row.
  * Whether a table went as itself or as a fixed copy stays as chosen once it is published.
* **Limits to know**: colours of choices in a copied source may shift, because the copy keeps only the choices in use; a row added to a copy later keeps the copy's date; a name copied through a second table is plain text and is not removed with that second table's row; an editor who did not send the request sees the refusal, but no button to take the request back; a large paste sent in several requests may ask once per request; publishing again after a take-back needs the Public document restored from the Trash; search over MCP does not find rows of fixed copies; readers of a published table have no history and no live changes; the Trash purge keeps a published table together with its draft, as for every kind.

* **Second part built: a workbook in Public.** A workbook goes with all its tables in one request and comes back as one; only tables outside it are asked about. A reader gets the same tabs. A private form answer that arrives while the request waits stops the approval. "Save as a template" is offered only where the server lets the person save one. Contract 1.152.0, tools 5.57.0.
* **Moved to DG-593, with links back**: documents, stories and whiteboards that hold tables, charts "As of", copying a workbook, folder publications that take tables, and the prototype's publishing steps that go through a document. Until then: the server takes a document's tables along with it by the same code as a workbook's, but no test covers a document, and the app's window does not show the questions, so a document whose table shows a private source is refused in the app with a message naming that source (the answers can be given over MCP). A folder publication leaves tables out and names the reason `holds-tables`.
* **Decisions made while building the second part**: tables in a workbook keep their own right to change rows; a table deleted from the workbook since the last publication leaves Public with the next one; copying a workbook that holds tables is refused with the reason.
* **Evidence**: walk steps `tablesWorkbooksWalk` and `tablesPublishWalk` 51 of 51; database suites `managed-table-publishing` 30 of 30 and `managed-folder-publications` 22 of 22. With its check removed, each named test fails: a reader's workbook page, the template offer, `holds-tables`, the parent of a published table, the private answer at approval, a missing answer, left-out columns, the question after publishing, and the refused workbook copy.
* **Not proven**: the production image was not built or smoke-tested; a change by another person carried into Public, the "As of" date, connections through two tables, and connections to a table that was taken back have no test of their own.
* **Completion**: Publishing tables and workbooks

## 2026-12-20

* **From DG-615 (erasure)**: when shown states exist, erasing a row (`erase_table_rows`, and the re-erasure after a restore, `reapply_table_erasures`) must also remove the row's entries in every shown state, in the same transaction, and a restore must not bring them back. DG-615 keeps erasure switched off until this holds (its open conditions). Row comments are already erased with the row (DG-615 S4, migration 166).

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
