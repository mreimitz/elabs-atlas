# Catalog, starters, templates and components in hosted Atlas Update Log

## 2026-10-10

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08, DC-07. 1 milestone(s) ticked. (task board waived)

## 2026-10-06

* **Initialization**: Created roadmap item [item.md](item.md).

* **Implemented (2026-10-06, uncommitted on `dg-102-local-docker`)**: release catalog (`src/catalog/release-catalog.ts`, engine `RELEASE_CATALOG`, `scripts/managed-release-sources.mjs`), built-in base and `builtInReferences`/`releaseContextDescriptors` in the catalog adapter, server-side built-in completion in `capture` (create, save, spec validate; inherited pins become explicit selections when an edit adds a part), dialect 2 in the managed engine, Start-from starters in hosted New diagram, component references drawn from the render snapshot in view, review and editor. Rulings: completion on the server instead of the client; no separate release-catalog hash; read-only catalog browsing deferred. Gates: `pnpm check` exit 0 (2523 tests, 0 failed); DB suites `--content-workflows-only` 27/0, `--catalog-only` 14/0, `--local-seed-only` 5/0; `pnpm build:managed`, `pnpm image:managed`, `pnpm smoke:managed` exit 0. Real Docker run (throwaway project, images built one at a time): example renders catalog parts; the customer-landscape template draws its Analytics Cloud tenant component; New diagram → Process / Approval creates a `kind: process` document. Not verified: submit and approve of a starter-created document in the browser; Monaco `ref:` suggestions in hosted mode. Open: read-only catalog page (milestone open). Independent review: no critical issue; two important findings accepted as rulings (current-registry re-proof when an edit adds a part; catalog drift not in the static hash).
