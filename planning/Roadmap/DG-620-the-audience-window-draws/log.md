# The audience window draws a board scene without the board's zoom controls Update Log

## 2026-12-20

* **Status**: built on main 55ad8c09e (supervisor assignment); no dependencies.
* **Change**: the story route passes `projection` to the adapter registry when it runs as the Present audience window; the whiteboard adapter hands it to the scene view, and `WhiteboardStage.projection` leaves out `ZoomControl`. The presenter, the reader and the editor keep the controls. Option weighed and rejected: hiding the controls with CSS in the audience window, which would leave them mounted and their keys bound.
* **Proof (unit)**: `scripts/tests/story-whiteboard-adapter.test.mjs` gains a case: without the flag the zoom controls exist; with it no zoom control exists at steps 0 to 2. 8/8 pass; with the five source files reverted the new case fails at "step st-1" (7/8).
* **Proof (browser)**: `presentWalk` G12 now checks that the audience board has no zoom controls and the presenter's board keeps them; the run is walk slot 8b (supervisor 2026-12-20).

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
