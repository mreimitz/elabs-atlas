# Whiteboard walkthrough and Story scene Update Log

## 2026-12-05

* **Owner decision**: the first release waits for Present mode (DG-291). The wait is carried by DG-544; this item stays independent of DG-291.
* **Hardening**: Removed DG-291 (Present mode, active, all milestones open) from `depends_on`: the scene adapter contract this item needs shipped with DG-289 and is on main, so Story reading, Explore, thumbnails and PDF can ship without it; the presenter-and-audience proof for board scenes moved to DG-544. Recorded that Story PDF needs no new render kind, listed every scene-type list that must learn the type, added the interaction specification, MCP detail and an executable acceptance table. Open decision raised: what happens if DG-291 is still open at launch.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
