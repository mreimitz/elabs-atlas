# The audience window draws a board scene without the board's zoom controls Update Log

## 2026-12-20

* **Status**: built on main 55ad8c09e (supervisor assignment); no dependencies.
* **Change**: the story route passes `projection` to the adapter registry when it runs as the Present audience window; the whiteboard adapter hands it to the scene view, and `WhiteboardStage.projection` leaves out `ZoomControl`. The presenter, the reader and the editor keep the controls. Option weighed and rejected: hiding the controls with CSS in the audience window, which would leave them mounted and their keys bound.
* **Proof (unit)**: `scripts/tests/story-whiteboard-adapter.test.mjs` gains a case: without the flag the zoom controls exist; with it no zoom control exists at steps 0 to 2. 8/8 pass; with the five source files reverted the new case fails at "step st-1" (7/8).
* **Proof (browser)**: `presentWalk` G12 now checks that the audience board has no zoom controls and the presenter's board keeps them; the run is walk slot 8b (supervisor 2026-12-20).
* **Walk, slot 8b, 2026-12-20 09:47 to 09:49 local** (load 11.76 at start, 12.06 at the end), `pnpm gate --walk -- --only presentWalk` at c9b8cc546 on 55ad8c09e: exit 0, gate green in 102 s; `presentWalk` passed in 67 s, 103 checks, 0 failed, 0 skipped. Among them the G12 live check "at every press through the board's steps the audience window shows the presenter's step, the board drawn on the step's words and without zoom controls, which the presenter's board keeps", and the three other G12 checks. The milestone is met.
* **Review**: read-only review by a second session, PASS (criteria met, no test weakened, the new unit case fails without the change, `useMemo` deps right). Its watch item: if the presenter view ever draws the same board scene twice, the presenter's zoom assertion needs `.first()`; it did not occur in the run.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-10. 1 milestone(s) ticked. (task board waived)

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
