---
type: "Roadmap Item"
title: "Rollback through the release workflow after an add-only migration"
description: "Running the release workflow for the previous release works after a newer release applied only add-only migrations, so a rollback does not need a manual traffic switch."
tags: ["roadmap", "DG-496"]
timestamp: "2026-11-30T19:02:46Z"
status: "planned"
mcp: "n/a: release workflow, no hosted capability"
---

# Rollback through the release workflow after an add-only migration

## Goal

Running the release workflow for the previous release works after a newer release applied only add-only migrations, so a rollback does not need a manual traffic switch.

## Why it matters

DG-457 keeps the previous release ready on a database a newer release extended with add-only migrations, but only a direct traffic switch reaches that state. The workflow's own path fails twice: the previous release's migrate job reports migration-checksum-drift because its migrator has fewer files than the database records, and the grants job (scripts/db-roles-managed.mjs) requires the exact schema version.

## Milestones

- [ ] The migrator of a release accepts a database whose rows above its own last migration are all marked add-only, applies nothing and reports the newer schema; it still refuses unmarked or no-rollback newer rows and any checksum drift at or below its own migrations
- [ ] The grants job accepts a database its build can serve (exactly its schema, or newer with every newer migration add-only) and refuses any other
- [ ] A rollback through the release workflow after an add-only migration is proven on real PostgreSQL: the previous release migrates, grants and answers ready

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
