---
type: "Roadmap Item"
title: "Managed platform decisions, permission matrix, and API contracts"
description: "Managed platform decisions, permission matrix, and API contracts"
tags: ["roadmap", "DG-71", "internal-v1", "azure-internal", "M0", "P0"]
timestamp: "2026-10-10T15:35:25Z"
status: "done"
effort: "M (estimate; revalidate before implementation)"
milestone: "M0"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-71 — Managed platform decisions, permission matrix, and API contracts

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized by the owner on 2026-10-02. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Production deployment and unresolved corporate/policy decisions remain separately gated.

## Implementation progress

Delivered (2026-10-10): one versioned [OpenAPI contract](../../../../schema/managed-api.v1.json) in which every operation names its authorization action (`x-authorization-action`) and accountable work item (`x-work-item`), enforced by `scripts/tests/managed-contract.test.mjs`; the permission matrix and the error, concurrency, idempotency and pagination rules are fixed and tested; the domain services behind the contract are implemented by the downstream items. Every open corporate decision is a named gate with an accountable owner in the [decision register](../../../../docs/managed-platform-contract.md) (G-AZURE, G-IDENTITY, G-RETENTION, G-DEPLOYMENT, G-OPS, G-REGIONAL-DR, G-CAPACITY, G-HOSTED-MCP; G-REVOCATION, G-RESTRICTED-ADMIN and G-PROTECTED-DETACH are decided with co-sign-offs not recorded). Recording the owners' live decisions is milestone 1 of DG-123; the asset and latency parts of G-CAPACITY are due before DG-62. See [foundation delivery record](../../../Docu/DC-08-managed-platform/doc.md).

Reviewed contract/projection slice (`439e209`, fixes `ee2ef9e`): strict normative DTOs separate authoring, published and review content; frozen display metadata has an explicit unavailable legacy state; scoped render/export contracts retain exact source identity without exposing private containers. Pure projections reject nonstandard arrays and preserve compiler diagnostic offsets. Built-in catalog selections require no fabricated source IDs. Independent specification and quality review passed after three fixes; 109 focused tests passed. The integrated gate passed 784 tests, type checking, lint, production builds and the strict static UI audit before those focused fixes. Real PostgreSQL projection, domain transport and browser export acceptance remain downstream work; these results do not establish production readiness.

## Finding and scope

The owner has settled the business model, but corporate provisioning and several policy details are still prerequisites. Freeze one contract before identity, storage, and UI implementations diverge.

## Steps and checks

1. Record the accepted requirements from the deployment concept verbatim: 400 eligible users, 5–10 concurrent, employee group eligibility, access from anywhere, ungoverned downloads, self-approval, source-linked revocation, lifetime saved history, one-hour RPO and four-hour RTO.
2. Record decision owners for Azure region/tier/budget/network, Entra groups/directory permissions, deployment federation, operators, revocation window, deleted-document/archive retention, and regional disaster recovery. Resolve protected-component detachment rules without undoing current component protections.
3. Define stable IDs and a permission matrix for folder, document, revision, private copy, proposal, publication, asset, and audit resources. Distinguish platform administrator recovery from normal private-draft visibility; specify restricted-child administration and orphan-owner recovery.
4. Publish versioned OpenAPI/JSON Schema contracts for sessions, folders, grants, documents, revisions, copies, proposals, publication, downloads, events, and audit. Define concurrency preconditions, idempotency, pagination, and non-leaking error responses.
5. Freeze Internal V1 as the professional organization platform and put DG-29/32/33/39/40/63/66 in V2. No formal adoption gate belongs to initial launch. Define first-release scope, local/managed adapter contracts, app/document/publication/schema version identities, and an authorization action for every current REST/MCP operation. Record data ownership and classification boundaries.

## Acceptance

- Every accepted owner decision maps to a contract or policy acceptance case.
- Remaining owner/IT decisions are individually resolved or explicitly deferred to a named gate; no default is presented as approved.
- A reviewer can trace every managed route and event to an authorization action and an accountable work item.
- No dependency on an employee GitHub account, anonymous link, or production Vite server is introduced.

## Validation and evidence

Schema/OpenAPI validation and review against existing session/workspace contracts; fixtures for allowed/denied actions, restricted descendants, conflicts, and errors. No deployment or application implementation is part of this item.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

Ask unresolved business decisions one at a time, with a concise question. Corporate access is not assumed merely because the subscription exists.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-71-platform-decisions-contracts.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-71
title: "Managed platform decisions, permission matrix, and API contracts"
status: in-progress
priority: P0
track: azure-internal
milestone: M0
effort: M (estimate; revalidate before implementation)
depends_on: []
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```
