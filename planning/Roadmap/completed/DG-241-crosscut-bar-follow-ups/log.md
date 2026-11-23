# Cross-cutting bar follow-ups Update Log

## 2026-11-23

* **Owner decision 2026-11-23**: a crosscut bar stays a zone only; the milestone "Single node as a crosscut bar" is dropped, not deferred. With milestones 1 and 2 landed (6047c019) the item is retired.
* **Refit after drag**: a lifted crosscut route (DG-232) now carries what it was laid out against (`route.crosscutFit`: bar, content, members, sides) and the canvas refits it to the boxes as they stand (`src/edges/crosscut-refit.ts`): its content end follows the content's border, its bar end the bar's, its place along the flow the middle of the members it serves, kept inside the stretch content and bar share (the bar's own extent once content is dragged clear of it); the label moves with it, bridges are dropped until the next layout. Nothing moved draws the laid-out route unchanged. This shows while a node is dragged and while the first-drag prompt waits; manual layout draws no lifted routes, so a kept drag needs nothing more.
* **Story markers and selection for absorbed flows**: the drawing flow draws the route selected when any flow it draws is selected, and stacks the story markers of those flows under its own, in the route's flow order.
* **Single node as a crosscut bar**: not started. It makes `layoutRole: crosscut` on a node valid, which the file format rejects today (`invalid-layout`) and which the owner decision of 2026-10-25 left out ("a crosscut bar is a zone only"). Waiting on an owner decision; logged in the open decisions. The item stays active.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-02. 0 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Release scope**: owner decision 2026-10-26 (about 15:05): never-started items without a release now hold this release, this item among them; Presentations (DG-223 to DG-230) does not. See [the current plan](/Roadmap/plans/current.md), "Release scope (2026-10-26)".

## 2026-10-25

* **Initialization**: Created roadmap item [item.md](item.md).
