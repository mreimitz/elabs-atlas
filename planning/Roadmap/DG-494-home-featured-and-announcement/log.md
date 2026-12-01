# Featured publications and the announcement line on Home Update Log

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-01 — dispatched

Dependencies retired on main (DG-489 retired at 9f383e7f). Dispatched by the lead as a next-wp batch-3 item on main `9f383e7f`, item branch `wp/DG-494`. Search stays on today's palette (DG-482 not retired).

Lead rulings 2026-12-01, RS-39:

- "Show on Home until" is offered on every server, with email on or off (draft contract section 5); the owner chose the same on 2026-12-01.
- The Home sentence is the announcement's subject line, trimmed by the server to one plain sentence; "Read the note" opens the full announcement in a dialog served by the same read; there is no administrator-typed link.
- The Home announcement read and dismissal have no MCP tools: they belong to the announcements family excluded by owner decision 2026-11-03 (DG-312). This item stays `in-item` for featured set and clear on the administration tools.
- Figures read "views in the last 30 days".
- The readers' wide featured lead card moves here from DG-492.

Lead decisions at dispatch: one administration tool for featured, matching the orphaned-folders tool; a person who may not read Public gets an empty featured list; featured stays first in the new user's list; the featured read's items carry optional summary and 30-day views, and the card shows no summary where none is stored.

## 2026-12-01 — 494-C1 built (branch wp/DG-494-c1)

Home reads the draft shapes as follows, for the server deliverables to match or the lead to rule otherwise: `GET /api/v1/home/featured` answers `{ items }` (at most two, the listing's item plus optional `summary` and `views30d`); `GET /api/v1/home/announcement` answers `{ announcement }` with `null` for none, else `{ id, text, subject, blocks }` where `blocks` are the paragraph and list blocks of the note (no `link`); `POST /api/v1/home/announcement/{id}/dismiss` answers 204. The announcement row, Featured label and the reader's wide card are drawn; the slot shows nothing for the announcement while loading or on failure, and Featured that fails to load is left out without failing New in Public.

## 2026-12-01 — batch stopped for the night (state on `wp/DG-494`)

Wind-down asked by the owner through the test supervisor. Nothing of this item is on main; the milestones stay open until it lands.

- **Built on `wp/DG-494` at `f2a6518b`** (base `9f383e7f`): featured publications (set and cleared by administrators, read by everyone who may read them, with 30-day views); the Home announcement in its own table, a Home-only save, the newest one read and dismissed per person; Feature on Home and Stop featuring in the item menu, "Show on Home until" in the announcement editor; the MCP administration tool `admin_home_featured`; three walk steps (`homeFeaturedShownFirstWalk`, `homeFeaturedWithdrawnWalk`, `homeAnnouncementDismissWalk`). Every deliverable passed review; the 494-E tool tests were fixed in one round and verified by the lead (28/28).
- **Not run yet:** `pnpm gate`; the DB suites `home-featured`, `home-announcement` and `announcements`; the three walk steps (their selectors were written without a run); the dev check against the state images the item names.
- **Left:** rebase on main and renumber the two migrations (`121-home-featured.sql`, `122-home-announcement.sql` on the branch) and the contract versions (placeholders API 1.54.0, MCP 4.25.0) to the next free numbers, asked of the supervisor at READY; then the end checks and READY.
- **Next step:** rebase `wp/DG-494` on main after DG-493 and DG-495 land, then run the end checks.
