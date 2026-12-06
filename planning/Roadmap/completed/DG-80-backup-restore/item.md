---
type: "Roadmap Item"
title: "Protected backups and verified one-hour/four-hour recovery"
description: "Protected backups and verified one-hour/four-hour recovery"
tags: ["roadmap", "DG-80", "internal-v1", "azure-internal", "M4", "P0"]
timestamp: "2026-12-06T19:28:49Z"
status: "done"
depends_on: ["DG-78", "DG-74", "DG-65"]
effort: "L (estimate; revalidate before implementation)"
mcp: "n/a: backups and an operator restore CLI acting with a database credential, no hosted capability (supervisor decision 2026-11-24, pending owner review)"
milestone: "M4"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-80 — Protected backups and verified one-hour/four-hour recovery

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Bounded implementation slices are authorized; Azure provisioning, spending, corporate identity registration and production promotion remain owner actions. Progress and evidence are in this item's log.

## Owner decisions that change this item

- Owner decisions of 2026-10-05: an additional nightly git backup of every live document, including everyone's Personal areas and private drafts, to a separate private GitHub repository. It complements PostgreSQL point-in-time recovery, which remains the recovery path for the RPO/RTO acceptance.

## Finding and scope

Version history is a user feature, not a disaster-recovery mechanism. The agreed baseline is at most one hour of lost saved work and service restoration within four hours.

## Steps and checks

1. Configure managed PostgreSQL point-in-time recovery and asset recovery with approved locations/retention. Separate backup administration from runtime credentials.
2. Create consistent database/asset manifests and longer-term exports under the approved archive policy. A daily export alone cannot satisfy the one-hour data-loss target.
3. Preserve assets needed by any retained revision or recovery point. Inventory schema versions, images, infrastructure, keys, grants, ownership, proposals, audit, and session invalidation in the restore procedure.
4. Restore into isolation; validate hashes, data/history/references, approval state, and current corporate identity. Reconcile post-backup access revocations before reopening service.
5. Exercise accidental deletion, database loss, missing assets, and failed-release recovery; measure the accepted in-region RPO/RTO. Record regional-outage scope separately.
6. Integrate backup-age/failure alerts with DG-81 and establish sample/full restore cadence, operators, and retained evidence.

## Acceptance

- A timed restoration proves <=1 hour of lost saved work and <=4 hours to usable service, including access verification and required assets.
- Application credentials cannot delete protected recovery copies.
- Restored historical permissions do not blindly reinstate revoked employees or source access.
- The runbook succeeds for an operator other than its author; incompatible release/schema recovery is explicit.

## Validation and evidence

Real isolated restore drills with timestamped seed writes, attachment checksums, private/restricted documents, pending/approved proposals, revoked users, and end-to-end sign-in/read/save evidence. Platform settings alone do not prove recoverability.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Prerequisites and stop conditions

Approved retention/backup region, protected storage/identity capability, named recovery operator, and in-region versus regional-disaster requirements.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-80-backup-restore.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-80
title: "Protected backups and verified one-hour/four-hour recovery"
status: planned
priority: P0
track: azure-internal
milestone: M4
effort: L (estimate; revalidate before implementation)
depends_on: [DG-78, DG-74, DG-65]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- There is no restore runbook or restore inventory (schema versions, pictures, keys, grants, sessions). Since 2026-11-24: runbook 8 in `docs/managed-runbooks.md`, not yet followed live (DG-456).
- There is no tool to bring many documents back from the git backup on Azure. Since 2026-11-24 the restore tool exists (`scripts/restore-managed.mjs`); since 2026-12-01 it runs as the manual Azure job `atlas-restore` (`scripts/restore-job.mjs`, started by `scripts/deploy/start-restore.sh`, deployed only with `restoreJob=true` once the owner has added the read-only deploy key: DG-456). Not yet deployed or run live.
- Nobody has restored the database to a test copy and timed it, and no live Azure backup run is evidenced.
- No alert fires when a backup fails or gets old (with DG-81), and the backup leaves out permissions, proposals and publications. Closed in code: DG-81's alerts fire on a failed backup (`infra/azure/modules/monitoring.bicep:59`, the `job-failed` alert at line 90) and on a backup older than 26 hours (`backup-stale`, line 100); proposals and publications are in the backup since 2026-11-24; permissions stay out by owner decision (1) of 2026-11-24. Not seen firing live.

## Release scope (2026-10-26)

This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). Its live and owner-only steps moved to DG-456: a timed restore of the live database into a test copy against the one-hour and four-hour targets, an observed live backup run, and an operator other than the author following the restore runbook. The runbook and restore inventory, the restore tool for the git backup, the backup alerts and the missing permissions, proposals and publications in the backup stay open as later work.
