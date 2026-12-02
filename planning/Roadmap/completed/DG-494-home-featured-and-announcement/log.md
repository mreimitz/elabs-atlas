# Featured publications and the announcement line on Home Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 4 milestone(s) ticked. (task board waived)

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

## 2026-12-02 — rebased on main and end checks run

- **Rebased** as one commit on main `f374248e` (the 28 reviewed commits are kept at `wp/DG-494-pre-rebase`). Numbers assigned by the test supervisor: migrations `126-home-featured.sql` and `127-home-announcement.sql`, schema version 127, API contract 1.62.0, MCP contract 4.29.0.
- **DB suites:** `managed-home-featured` 12/12, `managed-home-announcement` 3/3, `managed-announcements` 8/8, `managed-better-auth` 22/22.
- **Walk:** `homeFeaturedShownFirstWalk`, `homeFeaturedWithdrawnWalk`, `homeAnnouncementDismissWalk` green. Two walk fixes on the first run: the featured card is scrolled into view before its "…" menu is opened (a card loads its document, and with it the menu, only once it is on screen; New in Public sits below the fold at 1440x900), and the dismissal step now waits for the server's 204 before reloading, because Home hides the line at once and records the dismissal in the background.
- **Unit tests reached by the change:** 638 run; the one failure was the DG-495 contract test still pinning MCP 4.28.0, updated to 4.29.0 (69/69). Typecheck 0, ESLint 0 errors, `words:check` 0, `mcp:reference --check` matches.
- **Dev check** (`pnpm dev:managed --ephemeral`, 1440x900, the default pack, light and dark): an administrator features a diagram in Public and posts a Home announcement valid for seven days; the reader sees the Featured label first in New in Public in the theme's primary text colour, the announcement line with "Read the note" and the note in a dialog; after the reader dismisses it, the reader's announcement read is empty and a third person still gets it. No page errors, no sideways scroll.
- **Not checked:** the themes of organization packs other than the default one.

## 2026-12-02 — renumbered after DG-521, DG-522 and DG-514 landed

The post-rebase review on `f374248e` passed with no blocking findings; the walk's three steps were green there (33/33). The test supervisor then landed DG-521 (migration 126), DG-522 (API 1.62.0) and DG-514 (API 1.63.0, MCP 4.29.0) first. Rebased as one commit on main `ad792ef2`: migrations `127-home-featured.sql` and `128-home-announcement.sql` (bodies unchanged), schema version 128, API contract 1.64.0, MCP contract 4.30.0. The conflicts were version pins and their comment chains only; the capabilities snapshot was rewritten and differs only in the version string.

Non-blocking review findings carried to the retirement: the dismissal is sent in the background, so a reload within moments of Dismiss can cancel it and the line comes back (a `keepalive` request or a follow-up item would close it); and the dev check covered the default pack's theme only.

## 2026-12-02 — end checks on the renumbered tree; landed; retired

On `52615a46` (the same code as `0d418b61`, rebased onto `dce3d08a` with planning-only changes): DB suites `managed-home-featured` 12/12, `managed-home-announcement` 3/3, `managed-announcements` 8/8, `managed-better-auth` 22/22; the version, contract, capabilities and MCP-pin unit tests 403/403; typecheck 0, `words:check` 0, `mcp:reference --check` matches. The default tools/list is 58,575 bytes on main and on the branch (the new tool sits in the admin group). The walk's three steps were last run on `f374248e` (33/33); since then only version pins changed. The supervisor's landing gate on `0d418b61` failed 2 of 10,606 unit tests in `managed-repeated-requests`: its page did not name the Home announcement's keyed save, nor the featured write and the dismissal (both safe to repeat). Added them (`eb6038d1`; the test fails with the page reverted and passes with it, 4/4). The test supervisor landed it as `18f5e08a` (cherry-picked after DG-524; its landing gate green, 941 of 1293 unit test files in 1488 s; the 117 DB suites it reaches go to the night run of every suite).

Known gaps carried to the record: the dismissal is sent in the background, so a reload within moments of Dismiss can cancel it; only the default pack's theme was checked in light and dark.
