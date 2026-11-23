# Presenter view: resize the stage and the side column again Update Log

## 2026-11-23

* **Built on `wp/presenter-resize`** (base 02b26478): the hairline and the map's top edge are `react-resizable-panels` handles without grips (`presenter-panels.tsx`); the starting split is fitted so the stage fills its area (`fitPresenterLayout`, refitted while the window changes until the presenter sizes an edge); chosen sizes are kept per browser under `atlas.presenter.layout.v1` (read, save and forget guarded), and a double-click fits again and forgets them; a focused edge keeps the arrows, Home, End, Space and Enter (`story-keys.ts`), letters and Page Down or Up still reach the story. Tests: `presenter-layout.test.mjs` (fit, storage, edge keys), `story-presenter-layout.test.mjs` (edges, remembered sizes, focused-edge keys), `story-route-modes.test.mjs` (the DG-412 no-splitter assertion now asserts the two edges); each new test fails with the source changes reverted. Walk: `checkPresenterResizing`, `checkPresenterStageFills` and the retention check in the story workflow walk, and the present walk's one-hairline check. Supervisor lands it; gate and walk results go in the READY.
* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 5 milestone(s) ticked. (task board waived)
