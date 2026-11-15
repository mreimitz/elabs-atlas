# Editable database catalog in hosted Atlas Update Log

## 2026-10-10

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08, DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-10-07

* **Initialization**: Created roadmap item [item.md](item.md).

* **Implemented (2026-10-07)**: `server/catalog-core.mjs` (pure, shared with local mode); migration 012 (hosted catalog sources, images, version, append-only history with old and new text); seeding once into an empty tenant; managed `/api/catalog/*` routes with local mode's shapes plus `GET /api/catalog/revision` (reads any session; writes session + Origin + CSRF + administrator, re-checked in the transaction; 409 on stale revision; 413 on oversize); validation and built-in completion read the database catalog through a version-keyed provider; hosted frontend uses the live catalog, polls the revision, and shows editing only to administrators. Same batch: hosted sidebar Components/Templates folder trees with local-style menus; Profile (migration 013, name editable with the development identity only, picture everywhere). Evidence: `pnpm check` 2596/0; DB suites hosted-catalog, hosted-catalog-routes, profile, content-workflows (27), local-seed (5), db-roles (10), backup (2) pass; image build and smoke pass; throwaway Docker run: migrate to 13, catalog seeded once, admin edit persisted after reload, catalog subfolder created, new component in Components, profile name and picture shown. Independent review: no critical issue; history text and cheap polling fixed. Open: hosted folder rename (no server route yet; owner approved building it next); catalog not in the nightly git backup (DG-106).
