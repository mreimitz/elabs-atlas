---
type: "Roadmap Item"
title: "Upgrade a hosted server across many releases"
description: "Any operator running a released Atlas can upgrade a server across many schema versions with a documented, tested sequence: every writer and background job fenced before the first migration and kept fenced on failure, the result verified before service reopens, and recovery by restoring to a new server rather than switching traffic back."
tags: ["roadmap", "DG-531"]
timestamp: "2026-12-18T00:30:00Z"
status: "active"
milestone: "Now"
mcp: "n/a: operator upgrade procedure and its tests, no hosted capability"
---

# Upgrade a hosted server across many releases

## Goal

Any operator running a released Atlas can upgrade a server across many schema versions with a documented, tested sequence: every writer and background job fenced before the first migration and kept fenced on failure, the result verified before service reopens, and recovery by restoring to a new server rather than switching traffic back.

## Why it matters

Today the deployment contract offers rollback by switching traffic back, which a no-rollback migration (111) rules out, and Atlas has no maintenance mode. The first edition must jump from schema 101 to the current schema in production; the split leaves it with generic, released instructions and Atlas with no knowledge of that edition.

## Milestones

- [x] Operations contract: a released section of the deployment and runbook documents gives the multi-release sequence (fence the app and every scheduled job, back up, migrate, verify, reopen) and the failure path (stay fenced, restore to a new server, never switch traffic back across a no-rollback or unmarked migration)
- [x] Fencing checklist: every writer and background job the templates provision is named in the sequence, with how to stop it and how to confirm it stopped; a check fails when a new job is added without a fencing entry
- [x] Rehearsal from schema 101: a database test seeds Atlas's own test data at schema 101 (people signed in through the Entra adapter, grants, API keys, documents), migrates to the current schema, and proves every existing person signs in as the same subject with the same grants after migrations 103-107 and 113
- [x] Failure rehearsal: a migration forced to fail mid-sequence leaves the server fenced and the documented restore to a new server returns a usable service
- [x] Rollout never returns to an unsupported release: when the checks after the traffic switch fail, `rollout.sh` (repository and edition kit) moves traffic back only if the previous release runs on the migrated schema; otherwise it takes the app out of service and names the recovery step. Both cases tested
- [x] Life after a restore: the runbook's network arguments for a restored server are checked, and the template can adopt the restored server by name instead of deriving the old name, so a later template run neither recreates nor points back at the damaged server
- [ ] Released: the contract and its tests ship in a release whose notes name the sequence; no edition-specific text in the repository

## Owner decisions (2026-12-05)

- Atlas does not own any edition's deployment, servers or fork changes. This item is still part of the first edition's split (DG-394): Atlas checks that edition's upgrade path now, so the split ends in a clean cut. Every deliverable is generic: after the split the repository holds no knowledge of that edition, and its operators follow the released instructions.
- The first edition rehearses the upgrade on its own copy and owns its deployment and its corporate sign-in proof; this item proves the same path on Atlas's own test data.

## Test / gate

`pnpm gate` while building, plus the database suites the rehearsal reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
