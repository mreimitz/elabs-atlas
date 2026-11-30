# Readiness accepts a newer add-only database schema Update Log

## 2026-11-30

* **Design (milestones 1 and 2)**: A migration's first line may carry a rollback mark, `-- rollback: add-only` or `-- rollback: no-rollback` (`server/managed/schema-version.mjs`, `rollbackMark`). The migrator records it in a new nullable column `schema_migrations.rollback` (checked to the two marks), adds the column to a table created before it, and refuses a malformed mark before it connects (`migration-mark-invalid`). Store readiness serves exactly the supported schema, or a newer one when every row above the supported version is marked `add-only` (`schemaServable`); it refuses an older schema, a gap, and any newer row that is unmarked or `no-rollback`. Readiness reads the mark through `to_jsonb`, so it also answers on a table without the column. No migration number was used.
* **"Same major"**: read as a rule for authors, not a version comparison: a breaking change (a new major) marks its first migration `no-rollback`, so the previous release refuses it. Migrations at or below 110 predate the mark and are never changed; `scripts/tests/migration-rollback-marks.test.mjs` requires a mark on every migration above 110.
* **Kept exact on purpose**: the backup export, the grants phase of `scripts/db-roles-managed.mjs` and `pnpm dev` still require exactly this build's schema version.
* **Limitation found**: a rollback through the release workflow still fails after an add-only migration. The previous release's migrate job reports `migration-checksum-drift` (its migrator has fewer files than the database records), and its grants job requires the exact version. Only a direct traffic switch to the previous revision works. Recorded in `docs/managed-deployment.md`, "Release workflow"; follow-up [DG-496](../DG-496-workflow-rollback-after-add-only/item.md).
* **Proof (milestones 1 and 2)**: unit tests `migration-rollback-marks`, `release-upgrade-check`, `managed-request-cost` and the other schema readers pass; DB suites `managed-rollback-readiness`, `managed-subject-key-migration` and `managed-db-roles` pass (14 tests, one run). The malformed-mark test fails with the migrator change reverted.
* **Milestone 3** (the live upgrade check against a previous-release image) waits for an idle test queue; the true release pair is DG-456's.

## 2026-11-24

* **Initialization**: Created roadmap item [item.md](item.md).
