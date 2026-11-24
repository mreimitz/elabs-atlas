---
type: "Roadmap Item"
title: "Readiness accepts a newer add-only database schema"
description: "The previous minor release stays ready on a database that a newer release of the same major migrated, so an application rollback never needs a database restore."
tags: ["roadmap", "DG-457"]
timestamp: "2026-11-24T16:41:32Z"
status: "planned"
mcp: "n/a: readiness behaviour of the server, no hosted capability"
---

# Readiness accepts a newer add-only database schema

## Goal

The previous minor release stays ready on a database that a newer release of the same major migrated, so an application rollback never needs a database restore.

## Why it matters

Contract A5.2 promises that the previous minor release keeps running on the migrated database. Today readiness accepts exactly one schema version, so from 1.0.0 the release upgrade check blocks every release that adds a migration, and a rolled-back app sits at 503 behind the load balancer.

## Milestones

- [ ] Readiness passes when the database schema is at or above the supported version and every newer migration is add-only within the same major; it fails on an older or unknown schema
- [ ] Each migration records whether it is add-only or marked no rollback, and readiness refuses a database past a no-rollback migration
- [ ] The release upgrade check passes for a release that adds a migration, proven live against the previous release image

## Notes

- Found by the DG-391 upgrade check (2026-11-24). Store readiness in `server/managed/postgres.mjs` requires `max(version)` and `count(*)` of `schema_migrations` to equal `SUPPORTED_SCHEMA_VERSION` exactly, so a previous release answers 503 on any database a newer release migrated.
- Must land before 1.0.0: from then on `scripts/release/upgrade-check.mjs` blocks a release whose previous release is not ready on the migrated database.
- Hardening from the DG-391 review: the upgrade check probes an empty database migrated only by the new release. A stronger check migrates with the previous release's ops image first, writes a row, then migrates with the new one and probes the previous runtime.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
