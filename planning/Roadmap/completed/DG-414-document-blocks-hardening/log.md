# Document blocks hardening Update Log

## 2026-11-24

* **Milestone "Gates" met (supervisor proof)**: `pnpm gate` by the builders at landing; the DB suites the change reaches inside `pnpm gate --db all` on `95c1b585` (exit 0, 2537 s); walk steps `documentBlocksWalk` (73 s) and `documentBlocksExplorerWalk` (29 s) inside the whole walk on `1ef8573f` (840/840 checks, exit 0); no `src/` change between `1ef8573f` and `95c1b585`. Ticked.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 0 milestone(s) ticked. (task board waived)

## 2026-11-22

* **Landed (run 2026-11-22 (6))**: milestones 1 to 4 on main as one commit. The leave guard holds browser Back without the Navigation API (a capture-phase `hashchange` fallback) and the walk checks leaving by a sidebar row; a diagram-view refusal shows beside the Diagram row and clears when a diagram is chosen; `DocumentBlocksList` is deleted; MCP block refusals carry hints and the block tools have their own `editLive` text; titles count characters; adopt uses the document's `maxBlocks` and writes a `block.adopt` audit row; DB tests cover reseal, restore, a deleted block's carried pin and the hero recheck's 412. Checks: `pnpm gate` exit 0 (453 s); walk `documentBlocksWalk,documentBlocksExplorerWalk` 126/126; DB suites `managed-mcp-document-blocks`, `managed-document-block-publication` (19/19) and `managed-publish-together` (17/17). The Gates milestone stays open: the change reaches 13 DB suites, and the other 10 are the supervisor's proof run.

* **Done: test strengthened (run 2026-11-22 (6), review round 2 of `wp/DG-414-svc`, non-blocking)**: the hero is now edited to a third picture before the plain save, and the test checks its head is revision 3 while the restore carries revision 2 (`managed-document-block-publication` 19/19). Originally: in `managed-document-block-publication`'s deleted-block restore, the restored revision pins the hero at its head revision (2), so a restore that wrongly read the deleted block's head would pass too. Edit the hero to a third definition before the plain save, so the head differs from the carried pin.

* **Reseal pins (run 2026-11-22 (6), review of `wp/DG-414-svc`)**: the `pinsRefIds` branch of `resealIn` (`server/managed/review-services.mjs`, about line 1944) looks unreachable: a reseal starts from the current publication's revision, whose Personal pins `draftPlan` already switched to Public copies on the first pass, so `plan.ids` is empty at reseal time. It stays uncovered by a DB test; the reseal itself gets one (a block pin carried through `resealIn`).

* **Carried from DG-165 part 8 (run 2026-11-22 (5), review round 3, non-blocking)**: no DB tests for the `pinsRefIds` paths of `resealIn`, the merged approval and `publishHeadIn`; `rewriteViews` can number a block revision above the block's head; an `unavailable` abort during `rewriteViews` has no rollback test; DB subtest i covers only a block not edited since submitting; the over-limit refusal's MCP version note; approving a Personal document whose diagram view shows the author's own draft is refused (`dependency-unpublished`) rather than published together, as for any Personal pin (DG-315 publishes along only into Public).
* **Initialization**: Created roadmap item [item.md](item.md).
