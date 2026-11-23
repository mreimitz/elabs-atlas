# Seven DB suites follow stored heading ids Update Log

## 2026-11-23

* **Initialization**: Created roadmap item [item.md](item.md).

* **Delivered on `wp/heading-id-suites`**:
  - Code fix (starter-content #10, a regression): the starter lookup `findInFolder` now returns the folder's candidate rows with their first revision, and `findStarterInFolder` (`server/managed/starter-seed.mjs`) matches a row by title or by `storedAsShipped`, so a renamed legacy template stored with generated heading ids is recognised as delivered instead of seeded again. Fail-without-fix: the supervisor's `--db all` on main a717fb40 failed #10 with the unchanged test; the unit test in `scripts/tests/server-heading-ids.test.mjs` fails without the code (missing export).
  - Test expectations (DG-317 intends the ids): comments #1 changes the heading's id explicitly, since a save gives a lost id back; flatten, lifecycle author explicit heading ids; write #8 expects the copy to keep the stored template's ids (`headingIdsAdded` empty); starter `unfinishedAtlas`, resolution and story-follow-up compare against the stored revision with `assertStoredWithIds`, and resolution's diagnostic offsets come from the stored text.
  - Ran by name: flatten 9/9, write 12/12, lifecycle 8/8, starter-content 57/57 (10 skipped; a first run had one `identity-unavailable` sign-in failure in DG-323 #50 before any changed code, green on rerun), resolution 11/11, comments 1/1, story-follow-up 6/6.
* **Proof on merged main (supervisor, 2026-11-23)**: `pnpm gate --db all` green on cf76de18 (2312 s), covering the seven suites; landed as 3dbac6ed. Milestone 3 met.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
