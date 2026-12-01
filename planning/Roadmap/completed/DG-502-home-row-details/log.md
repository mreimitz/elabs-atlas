# Home row details the reads do not carry yet Update Log

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-01 — scope from the DG-488 findings

Allocated by the lead when DG-489 was dispatched (lead decision 2026-12-01, DG-489 question c): DG-489 builds row wording from the facts DG-488's reads carry, and this item adds the missing facts. The DG-488 findings (`docs/findings/2026-11-30-dg-488-needs-and-since.md`) explain why each is absent: folder grants have no `created_at`, a document share records no sharer, and project updates carry no stage. The other two parts struck there, the `design-major` kind and dismissing a row, are outside this item unless the owner asks for them.

## 2026-12-01 — dispatched

Confirmed by the supervisor on main `2e5f7897`, branch `wp/DG-502`. Lead's design: the template step reuses the inbox's previous-publication comparison; a folder share needs a grant time and a sharer, added as nullable columns on `folder_grants` (existing grants keep no time and never show as new shares; a role change keeps the first time); the project stage comes from the stage-change publication already stored; the product update's second line is the release note's title. The inbox `needs` and `since` verbs carry the new fields, documented in `docs/managed-mcp.md`. Version numbers are placeholders until landing.

## 2026-12-01 — built

Built on `wp/DG-502` (base `2e5f7897`).

- **Template step:** template-update rows in the needs read carry `template.step` (major, minor or patch) against the template's previous publication; Home says "6 of your stories follow this template · minor version".
- **Folder share:** migration 122 (`122-folder-grant-time.sql`, add-only) adds `folder_grants.created_at` (NULL for every earlier grant, then a `now()` default) and `granted_by`; a role change keeps both. The since read gains `folder-shared` ("<who> shared the folder <title> with you"), for user grants to the caller only, the same principal rule as `document-shared`. A grant counts only when its sharer is known: grants written by provisioning, starter content, profile saves and recovery carry no sharer and never show, so a person's own automatically created folders do not read as shared with them (builder's tightening of the lead's design, accepted by the lead).
- **Project stage:** `project-update` rows carry `stage` from the stored stage-change publication; Home says "<who> moved <title> to Released".
- **Product update:** `product-update` rows carry `headline`, the release note's title as one plain line cut to 120 characters; Home shows it as the second line.
- **MCP:** the inbox `needs` and `since` verbs carry the new fields; `docs/managed-mcp.md` documents them (MCP 4.26.0); contract API 1.58.0. Both numbers are placeholders until landing.

## 2026-12-01 — checks

- Unit: the touched Home, guard, contract, rollback-mark, boundary and version-pinned files, 331 of 331; typecheck, ESLint, Prettier, `pnpm words:check` and `pnpm mcp:reference --check` clean.
- Revert proof: 5 new unit tests fail without the change; 6 tests of new helpers are inconclusive (the helpers do not exist at the base), and their behaviour is covered by the DB suite.
- DB suite `managed-home-needs-since`: the first run failed one case (the test built folder services without the stub directory, so the directory inspection answered `unavailable`); after the test fix, 18 of 18.
- Walk step `homeFolderSharedWalk`: green, 13 of 13 checks, 42 s.

## 2026-12-01 — landed

Landed (supervisor, 2026-12-01): squashed as `03f14dba` on main (version pins resolved against DG-400 S0's API 1.57.0 to 1.58.0; migration 122 kept), rebased onto `472caa18`; fast gate green (1632 s, 906 unit files). Final numbers: API 1.58.0, MCP 4.26.0, migration 122.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 0 milestone(s) ticked. (task board waived)
