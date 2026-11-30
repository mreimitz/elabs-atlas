# Home reads: recent work kept on the server Update Log

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-11-30 (landing)

* **Owner decision**: leave images out. Images and brand templates never appear in recent work; their views are still stored and still count in view statistics.
* **Built**: `GET /api/v1/me/recent` (contract 1.34.0), the person's recent work from the asset views and revisions the server already stores, with one additive index (migration 114, renumbered by landing order); the MCP verb `activity` `recent` (MCP contract 4.18.0); the browser's recent list now reads the server instead of local storage. Review: two rounds; round 1 findings fixed, round 2 PASS.
* **Checks**: listed in the landing commit and the READY message.
