# Home for a new user: start here, examples and setup Update Log

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-01 — lead decisions before dispatch

Questions raised while writing the dispatch brief, answered by the supervisor (lead decision 2026-12-01):

- Settings gets a small tab address (a settings tab chosen by the hash) in this item, with a unit test and walk coverage; the item then points DG-489's orphaned-folders row at it.
- MCP disposition changes from "n/a" to "in-item": the item's read routes reach MCP in this item (tool or argument, documented row in `docs/managed-mcp.md`, contract bump). A mark or dismiss write route proposed to stay browser-only needs an owner exclusion, asked through the supervisor before it is built.
- "Shared with you" rows show the title and "Shared with you"; the sharer's name and the permission line are dropped (the read carries neither).
- The narrow-screen order for a new user is the one written in the dispatch brief (no state image covers it).

## 2026-12-01 — dispatched

Dependencies retired on main (DG-489 retired at 9f383e7f). Dispatched by the lead as a next-wp batch-3 item on main `9f383e7f`, item branch `wp/DG-491`. Search stays on today's palette (DG-482 not retired).

Lead rulings 2026-12-01, RS-39:

- Keep both "Start from a template" in the hero and the Start here card's "Browse templates", as drawn: the owner approved the third version (RS-39 owner review notes, item 4), the build spec puts the template action in the hero, and the concept's Start here row has the template card; the crop marks go on "Ask your assistant".
- Get set up shows for every person until done or hidden: the concept's slot table rules over the state images.
- The Settings tab address moves to DG-495, which lands first and needs it for "Statistics"; this item repoints the orphaned-folders and template-update rows to it.

Lead decisions at dispatch: Needs you and Since stay in the new user's side column (the concept table and its quiet-day rule); the template-update row falls back to plain Settings; the setup read sits on the `inbox` MCP facade; its routes get their own module.

## 2026-12-01 — owner decision: hiding the setup list stays out of MCP

The owner answered "Only the person hides it" (relayed by the lead). The setup read reaches MCP in this item as the `inbox` verb `setup` (`getMySetup`, MCP contract 4.25.0); hiding the list (`POST /api/v1/me/setup/hide`, `hideMySetup`) is excluded from MCP as family `home-setup-hide`, decided 2026-12-01. The item's `mcp` field records both.

## 2026-12-01 — batch stopped for the night (state on `wp/DG-491`)

Wind-down asked by the owner through the test supervisor. Nothing of this item is on main; the milestones stay open until it lands.

- **Built on `wp/DG-491` at `07ffbdb0`** (base `9f383e7f`): the new user's Home slots (Start here, examples, Get set up, Shared with you, Active projects, the last two absent when empty); the setup facts and the stored hide flag on the server with the `home-setup` DB suite (491-A); the contract section "Setup facts (DG-491)", `getMySetup` and `hideMySetup`, the `inbox` MCP verb `setup` and the `home-setup-hide` exclusion (491-D, reviewed, one fix round); four walk steps (`homeNewUserStartHereWalk`, `homeNewUserKeyTicksSetupWalk`, `homeNewUserHideSetupWalk`, `homeNewUserFlipsToAuthorWalk`).
- **Checked:** the implementers' unit tests; the `home-setup` DB suite 10/10 on the 491-D branch; the inventory tests after the review fix (33/33).
- **Not run yet:** the four walk steps (the one attempt did not start: the machine was overloaded, exit 75); `pnpm gate`; the dev check against state image 02.
- **Left:** 491-C (New in Public as a list for the new user, and the Settings targets that use DG-495's tab address) once DG-494 and DG-495 are on main; then rebase on main, take the next free migration number (`121-home-setup.sql` on the branch) and the next contract versions at landing; the end checks of step 7, with the four new-user walk steps placed before `homeAnnouncementDismissWalk`.
- **Next step:** after DG-494 and DG-495 land, rebase `wp/DG-491` on main and dispatch 491-C.
