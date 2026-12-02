# Legacy over-long titles: the four gaps left after DG-523 Update Log

## 2026-12-02

* **Initialization**: Created roadmap item [item.md](item.md).
* **Build decisions** (supervisor answers, owner paste line 2026-12-02): the refusal rule and the folder-publication blocker are both `title-too-long`; no write persists a shortened title, so a legacy document is refused or left out and the person renames it; Used in and the Home count list legacy sources, ordered by `lower(left(title,512)), id`.
* **Index check**: no index on `documents` served `lower(title)` for the Used in or Home queries (both are driven by `reference_edges`); the only title indexes are migrations 108 and 125's folder and visibility listings. So the new order key needs no migration, and the reserved migration 129 is released. Contract API 1.66.0, MCP 4.32.0.
* **Known limit**: a Used in position token issued before this change may land one row off when a listed title is over 512 characters; no compatibility code (supervisor decision).
* **MCP**: no tool description or argument changed, so the default tools/list size is unchanged; the rule reaches MCP as `rule` plus a rename hint on the error.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 4 milestone(s) ticked. (task board waived)
