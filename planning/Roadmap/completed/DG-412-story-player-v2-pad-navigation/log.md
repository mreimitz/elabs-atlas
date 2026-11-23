# Story player v2: one bar, the pad and two-direction navigation Update Log

## 2026-11-23

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 6 milestone(s) ticked. (task board waived)

## 2026-11-22

* **Initialization**: Created roadmap item [item.md](item.md).

* **Delivered, ready to land** (branch `wp/DG-412` on main `ac0deb92`): the reader is one bar with
  the pad and two-direction navigation, and the presenter follows the owner's rulings of
  2026-11-22. Code review round 3 PASS; visual pass round 3 PASS. `pnpm gate` exit 0 after 836 s
  on `103453bd`. The walk (11 reached story steps) found three checks still written for the old
  bar: `storyEditorWalk` looked for the bar's Present (now Play, then the player's Presenter view)
  and the two follow-up steps opened a menu only the non-hosted bar has (now the document bar's
  More). After the fix: 9 of 11 steps green on the first run, the two follow-up steps green alone
  (26 of 26 checks, 42 s). DB suite `managed-story-follow-up` fails 3 of 6 on heading ids, the same
  as on main; separate work fixes it. Details: the run log `planning/runs/2026-11-22-4.md`.
