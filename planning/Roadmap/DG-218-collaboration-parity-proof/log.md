# Collaboration parity, accessibility and browser proof Update Log

## 2026-10-27

* **Landed on main** (`0adaff3e`, one squash commit): catalog entry threads (orphaned when a save drops the entry, restored when it returns), picture area threads on Image assets, the component view's Comments toggle, read-only presentation pins (C and a right-click start no comment; Escape closes the presented thread first), and exports without comments (decision 10). Evidence: `pnpm gate --full` green and stamped on `0adaff3e`; `pnpm gate --db` green (managed-backup, managed-comments, managed-db-roles, managed-facts-reads, managed-listing-cost) and `--suite managed-store,managed-comments` green; walk step `assetCommentsWalk` 36/36 on its own hosted server. Milestones 1, 2 and 5 met; the item stays active for milestones 3 (two-user proof steps) and 4 (keyboard chain, phone width, dark theme and accessibility tree assertions).
* **Gap**: there is no API to delete a whole comment thread. The walk empties its catalog thread (each author deletes their entry) and resolves it instead. Deleting a thread is follow-up work (supervisor decision under the owner's overnight rule 2026-10-27).

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
