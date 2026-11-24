# One player for reading and presenting Update Log

## 2026-11-24

* **Presenter milestone ticked.** The run of 2026-11-21 left it open because no browser check saw a diagram scene in the presenter view (the harness test `scripts/tests/story-present-fit-browser.mjs` fits a stand-in box). The walk step `presentDiagramWalk` now checks it on a real diagram scene in the hosted app: the live stage is 16:9, inside its pane, as large as the pane allows, and every node of the diagram lies inside it (passed, 2026-11-24). The rest of the milestone was already on main: S switches to the presenter view, End story ends in one step (`scripts/tests/story-route-modes.test.mjs`, `story-present-fit-browser.mjs`), and the next press shows the next build or the next scene (`src/story-player/present/next-press.ts`). The presenter's controls are the DG-412 top bar (icons with names and tooltips, `src/story-player/present/labels.ts`), which took over this item's chrome. Every milestone is now ticked; the item is retired after the combined proof on merged main.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
