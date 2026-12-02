# Your published work on Home Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 3 milestone(s) ticked. (task board waived)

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

## 2026-12-02 — published kinds; rebased

Owner decision 2026-12-02, "Keep everything": images and brand templates stay in Your published work, beside every other published kind. The read already lists every kind, so nothing changes in code; the contract's "Published work (DG-495)" section now says so. The open point from the night stop is closed.

Rebased `wp/DG-495` onto main `531a5d42`. Main had meanwhile gained the Settings tab address (`#settings&tab=<id>`, DG-399 D7b), so the branch's own copy of it was dropped in favour of main's: "Statistics" opens Settings › Activity through main's address, a release link still wins About, and the branch's route and settings tests now check main's behaviour. Contract version placeholder `1.61.0` (main is `1.60.0`), confirmed by the supervisor at landing; no MCP contract change (the `home-published` exclusion only, `pnpm mcp:reference --check` clean).


## 2026-12-02 — review and end checks; READY

- **Review (rebased branch):** FIX, one blocking finding: the route and settings tests passed on the base, since they pinned main's Settings tab address rather than this item. Fixed as a small fix: both tests dropped (main's own tests cover the address); the Statistics target moved into the model as `STATISTICS_ROUTE`, with a test that it is Settings › Activity and that the address round trips. Fail-without-fix: with the constant removed the test fails; restored, it passes (7 of 7).
- **Checks, all green:** DB suite `managed-home-published` 8/8; walk step `homePublishedWorkCountsWalk` (52 s); unit files home-published-model, home-route, settings-ui, sign-in-settings-ui, managed-contract, managed-changed-since-visit, managed-story-exports, story-links, story-manifest-motion, home-model, home-page-model, managed-mcp-coverage-inventory; `pnpm words:check`; `pnpm mcp:reference --check`; `pnpm typecheck`; ESLint and Prettier on the changed files; `pnpm planning:check` (45 tests).
- **Dev check (`pnpm dev:managed:check`, ephemeral):** the throwaway hosted server starts, stops on Ctrl+C and SIGTERM and cleans up; the full run then fails at "seed created the example content", because one seeded example now imports as shared while the check expects two private drafts. The same failure happens on main `fdab9801` without this branch, so it is main's, reported to the supervisor.
- **Carry-overs, not blocking:** the API-key test uses its own pepper; `home-published` is named in the docs paragraph, not in a table row; one contract-test failure the reviewer saw once and could not reproduce.
- **Rebased onto main `fdab9801`** and squashed for landing; contract version `1.61.0` is the placeholder the supervisor confirms.

## 2026-12-02 — landed; dev check in light and dark; retired

- **Landed** on main as `9c90d7db` (inside `6075cadb`); the supervisor's gate on the landing stack was green (910 of 1282 unit files reached).
- **Dev check** (the last open end check), on main `6075cadb`: `pnpm dev:managed --ephemeral --port 0` at 1440x900, in the neutral pack's one shipped theme, light and dark. Alex Admin published two documents in a folder read by Chris Colleague; Chris opened one. Home's "Your published work" showed three rows: "Payments platform overview" with "1 view in the last 30 days", then two catalog entries with no figure line (zeros left out). "Statistics" opened `#settings&tab=activity` on Activity. Chris, with nothing published, had no block. No page errors, no sideways scroll in either scheme. Screenshots on the lead's machine, `.local/evidence/DG-495/`.
- **Not checked:** other organization packs' themes (only the neutral pack ships here), as for DG-493.
- Every step's check is met; retired under the owner decision of 2026-10-11.
