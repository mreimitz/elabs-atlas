---
type: "Roadmap Item"
title: "Operational telemetry, audit, alerting, and service ownership"
description: "Operational telemetry, audit, alerting, and service ownership"
tags: ["roadmap", "DG-81", "internal-v1", "azure-internal", "M4", "P0"]
timestamp: "2026-12-06T19:28:40Z"
status: "done"
depends_on: ["DG-57", "DG-78", "DG-73"]
effort: "M (estimate; revalidate before implementation)"
mcp: "n/a: operational telemetry, no new capability"
milestone: "M4"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-81 — Operational telemetry, audit, alerting, and service ownership

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Planning only. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. This item is not implementation or deployment authorization.

## Finding and scope

Low traffic does not remove the need to detect broken saves, failed deployments, stale backups, or unresolved authorization. Operations must remain proportionate to a noncritical internal service.

## Steps and checks

1. Add structured request logs, trace/correlation IDs, dependency health/readiness, save/conflict/error rates, latency, database capacity, revision/asset growth, and deployment version labels.
2. Persist privileged audit events transactionally; protect exports and alert on audit backlog without writing document bodies, tokens, or unnecessary personal data into telemetry.
3. Add dashboards/alerts for failed login/directory resolution, unhealthy production, migration/deployment failures, backup freshness/recovery tests, and budget/storage growth.
4. Bound retries/rate limits, protect idempotent mutations, prevent duplicate scheduled jobs across slots, and document fail-closed behavior for unavailable policy state.
5. Name service/incident/backup owners, escalation destinations, maintenance responsibility, secret rotation, and patch cadence. Integrate DG-79/DG-80 outcomes as they land.

## Progress

Slices 1 and 2 (2026-11-30) and slices 3 and 4 (2026-12-01) are built; the item stays active. Slice 2 follows the supervisor's decisions of 2026-11-30 (Q1 to Q5). Contract and runbooks: `docs/managed-deployment.md` ("Monitoring and alerts") and `docs/managed-runbooks.md` (sections 9 and 10), `docs/managed-repeated-requests.md`.

- Step 1, in part: the app forwards the request's validated or generated ID as `X-Request-Id` to the render and convert services; the `server-started` line carries the release version and commit; workspace queries for request, write, conflict and error rates, latency, the last backup and the running version. Slice 2: the daily `db-telemetry` line (database size; size and estimated rows of revisions, uploads, audit and outbox; numbers only, its keys pinned by a test) with its workspace query, and `scripts/deploy/current-release.sh` naming the serving and the last good release with versions and commits (`commit not recorded` for a registry run's `acr-run-<id>`). Slice 3: the render and convert services log a forwarded ID that matches the app's pattern as `requestId` on their job lines and drop any other; each keeps a copy of the pattern that a test pins to the app's.
- Step 2, in part (slice 2): the audit row is written in the change's own transaction, so there is no audit backlog to alert on (documented with citations); the NOLOGIN `atlas_audit_reader` role reads `audit` and nothing else, with a documented `\copy` export recipe; the export route is DG-499 (mcp in-item). Outbox lag is not applicable (no relay); a stream-delay metric belongs to DG-339 after its owner gate.
- Step 3, in part: `infra/azure/modules/monitoring.bicep` with an email-only action group, log alerts for failed jobs, a stale backup, 5xx bursts, refused sign-ins and failed probes, PostgreSQL diagnostics, a storage alert and an optional budget. Off until recipients are set; not deployed. Slice 3: a `directory-unavailable` log alert on session directory checks without a usable answer (threshold `alertDirectoryUnavailableThreshold`, default 5; runbook 9g), off with the rest. Slice 4: an operations workbook in the same module holds the five documented workspace queries verbatim (a test compares them with the contract); every alert description names its runbook section; `scripts/tests/monitoring-alerts.test.mjs` injects each failure into synthetic workspace rows and evaluates every alert's own query and threshold, so each injected failure fires its own alert and a healthy day fires none. Not yet: a recovery-test alert, which waits for a scheduled restore drill that writes a line to the workspace (the drills are DG-80's; today the restore CLI runs on an operator's machine and nothing in production logs a restore).
- Step 4, in part: duplicate daily jobs across replicas are a lead decision (2026-11-30: per-day ledger plus the rollup's advisory lock, no lease), for the owner to confirm in DG-456; the fail-closed behaviour of unavailable policy state is documented with code and test citations. Slice 3: every automatic retry and every rate limit is a named constant, listed in `docs/managed-deployment.md` ("Retry and rate-limit bounds") and pinned value by value to that table by `scripts/tests/managed-retry-bounds.test.mjs`; the app never retries a render or convert call itself. Slice 4: the review of repeated writes, `docs/managed-repeated-requests.md`: every write of the contract is keyed, guarded by `If-Match`, or listed as safe, refused or repeated when sent twice, and `scripts/tests/managed-repeated-requests.test.mjs` fails when a write is missing from it. Not yet: keys for the writes that repeat (emails and new records); that is a contract change for a follow-up item the lead allocates.
- Step 5, in part (slice 4): section 10 of the runbooks is the skeleton for owners, escalation, maintenance, secret rotation and patch cadence, every value a placeholder the owner fills (DG-456 G-OPS). DG-456 G-OPS also holds the recipients, the alert delivery exercise and the deployed monitoring run with its workbook. The recovery-test alert stays with DG-80.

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
