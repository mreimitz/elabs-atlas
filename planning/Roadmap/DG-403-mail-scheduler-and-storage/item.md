---
type: "Roadmap Item"
title: "Mail, scheduler and storage ports"
description: "The three places where Atlas depends on one platform become interfaces with a choice of adapters: mail (the person's Microsoft mailbox, SMTP, or none), daily jobs (in-process timer or an outside trigger) and binary storage (database, S3-compatible bucket or a directory)."
tags: ["roadmap", "DG-403"]
timestamp: "2026-11-30T01:30:00Z"
status: "active"
mcp: "n/a: internal ports add no hosted capability, and email off (B2) changes only browser-only email routes MCP excludes (invitations, sharing email, fix notices, announcements); the run-due trigger route (POST /internal/jobs/run-due) is built but not mounted, pending the owner's MCP disposition of it (owner 2026-11-29), and this field changes when it is recorded"
---

# Mail, scheduler and storage ports

## Goal

The three places where Atlas depends on one platform become interfaces with a choice of adapters: mail (the person's Microsoft mailbox, SMTP, or none), daily jobs (in-process timer or an outside trigger) and binary storage (database, S3-compatible bucket or a directory).

## Why it matters

Without Entra nothing can send email today; on platforms that stop idle processes the daily jobs never run; and a hosted PostgreSQL with a size limit caps the number of images. Each port keeps today's behaviour as its default.

## Milestones

- [ ] Mail port with graph-delegated, smtp and none
- [ ] Scheduler port with in-process and external, over runDue
- [ ] Storage byte-store port with database; s3 and filesystem only if the owner wants them in the first version
- [ ] One conformance suite per port, run against every adapter

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-e-platform-ports.md` (a proposal until this item makes it a current contract).

1. Contract E, mail criteria 1, 2, 3 and 5 (criterion 4 belongs to the Team sign-in item).
2. Contract E, scheduler criteria 1 to 4 (criterion 5 belongs to the deploy kit item).
3. Contract E, storage criteria 1, 2, 4 and 5; criterion 3 for each non-database adapter that is built.
4. With no adapter key set, every existing email, daily-job and asset test passes unmodified.

## Dependencies

None.

## Notes

- The three ports are independent and may be split into three items when work starts.
- Open question of contract E for the owner: is object storage needed in the first public version, or only the port with the database adapter?
- Owner 2026-11-29: the run-due trigger route's MCP disposition is undecided; the route is not mounted until it is recorded, and the item stays open until then.

## Owner decisions (2026-11-21, question round)

- Storage: only the port and the `database` adapter are built in the first public version; `s3` and `filesystem` are not.
- Mail: a deployment may configure one system sender address (the `smtp` adapter) for messages nobody triggers, such as password resets and digests. With Entra sign-in, invitations and shares still go from the person's own mailbox.
- A mail service reached over an HTTP API is not part of the first version; SMTP covers it.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
