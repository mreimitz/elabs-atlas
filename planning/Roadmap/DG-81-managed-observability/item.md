---
type: "Roadmap Item"
title: "Operational telemetry, audit, alerting, and service ownership"
description: "Operational telemetry, audit, alerting, and service ownership"
tags: ["roadmap","DG-81","internal-v1","azure-internal","M4","P0"]
timestamp: "2026-11-11T08:56:59Z"
status: "planned"
priority: "P0"
release: "internal-v1"
milestone: "M4"
track: "azure-internal"
effort: "M (estimate; revalidate before implementation)"
depends_on: ["DG-57","DG-78","DG-73"]
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
mcp: "n/a: operational telemetry, no new capability"
---


# DG-81 — Operational telemetry, audit, alerting, and service ownership

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Planning only. Read [CURRENT.md](../plans/current.md), the [deployment concept](../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. This item is not implementation or deployment authorization.

## Finding and scope

Low traffic does not remove the need to detect broken saves, failed deployments, stale backups, or unresolved authorization. Operations must remain proportionate to a noncritical internal service.

## Steps and checks

1. Add structured request logs, trace/correlation IDs, dependency health/readiness, save/conflict/error rates, latency, database capacity, revision/asset growth, and deployment version labels.
2. Persist privileged audit events transactionally; protect exports and alert on audit backlog without writing document bodies, tokens, or unnecessary personal data into telemetry.
3. Add dashboards/alerts for failed login/directory resolution, unhealthy production, migration/deployment failures, backup freshness/recovery tests, and budget/storage growth.
4. Bound retries/rate limits, protect idempotent mutations, prevent duplicate scheduled jobs across slots, and document fail-closed behavior for unavailable policy state.
5. Name service/incident/backup owners, escalation destinations, maintenance responsibility, secret rotation, and patch cadence. Integrate DG-79/DG-80 outcomes as they land.

## Acceptance

- Injected dependency/save/backup/deployment failures generate actionable alerts to approved recipients.
- Logs correlate a failed operation without exposing document text or credentials.
- An operator can identify the running version, last good release, last successful backup, and recovery instructions.
- No required audit append failure can silently commit a privileged mutation.

## Validation and evidence

Failure injection in test, log redaction inspection, alert delivery exercise with approved destinations, lease/retry tests, and operator runbook walk-through.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Prerequisites and stop conditions

Named operational ownership and authorized alert destinations; do not send messages or configure external notifications without the relevant authorization.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-81-managed-observability.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-81
title: "Operational telemetry, audit, alerting, and service ownership"
status: planned
priority: P0
track: azure-internal
milestone: M4
effort: M (estimate; revalidate before implementation)
depends_on: [DG-57, DG-78, DG-73]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```
