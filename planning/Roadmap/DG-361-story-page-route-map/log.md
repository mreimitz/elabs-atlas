# Story page as a route map: compare routes, preview scenes, and edit routes on the map Update Log

## 2026-11-19

* **Owner decisions** (first milestone met): keep both the page map and the per-route story map; scene order is story-wide; a new scene goes at the clicked position on the route being edited; deletes are immediate with Undo, no dialog, and a route's only stop cannot be deleted. Status set to active.
* **Owner decision (new route)**: New route offers Blank or a copy of an existing route.
* **Initialization**: Created roadmap item [item.md](item.md).
- 2026-11-19 — Delivery plan approved by the owner: a blank route starts with the story's first scene, drag stays in the studio map, story-wide Earlier and Later reuse the studio's move plans, one new operation `setRouteAudience` (contract 3.5.0).
