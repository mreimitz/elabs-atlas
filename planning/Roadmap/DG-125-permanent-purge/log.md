# Permanent purge under approved retention Update Log

## 2026-12-01

* **Milestones 2 and 3 built switched off and parked at `d8db1fb2` (branch `wp/DG-125`), not on `main`.** Owner decision 2026-12-01: build the purge, but no retention period may be set until G-RETENTION records one; milestone 1 stays open. Session wind-down (owner instruction, 2026-12-01): the branch stops at that commit. Its unit tests (purge command, boundary, migration inventory and order, database roles) passed 41 of 41 on the rebased head; the official database suite run is still owed. The migration takes number 124 after [DG-493](../completed/DG-493-home-pins/item.md) lands its 123; the next step is in `item.md` (Progress). Recorded on the branch: `file_import_jobs` has no DELETE guard, so the purge unlock covers 34 tables; the purge command is not in the operations image yet, and must be added when a period is set.

## 2026-11-24

* **Skipped by next-wp, owner gate G-RETENTION (with G-OPS).** The item was the earliest ready internal-v1 item, but `docs/managed-data-handling.md` (Retention) states that no purge is implemented or permitted until G-RETENTION is resolved, and this item's goal starts "once the retention periods are decided". Building the purge first would change that contract without the owner. It comes back when the owner records the retention periods and named operators.

## 2026-10-10

* **Initialization**: Created roadmap item [item.md](item.md).
