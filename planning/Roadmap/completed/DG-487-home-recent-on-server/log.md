# Home reads: recent work kept on the server Update Log

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-11-30 (landing)

* **Owner decision**: leave images out. Images and brand templates never appear in recent work; their views are still stored and still count in view statistics.
* **Built**: `GET /api/v1/me/recent` (contract 1.34.0), the person's recent work from the asset views and revisions the server already stores, with one additive index (migration 114, renumbered by landing order); the MCP verb `activity` `recent` (MCP contract 4.18.0); the browser's recent list now reads the server instead of local storage. Review: two rounds; round 1 findings fixed, round 2 PASS.
* **Checks**: listed in the landing commit and the READY message.

## 2026-12-01 — retired

Landed on main as 8b1d9805 (fast-forward by the supervisor; merged-main gate green in 926 s over all unit files, DB catalog-store and catalog-references green; the owner's server on port 6181 restarted). Before landing: touched unit files green on 136fa874, DB managed-recent-work 15/15, walk steps readerOpenWalk, referencePickerLoadingWalk, detailsPanelHomeWalk and assetCoverWalk 35/35 on the pre-rebase head e513cd75 (not re-run after the rebase onto stack12; the rebase touched only version comments and the generated MCP reference). Retired with `/complete-roadmap --no-task-board` into DC-04.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 4 milestone(s) ticked. (task board waived)
