# Deployment catalog defaults and completion test Update Log

## 2026-11-05

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-02, DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-11-02

* **Built**: a catalog part may supply `artifacts` (1 to 8 `{name, version}`) and `replicas` (1 to 999) as defaults; a node referencing the part inherits them, its own key wins and `artifacts: []` draws none. Invalid part values are reported (`catalog-artifacts-invalid`, `catalog-replicas-invalid`) and ignored. Both the bundled and the repository catalog readers, the hosted catalog snapshot check, the managed API schema, the published viewer and the dialect guides carry the keys.
* **Migration 068**: one `CREATE OR REPLACE` of `valid_catalog_metadata` that also accepts `part.artifacts` and `part.replicas`; additive, no grants, no row rewrite. Its run on live data belongs to DG-123 at retirement.
* **Tests**: `scripts/tests/deployment-catalog-defaults.test.mjs` (fails without the change, 6 of 6), `scripts/tests/deployment-completions.test.mjs` (editor offers both keys; the keys predate this item, so it is coverage, not a fix proof), and new part cases in the catalog store DB suite.

## 2026-10-26

* **Release scope**: owner decision 2026-10-26 (about 15:05): never-started items without a release now hold this release, this item among them; Presentations (DG-223 to DG-230) does not. See [the current plan](/Roadmap/plans/current.md), "Release scope (2026-10-26)".

## 2026-10-25

* **Initialization**: Created roadmap item [item.md](item.md).
