---
type: "Roadmap Item"
title: "Deploy kit with the compose and Azure targets"
description: "One tool rolls out an edition from its deploy folder: resolve the image to a digest, migrate, switch the app, check the version and readiness. Docker Compose and Azure are the two supported targets."
tags: ["roadmap", "DG-402"]
timestamp: "2026-11-30T18:00:00Z"
status: "active"
depends_on: ["DG-391", "DG-393"]
mcp: "n/a: deployment tooling, no hosted capability"
---

# Deploy kit with the compose and Azure targets

## Goal

One tool rolls out an edition from its deploy folder: resolve the image to a digest, migrate, switch the app, check the version and readiness. Docker Compose and Azure are the two supported targets.

## Why it matters

Today the rollout is a script tied to one Azure setup and to settings stored in the pack. A kit that reads the edition's deploy folder lets anyone run Atlas on one machine and keeps the existing Azure environment working.

## Milestones

- [x] Rollout steps of contract C4 as one tool that reads deploy/<target>/settings.json
- [x] compose target: edition, operations, render and PostgreSQL on one machine with no cloud account
- [x] azure target: today's registry task and rollout, reading the edition's deploy folder
- [x] Backup schedule documented and ready-made for both targets

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-c-edition-repository.md` (a proposal until this item makes it a current contract).

1. Contract C, criterion 5: the compose target answers ready, and `env.example` lists every key the server refuses to start without.
2. A rollout deploys by digest, runs the migration before the switch, and fails with the app unswitched when `/api/version` or readiness does not answer as expected.
3. The Azure target rolls out the neutral edition to a test environment with the same result as today's rollout script.
4. Contract E, scheduler criterion 5: the backup stays an operations job, documented for each target with its schedule.
5. No secret is in `settings.json` or printed by the tool.

## Owner-only verification (moved to DG-456)

Built and checked with stubbed `docker`, `az` and `curl` (log, 2026-11-30); these runs need a real engine, the owner's Azure account or the owner's go-ahead, so they belong to the pilot acceptance item DG-456:

- The compose rollout on a real Docker engine: a candidate that fails a check is refused and the app keeps its image; a good candidate is then switched and the app answers ready and its release.
- The Azure rollout of the neutral edition to a test environment, with the owner's go-ahead, giving the same result as today's rollout script.
- A run of the edition's registry task (`deploy/azure/release-task.yaml`), checking that the task runs the copied release scripts (`deploy/azure/release.sh` and the others, byte-identical to Atlas's `scripts/deploy/`).
- A backup job run and a restore on both targets (compose: `deploy/compose/backup.sh` from cron or the systemd timer; Azure: the scheduled `atlas-backup` job), following `docs/managed-runbooks.md` section 8.

## Dependencies

- DG-391
- DG-393

## Notes

- No Azure command was run in the research phase; the Azure target is verified in this item, by the owner or with the owner's go-ahead.
- Other platforms are documentation only (owner decision 6); the Vercel test has its own item.
- Deviation (2026-11-30): the edition's registry task (`deploy/azure/release-task.yaml`) runs only the release step. Build and push run on a machine with Docker, because the edition image's build arguments come from `atlas edition args`, which cannot run before a registry build step. Contract C5 allows this: running steps 2 and 4 "as a registry build task" is optional.

## Owner decisions (2026-11-21, question round)

- Docker Compose on one server is a supported way to run Atlas in production, with backup and upgrade instructions kept working in every release.
- Ready-made schedules for daily jobs and backups ship for compose and Azure here; the one for Vercel is written and tried in DG-404.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
