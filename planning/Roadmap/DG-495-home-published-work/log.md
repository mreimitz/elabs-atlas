# Your published work on Home Update Log

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-01 — dispatched

Dependencies retired on main (DG-489 retired at 9f383e7f). Dispatched by the lead as a next-wp batch-3 item on main `9f383e7f`, item branch `wp/DG-495`. Search stays on today's palette (DG-482 not retired).

Lead rulings 2026-12-01, RS-39:

- Figures read "views in the last 30 days" (views30d under the statistics rules).
- No new MCP tool: the existing statistics, comment and used-in tools return these figures.
- "Statistics" opens Settings › Activity, the person's own figures, for everyone; this item adds the Settings tab address that makes that possible (moved here from DG-491).

Lead decision at dispatch: the read gets its own route module.

## 2026-12-01 — own views

Lead ruling 2026-12-01 (lead of the Home track batch): `views30d` follows the statistics rules as they are, so the owner's own views of their draft are not counted, while their views of the publication are. The contract records it under "Published work (DG-495)" (API contract `1.54.0`, placeholder version until landing). The MCP disposition stays as recorded at dispatch until the owner answers whether the read is excluded from MCP or carried to it.

## 2026-12-01 — MCP disposition

Owner decision 2026-12-01, "Home only for now": the read stays off MCP. `listMyPublished` only aggregates, for the Home tile, figures MCP clients already read through `asset_stats`, the comment list and the used-in read. Exclusion family `home-published` cites it (decided 2026-12-01); the item's `mcp` field is now `excluded`.

## 2026-12-01 — batch stopped for the night (state on `wp/DG-495`)

Wind-down asked by the owner through the test supervisor. Nothing of this item is on main; the milestones stay open until it lands.

- **Built on `wp/DG-495` at `8b3e7f93`** (base `9f383e7f`): `GET /api/v1/me/published` with its DB suite, the "Your published work" block on Home, the Settings tab address ("Statistics" opens Settings › Activity), the contract section "Published work (DG-495)", the `home-published` MCP exclusion (owner 2026-12-01), and the walk step `homePublishedWorkCountsWalk`. Every deliverable passed review.
- **Not run yet:** `pnpm gate`; the DB suite `home-published`; the walk step; the dev check against the prototype.
- **Open, no ruling yet:** whether images and brand templates belong in published work (the read lists them today).
- **Left:** rebase on main and take the next contract version (placeholder API 1.54.0), asked of the supervisor at READY; then the end checks and READY. Carry-overs from review, not blocking: the API-key test uses its own pepper; `home-published` is named in the docs paragraph, not in a table row.
- **Next step:** rebase `wp/DG-495` on main after DG-493 lands, then run the end checks; DG-495 lands before DG-494 and DG-491.
