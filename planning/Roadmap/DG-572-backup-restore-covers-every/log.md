# Backup restore covers every content kind Update Log

## 2026-12-19

* **Folder requests, part 1 of 3 (C3c-1a)**: the backup now records whether each folder request was for named people only (`namedAudience`), never who they are. The backup role gains SELECT on `folder_publications.named_audience` alone (`infra/azure/sql/30-backup-role.sql`, migration 154 for running servers, renumbered at landing after 153-table-search-closure); `reader_ids` stays refused, and the backup test asserts that the reader list and the two locking columns are the only columns of the table it cannot read. The restore (part 2) brings back only requests open to everyone, so it never widens who can read. Fail-without-fix: with the grant and export reverted, the backup DB suite and three unit tests fail.

## 2026-12-18

* **DG-570 interaction**: a restored release copy's head is the revision an approved proposal submitted, so DG-570 counts it as an archived design draft: its author still reads it by id, but nobody's search lists it, its author's included (lead's product call, no special case for restores). `onlyItsAuthorSees` in `scripts/integration/managed-restore-history.test.mjs` expects that.

## 2026-12-06

* **Initialization**: Created roadmap item [item.md](item.md).
