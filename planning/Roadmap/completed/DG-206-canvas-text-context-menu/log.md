# Shared right-click context menu for canvas and text Update Log

## 2026-10-27

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-02, DC-03. 2 milestone(s) ticked. (task board waived)

## 2026-10-25

* **Milestone audit against main** (`9e557172`): milestones 1, 2 and 4 ticked (unit test `context-actions.test.mjs`; the four steps run alone with `--only keysWalk,compareReviewWalk,contextMenuWalk,draftLockWalk` on a throwaway hosted server from `9e557172`: 117/117 checks passed, step 25 (`contextMenuWalk`) 42 checks in light and dark: node, flow and zone menus, no browser menu, one Escape, Shift+F10 and focus return, Copy link to here opening with the node focused, the marquee kept until the second Escape, Mark an area…). Not done: milestone 3 (document targets: selection, block, chart part, embedded figure, Mark this section…), which waits for DG-193; milestone 5's document half; from review, the focus settler cannot tell a user's click from a reset. `live-view.tsx` still cancels `contextmenu` on its root; the menu listens in the capture phase around it.
* **Landing on main**: squashed with the rest of `wp/collab-2` into one commit for the three items (the orchestrating session asked for one squashed commit for the branch; the owner rule of 2026-10-25 is one commit per item); the full DB run and the hosted walk move to the shared proof on merged main run by the orchestrating session. Not retired yet: its document half (DG-206-b, with the settler user-click fix) waits for DG-193.
* **Merged to wp/collab-2**: Diagram half of milestones 1, 2 and 4: the shared right-click menu as a layer (registry, target resolver, node, flow, zone, lane, step and message targets, Menu key and Shift+F10), area marking by marquee, Copy link to here with `&focus=`, and walk step 25, at `42ae1be5` after one fix round (the focus link now re-applies until it holds; a right press on a flow label ends its hover card). Reviewer round 2 PASS with `pnpm gate` exit 0 after 157 s; the merge gate's code steps passed after 251 s (planning failed on a DG-214 log ordering the lead fixed in `7a745258`). Still open: document targets (waits for DG-193), milestone 3, and from review: the focus settler cannot tell a user's click from a reset during its settle window, so it should stop on a user change. Browser proof runs at the batch-end walk.

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
* **Waiting**: Owner decision 2026-10-25: the collaboration wave does not build ahead of the UI track. This item starts once DG-186 (layers and Escape) and DG-193 (block link format) are on main, per the blocked-by edges in `plans/current.md`. Nothing was built.
