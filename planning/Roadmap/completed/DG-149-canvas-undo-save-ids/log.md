# Canvas undo joins save-time ids to the edit Update Log

## 2026-11-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 2 milestone(s) ticked. (task board waived)

## 2026-10-15

* **Initialization**: Created roadmap item [item.md](item.md).
* **Origin (owner decision 2026-10-15)**: when DG-137's text-editor rule landed (a save's added story step and heading ids join the person's undo step; after an undo or redo they are sent without being written back), undo on the hosted diagram canvas still took those ids back as a separate step. Asked whether the canvas should follow the same rule, the owner chose a small follow-up item. Small and well bounded: the canvas history lives in the diagram store, and DG-137's `sentFor` handling in `src/managed/editing/managed-editing.ts` already covers the session side.
