---
type: "Roadmap Item"
title: "Rollback through the release workflow after an add-only migration"
description: "Running the release workflow for the previous release works after a newer release applied only add-only migrations, so a rollback does not need a manual traffic switch."
tags: ["roadmap", "DG-496"]
timestamp: "2026-11-30T19:50:00Z"
status: "active"
mcp: "n/a: release workflow, no hosted capability"
---

# Rollback through the release workflow after an add-only migration

## Goal

Running the release workflow for the previous release works after a newer release applied only add-only migrations, so a rollback does not need a manual traffic switch.

## Why it matters

DG-457 keeps the previous release ready on a database a newer release extended with add-only migrations, but only a direct traffic switch reaches that state. The workflow's own path fails twice: the previous release's migrate job reports migration-checksum-drift because its migrator has fewer files than the database records, and the grants job (scripts/db-roles-managed.mjs) requires the exact schema version.

## Milestones

- [x] The migrator of a release accepts a database whose rows above its own last migration are all marked add-only, applies nothing and reports the newer schema; it still refuses unmarked or no-rollback newer rows and any checksum drift at or below its own migrations
- [x] The grants job accepts a database its build can serve (exactly its schema, or newer with every newer migration add-only) and refuses any other
- [ ] A rollback through the release workflow after an add-only migration is proven on real PostgreSQL: the previous release migrates, grants and answers ready

## Notes

- Design (2026-11-30): `compareApplied` in `scripts/migrate-managed.mjs` compares the recorded rows with the release's files. Drift at or below the release's last file (version, name or checksum) is still `migration-checksum-drift`, checked first; rows above it must be contiguous (a gap is drift) and all marked `add-only`, else `migration-schema-newer`. Then nothing is applied and the result is `{ version: <newest recorded>, applied: 0, newer: <count> }`.
- Design (2026-11-30): the grants job and store readiness read the schema through one SQL fragment, `schemaStateColumns` in `server/managed/schema-version.mjs`, and decide with the same `schemaServable`, so they accept exactly the same databases. The grants job reports `schemaVersion` as the newest recorded version.
- Known limit: the previous release's grants revoke runtime access to tables only the newer release created (the grants SQL revokes all, then grants its own list). The older code never uses them; the newer release's grants job restores them. Its backup job still requires the exact version (`docs/managed-deployment.md`).
- Proof for milestones 1 and 2 (2026-11-30): unit `scripts/tests/migration-newer-schema.test.mjs`; on PostgreSQL the last step of `scripts/integration/managed-db-roles.test.mjs` migrates a newer add-only release, then migrates, grants and probes readiness with this build, then adds a `no-rollback` migration and sees all three refuse.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
