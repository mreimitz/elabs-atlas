---
type: "Roadmap Item"
title: "Repeatable Azure infrastructure and isolated environments"
description: "Repeatable Azure infrastructure and isolated environments"
tags: ["roadmap", "DG-78", "internal-v1", "azure-internal", "M1", "P0"]
timestamp: "2026-11-30T21:24:52Z"
status: "done"
depends_on: ["DG-71", "DG-57"]
effort: "M (estimate; revalidate before implementation)"
mcp: "n/a: infrastructure, no hosted capability"
milestone: "M1"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-78 — Repeatable Azure infrastructure and isolated environments

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Bounded implementation slices are authorized; Azure provisioning, spending, corporate identity registration and production promotion remain owner actions. Progress and evidence are in this item's log.

## Owner decisions that change this item

- Owner decisions of 2026-10-05: Azure Container Apps instead of App Service with deployment slots, and one production environment with no separate test environment. Steps 2 and 5 and the acceptance point about test resources apply only if a test environment is added later; the production candidate is a new Container Apps revision that receives no traffic until it is ready.

## Finding and scope

A corporate subscription exists, but region, permitted tiers, network rules, identities, and budget are unverified. Small concurrency supports a modest single-region deployment.

## Steps and checks

1. Define infrastructure as code in infra/azure/ (Bicep unless corporate standards require another tool): App Service/container hosting, an eligible slot tier, PostgreSQL, private Blob Storage, Container Registry, Key Vault, and telemetry.
2. Separate test data/secrets from production; treat the production candidate slot as production-sensitive. Configure networking, DNS, TLS, slot-specific settings, managed identities, and callback addresses explicitly.
3. Keep employee HTTPS ingress accessible from anywhere under Entra/corporate policies; keep database/storage private. Establish approved runner connectivity rather than opening data services for convenience.
4. Assign least-privilege runtime, migration, release, and backup identities; parameterize sizing, regions, retention, and budget alerts.
5. Deploy a disposable test environment and document repeatable recovery/provisioning without embedding production content or secrets.

## Acceptance

- A clean approved environment can be provisioned from reviewed definitions; a second run is idempotent.
- Test resources cannot access production data; runtime cannot administer deployment or delete protected backups.
- The application pulls private images through managed identity and reaches private dependencies.
- Measured baseline capacity supports 5–10 concurrent users; regional/tier cost estimate is recorded before production provisioning.

## Validation and evidence

Infrastructure validation/preview, disposable-environment deployment, network/RBAC denial tests, secret/build-context checks, and a basic real-container health probe.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Prerequisites and stop conditions

Corporate region, allowed service tiers, budget, networking, provisioning access, and named resource owner. This roadmap authorizes none of those external changes yet.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-78-azure-infrastructure.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-78
title: "Repeatable Azure infrastructure and isolated environments"
status: planned
priority: P0
track: azure-internal
milestone: M1
effort: M (estimate; revalidate before implementation)
depends_on: [DG-71, DG-57]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- ~~The release identity and the release task's identity hold Contributor on the whole resource group; the narrower role is still open (`docs/managed-deployment.md`).~~ Moved to DG-64 on 2026-11-30 (lead decision), with its live proof in DG-456.
- Not built here and left to DG-81: budget alerts.
- Live steps for DG-456 when this retires: the database and Key Vault move off public endpoints once IT allows a private network; a what-if of the template against the live resource group reports no changes; the monthly cost is recorded next to the owner's budget.
- ~~Docs say nothing has run on Azure yet (`docs/managed-deployment.md`, `docs/deploy-to-azure.md`), which is stale.~~ Closed 2026-11-30: both say a production deployment runs on Azure Container Apps, updated only by `/release`, and that the GitHub workflows have never run; the 2026-10-05 evidence list is marked as the pre-deployment record.

## Release scope (2026-10-26)

This item does not hold the next release (owner decision 2026-10-26: app gaps hold it, operations gaps do not). Its live steps moved to DG-456 now rather than at retirement: the database and Key Vault off public endpoints once IT allows a private network, a what-if of the template against the live resource group with no changes, and the monthly cost recorded next to the owner's budget. The narrower release role and the stale deployment docs stay open as later work.
