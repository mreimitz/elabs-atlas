# Folder restore answer shows the folder's parent Update Log

## 2026-11-24

* **Initialization**: Created roadmap item [item.md](item.md).
* **Milestone met**: the restore answer is the folder a read then serves. `restoreDeletedFolder` loads the `folder.read` facts with `visibleParent: true` (as `getFolder` does) and adds tags and profile through `withProfile`, so a restricted folder's answer names its parent. A new route subtest in `managed-folder-delete-search` (a restricted folder restored, body deep-equal to the following GET) and the `managed-mcp-activity-trash` comparison of the whole folder both failed without the fix, on `parentId: null` only, and pass with it (19/19 and 6/6). `pnpm gate` green (466 s, 166 of 1128 unit tests); the other 26 DB suites the change reaches and the walk are left to the supervisor's proof run.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
