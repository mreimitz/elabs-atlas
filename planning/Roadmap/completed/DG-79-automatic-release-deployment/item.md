---
type: "Roadmap Item"
title: "Stable-release automatic deployment and application rollback"
description: "Stable-release automatic deployment and application rollback"
tags: ["roadmap", "DG-79", "internal-v1", "azure-internal", "M4", "P0"]
timestamp: "2026-12-07T09:37:09Z"
status: "done"
depends_on: ["DG-78", "DG-61", "DG-74", "DG-72"]
effort: "L (estimate; revalidate before implementation)"
mcp: "n/a: deployment automation, no hosted capability"
milestone: "M4"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-79 — Stable-release automatic deployment and application rollback

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Bounded implementation slices are authorized; Azure provisioning, spending, corporate identity registration and production promotion remain owner actions. Progress and evidence are in this item's log.

## Owner decisions that change this item

- Owner decision of 2026-12-05 (DG-553): a release of this repository publishes images only and never deploys; the deploying GitHub release workflow and the build-and-deploy registry task are deleted. This item is archived: automatic deployment on a release is no longer wanted. Deploying a published release is the operator's act (the reference deploy kit); its live checks stay in DG-456, reworded.

- Owner decisions of 2026-10-05: an update deploys when a stable GitHub release is published (the `released` event), to production only. Read "the test deployment and then production" as "production", and "candidate slot swap" as "zero-traffic revision, readiness check, traffic switch".
- The "Initial launch boundary" below (prove the automation against test or preproduction targets first; enable production automation only at DG-83) is superseded by the production-only decision. The item still needs observed runs on GitHub and Azure to close.

- Owner decisions of 2026-10-26: a release that changes the database is fixed forward only. It is not undone by switching traffic back; a fault is fixed by a newer release. The browser's "a new version is live" notice is later work and does not hold the release.

## Finding and scope

The private repository must update the deployed application on every eligible stable release without employee GitHub accounts or a manual production deployment step.

## Steps and checks

1. Trigger on stable release publication, excluding drafts/prereleases; resolve and verify the exact commit/version. Protect release/tag/workflow changes and federate short-lived Azure credentials to the approved deployment environment.
2. Build once after checks, retain immutable image digest/provenance, and promote the identical image through isolated test and production candidate environments.
3. Serialize migrations/deployments. Use additive schema changes compatible with current/previous images; run migrations once under a lock. Do not run destructive schema removal as a normal automatic update.
4. Perform candidate readiness, auth/session, and bounded synthetic checks, then explicitly swap Linux/container slots through the workflow. Test slot settings/identities and job leases.
5. Monitor critical flows/error rates and swap back to the retained image on a bad release when schema compatibility permits. Never restore an old database over new user work as routine application rollback.
6. Add idempotent retry and scheduled reconciliation for missed release events, with quarantined versions/rollback holds and a desired-version check to stop slow old jobs overwriting newer releases.
7. Handle releases created by another workflow explicitly rather than assuming default-token events trigger another workflow. Expose release/version status and client update notifications after pending saves settle.

## Acceptance

- Publishing a stable release in the private repo automatically updates the test deployment and then production after checks.
- Draft/prerelease, failed tests, failed migration, unhealthy candidate, duplicate event, and older delayed job cannot replace a healthy production release.
- A deliberately broken release rolls back without losing saved user changes; a quarantined release is not reinstalled by reconciliation.
- The entire flow uses service identities; employees never need GitHub access.

## Validation and evidence

Live disposable Azure release drills covering promotion, failure-before-swap, post-swap rollback, missed event, duplicate/out-of-order events, shared sessions, background jobs, and current/previous schema compatibility.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Initial launch boundary

Build and prove this automation against isolated test/preproduction slot targets first. Production automation is enabled at DG-83 after security, recovery, and operational acceptance. This item supplies the release mechanism; its earlier completion is not permission to expose an incomplete platform or bypass the initial readiness gate. Once activated, every eligible stable release follows the automated path.

## Prerequisites and stop conditions

Corporate authorization for GitHub-to-Azure federation, runner networking, protected release permissions, and eligible deployment slots. Do not claim Linux built-in auto-swap support.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-79-automatic-release-deployment.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-79
title: "Stable-release automatic deployment and application rollback"
status: planned
priority: P0
track: azure-internal
milestone: M4
effort: L (estimate; revalidate before implementation)
depends_on: [DG-78, DG-61, DG-74, DG-72]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- The browser shows no "a new version is live" notice that waits for open saves (later work, owner decision 2026-10-26).
- ~~The newer-than-production guard and the one-release-at-a-time queue in `scripts/deploy/azure-release.sh` have no test.~~ Closed 2026-11-24: `scripts/tests/deploy-scripts.test.mjs` runs the script against the Azure CLI stand-in (see log).
- The registry release task does not record the real commit: every `/release` run is started by hand, so `{{.Run.Commit}}` is empty and the revision records `ATLAS_RELEASE_COMMIT=acr-run-<id>` (`scripts/deploy/azure-release.sh`). `/release` step 3 then has no ref for its migration diff and its previous-version check (`pnpm compat:corpus --previous`). Wanted: `/release` passes `origin/main`'s full SHA as a run value, and the task checks that its clone's commit matches before building (found 2026-11-24 in DG-61; proving it needs a live registry run). Closed in code 2026-12-01 (DG-61): the task's first step refuses any other commit and the release records the tested SHA; the live run is in DG-456.

## Release scope (2026-10-26)

This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). Forward fix only is accepted for releases that change the database, which closes that gap. Its live step moved to DG-456: a deliberately broken release without a database change returns traffic to the previous version with no saved work lost. The version notice stays open as later work; the release guard and queue have had tests since 2026-11-24.
