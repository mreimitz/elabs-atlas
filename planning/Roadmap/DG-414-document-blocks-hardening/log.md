# Document blocks hardening Update Log

## 2026-11-22

* **Carried from DG-165 part 8 (run 2026-11-22 (5), review round 3, non-blocking)**: no DB tests for the `pinsRefIds` paths of `resealIn`, the merged approval and `publishHeadIn`; `rewriteViews` can number a block revision above the block's head; an `unavailable` abort during `rewriteViews` has no rollback test; DB subtest i covers only a block not edited since submitting; the over-limit refusal's MCP version note; approving a Personal document whose diagram view shows the author's own draft is refused (`dependency-unpublished`) rather than published together, as for any Personal pin (DG-315 publishes along only into Public).
* **Initialization**: Created roadmap item [item.md](item.md).
