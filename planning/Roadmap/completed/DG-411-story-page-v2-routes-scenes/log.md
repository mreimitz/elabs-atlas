# Story page v2: routes as rows, a Scenes tab and the control rules Update Log

## 2026-11-22

* **Initialization**: Created roadmap item [item.md](item.md).

* **Delivered, ready to land** (branch `wp/DG-411-fix` on main `cd05e319`): the story page draws
  routes as rows with their detours, a Scenes tab, the v2 document bar (Private draft, Saved,
  Story/Slides/Source, Undo, Redo, Done, More) and the board edits of the design target, with
  `insertScene` taking `section` (MCP contract 3.13.0). Reviewer round 3 PASS; visual pass 01 to
  12 PASS. After review, the walk found the "+" insert bug (fixed with a unit test that fails
  without the fix) and a stale walk check. `pnpm gate` exit 0 after 838 s; the 14 reached walk
  steps green (one drag flake re-run green). Details: the run log `planning/runs/2026-11-22-4.md`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 7 milestone(s) ticked. (task board waived)
