# Forms and polls Update Log

## 2027-01-01

* **The server stores forms and takes answers (built, not offered)** (slice 590-B3, migration `forms`). A form is a document with its own folder, sharing and trash; whoever may answer it reads its questions, sends, changes and reads the own answer and the totals, and learns nothing of the table. Nothing publishes a form yet, so no form can be answered. A first answer that meets its table's move to Public, or its removal, is done again as a whole, so it goes to the rows in Public or finds the form closed. Proven on a database by the suite `managed-forms`, each right also by a run without it.
* **Open for 590-C: answers over two document ids.** Answers and "one answer a person" belong to the id of the document people open. A form sent first to chosen people and later to everyone would split them over two ids.
* **Open for 590-C: forms in Public.** Proposals, folder publications and the store refuse to publish a form until 590-C lifts it. Whatever closes a form must take the lock of the table's rows first (`lockAnswerStore`), as an answer does.
* **Open for 590-C: renaming a choice** of the table into the published form is not built.
* **Open for 590-C: publishing again** must work when nothing in the form changed since. A restored form needs it, and so does a form whose draft table was removed while its rows live on in Public.
* **Open for 590-C: what the author sees.** The author sees that the form takes no answers and must be published again. A respondent reads only that it takes no answers, with no reason that names the table.
* **Open for 590-C: names copied from a linked table** (`fixed_names`). When the row behind a name is erased, the name stays in the published form. 590-C handles that, with a test, before it writes the column.
* **Open for 590-C: a table a form stands on.** Moving, trashing or purging a table warns nobody that a form stands on it.
* **Known limits of what is built** (slice 590-B3). Search finds a form by its title only. Whoever contributes to the form's folder can read the form's text, also without the right to its table. An open page shows a new answer at its next look, not at once. Restoring a whole history checks no form. An answer holds neither the rows of a linked table nor the shared choices of a workbook, so either can change while it is written.
* **Open: references of a form.** A form has none today, so "Used in" names it nowhere. If it gets one to its table, a reader of the form must not learn the table from it, and the table must name the form only to people who may see it.

## 2026-12-31

* **The server stores a form's answers (built)** (slice 590-B1, schema 179). A deleted answer and who wrote it are kept as long as the table's changes (`ATLAS_TABLE_CHANGES_DAYS`, 90 days when unset), so an erase of that person's answers still reaches it and an undelete brings it back as that person's. The database suites passed on PostgreSQL on 2027-01-01. Measured with one worker at a machine load of about 9: deleting 500 answers takes 4.8 and 4.5 ms in the database, 0.2 ms without the trigger that keeps them, and the whole call of an editor 13 ms; 500 ordinary rows take 0.7 and 0.4 ms instead of 0.2; one clean-up batch of 1,000 changes held ten tables for 4.2 ms; purging a table with 2,000 answers and 200,000 changes took 1.43 seconds. Taken out one at a time on the database, the key parts make cases fail. Not proven that way, only by passing cases: the entry for an answer that had none, the trigger that removes an entry with its row, the count of answers without a known author, and "only one answer per person", because without its index the statement is refused altogether. Backup and restore of these entries, and their place in the Trash purge, are built with it.
* **Open: erasing an answer in a published copy after its source is gone** (supervisor decision 2026-12-31; new milestone in [item.md](item.md), built with DG-593). A copied row does not say whose answer it was, an erase reaches a copy only through its source table, and removing the source for good also removes its `form_answers` entries. After that nobody could find the person's answer in the copy. No data is affected today, because no form can be answered yet. Until the milestone lands, removing for good and erasure stay switched off.
* **Open: the Trash purge does not lock the tables it empties** (review of slice 590-B1). It locks documents and folders only, so it and the daily clean-up of table changes can meet in a deadlock, which PostgreSQL ends by aborting one of them. The purge gets its store locks, in id order, with the coming fix for answers in copies of a purged source (the point above).

## 2026-12-20

* **Open check from DG-615** ([table erasure](../completed/DG-615-table-erasure/item.md), review finding F2): answers a person gave in a table they can no longer open stay with the administrator while erasure is off. Before erasure is switched on, either this item's form page shows that person those answers and lets them erase them, or the owner accepts the administrator route. Recorded on the orchestrator's instruction of 2026-12-20.

## 2026-12-19

* **From DG-585**: prototype checks that need this item moved here from the table editor's acceptance (owner decision 2026-12-19: the editor is judged on its own steps only); the acceptance section names them.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
* **Carry-over from DG-584**: copying a table with its rows (`copyRows` in `server/managed/table-rows.mjs`) copies cells but not the private-answer and via-form flags. No private answers exist before this item. When forms add them, a copy must either keep the flags or leave private answers out. Found in the DG-584 rowfix review.
