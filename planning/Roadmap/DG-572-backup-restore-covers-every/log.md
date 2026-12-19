# Backup restore covers every content kind Update Log

## 2026-12-19

* **Folder requests, part 2 of 3 (C3c-1b)**: an operator restore now brings back folder publication requests (approved, rejected, withdrawn, stopped and open; request and direct mode) under their own ids, with their folders, items, decision, counters and failure, and one audit row per step. A request is left out and counted when it was for named people or the backup predates that fact (`readers-not-in-backup`), its source or Public folder is gone (`folders-missing`, a restore creates no folder), an item's source revision neither exists nor comes back (`item-source-missing`), its requester, decider or withdrawer is unknown (`person-missing`), its folder already has an open request (`open-request-exists`), or it was mid-publishing (`publishing-in-progress`); one already on the server is left alone. Public copies come back through the release restore and are linked by id only. The three folder publication tables are now `restored` in the coverage register. No migration. New DB suite `managed-restore-folder-requests` compares every row, approves a restored open request, and counts each reason once. Fail-without-fix: with the six non-test files reverted, the new suite and the new unit tests fail.
* **Folder requests, part 1 of 3 (C3c-1a)**: the backup now records whether each folder request was for named people only (`namedAudience`), never who they are. The backup role gains SELECT on `folder_publications.named_audience` alone (`infra/azure/sql/30-backup-role.sql`, migration 154 for running servers, renumbered at landing after 153-table-search-closure); `reader_ids` stays refused, and the backup test asserts that the reader list and the two locking columns are the only columns of the table it cannot read. The restore (part 2) brings back only requests open to everyone, so it never widens who can read. Fail-without-fix: with the grant and export reverted, the backup DB suite and three unit tests fail.

## 2026-12-18

* **DG-570 interaction**: a restored release copy's head is the revision an approved proposal submitted, so DG-570 counts it as an archived design draft: its author still reads it by id, but nobody's search lists it, its author's included (lead's product call, no special case for restores). `onlyItsAuthorSees` in `scripts/integration/managed-restore-history.test.mjs` expects that.

## 2026-12-06

* **Initialization**: Created roadmap item [item.md](item.md).
