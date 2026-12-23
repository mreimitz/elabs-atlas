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

## 2026-12-20

* **From DG-615 (erasure)**: when shown states exist, erasing a row (`erase_table_rows`, and the re-erasure after a restore, `reapply_table_erasures`) must also remove the row's entries in every shown state, in the same transaction, and a restore must not bring them back. DG-615 keeps erasure switched off until this holds (its open conditions). Row comments are already erased with the row (DG-615 S4, migration 166).

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
