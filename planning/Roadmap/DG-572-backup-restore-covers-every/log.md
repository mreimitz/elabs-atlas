# Backup restore covers every content kind Update Log

## 2026-12-18

* **DG-570 interaction**: a restored release copy's head is the revision an approved proposal submitted, so DG-570 counts it as an archived design draft: its author still reads it by id, but nobody's search lists it, its author's included (lead's product call, no special case for restores). `onlyItsAuthorSees` in `scripts/integration/managed-restore-history.test.mjs` expects that.

## 2026-12-06

* **Initialization**: Created roadmap item [item.md](item.md).
