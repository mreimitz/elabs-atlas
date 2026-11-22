# Warn before a move locks people out of diagrams Update Log

## 2026-10-27

* **Owner answers (2026-10-27)**: groups warn when unsure; documents and images that embed a part are left to [DG-269](/Roadmap/completed/DG-269-lockout-document-embeds/item.md); the other open questions are accepted as known behaviour and listed in [item.md](item.md), "Findings".
* **Warn when unsure (groups)**: `decideLockout` now counts a lockout when a group that read the part's folder before does not read it after, for every reader of the diagram the new folder does not name. Unit case "a reader who may read the part only through a dropped group is warned about" and the same DB case (Bob reads Team parts only through a group, his diagram's folder names him; a move to a folder without the group warns and is refused; a move to one with the group does not). Fail-without-fix proof with only `|| groupDropped` removed: unit 7/8 and DB 6/8, red on the new case in both; restored, unit 8/8 and DB 8/8.
* **Owner decisions**: the mover is told one sentence with no counts, names or titles; an "I understand" box enables Move; the server and the MCP tools refuse without `acknowledgeLockout`; narrower folder access gets the same preview, refusal and MCP acknowledgement. Recorded in [item.md](item.md), "Owner decisions (2026-10-27)", with the open design questions found while building.
* **Built (branch wp/dg-132-move-lockout)**: `server/managed/move-lockout.mjs` decides the lockout from current pins; the move preview carries `locksOutDiagramUsers`, the move commit and `setFolderGrants` decide again in their own transaction and refuse with 409 `conflict` and the warning sentence unless `acknowledgeLockout` is true; new `POST /api/v1/folders/{folderId}/grants/preview` for managers; `diagram_move` and `folder_access_set` take `acknowledgeLockout`; the Move dialog and the Share/Access dialog show the warning with "I understand"; a drop that locks people out opens the Move dialog.
* **Fail-without-fix proof**: with only the non-test changes reverted, the new DB suite `scripts/integration/managed-move-lockout.test.mjs` failed to load (0/1, missing export) and the unit tests failed: lockout decision 0/1 (module missing), drop decision 3/4, write routes 19/21, MCP 82/84, move routes 7/8, contract 39/40. A second proof kept the change but made the lockout decision always "no": the DB suite failed all 6 subtests (0/7). Restored, all pass: DB 7/7, lockout decision 7/7, drop 4/4, write routes 21/21, MCP 84/84, move routes 8/8, contract 40/40.
* **Checks**: `pnpm gate` green (unit tests 4531/4531) after the MCP confirmation line was shortened to "diagram_move with any acknowledge flag" to keep the hosted instructions under 20,000 characters. `pnpm gate --db` ran the 65 suites the change touches: 64 passed; `managed-folder-workflows` failed because two of its folder-access changes really do lock the owner, then the other user, out of a part their diagram pins. Those setup calls now send `acknowledgeLockout: true` (no assertion changed) and the suite passes 24/24 alone. Walk slice `lockoutWarningWalk`, `accessDialogWalk`, `folderAccessWalk`, `remoteMoveWalk`: 77/77 checks passed. Not run: the full walk, `pnpm gate --db all`, `pnpm gate --full`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 3 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Release scope**: owner decision 2026-10-26 (about 15:05): never-started items without a release now hold this release, this item among them; Presentations (DG-223 to DG-230) does not. See [the current plan](/Roadmap/plans/current.md), "Release scope (2026-10-26)".

## 2026-10-11

* **Initialization**: Created roadmap item [item.md](item.md).
