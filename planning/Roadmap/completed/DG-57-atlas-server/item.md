---
type: "Roadmap Item"
title: "Production server and shared service boundaries"
description: "Production server and shared service boundaries"
tags: ["roadmap", "DG-57", "internal-v1", "azure-internal", "M1", "P0"]
timestamp: "2026-10-10T15:35:05Z"
status: "done"
depends_on: ["DG-71"]
effort: "L (estimate; revalidate before implementation)"
milestone: "M1"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-57 — Production server and shared service boundaries

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized by the owner on 2026-10-02. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Production deployment and unresolved corporate/policy decisions remain separately gated.

## Implementation progress

Implemented first slice: separate Node HTTP runtime, guarded managed frontend build and nonroot container. Protected APIs and hosted MCP are refused; readiness stays unavailable without real dependencies. Identity, policy, durable store integration, managed frontend adaptation and shared domain operations remain open. See [foundation delivery record](../../../Docu/DC-08-managed-platform/doc.md).

## Finding and scope

The existing Vite middleware is local-only. The local session capability seam is delivered; it does not provide production identity or resource authorization. This replaces the former all-in-one Git-backed server item.

## Steps and checks

1. Extract transport-independent workspace/catalog/spec operations behind explicit identity, policy, storage, and audit interfaces. Reuse the current React-free spec compiler and validators.
2. Add a production Node server serving the built frontend and managed API on one origin. Keep production modules under server/managed/ unless the contract item records a different standalone layout.
3. Keep local Vite middleware as a filesystem adapter; managed mode fails closed and never falls back to local access.
4. Add versioned session/capability responses, consistent errors, request IDs, liveness/readiness, graceful shutdown, and a release-information endpoint. Hosted MCP is disabled until DG-82.
5. Produce a reproducible container build with an explicit allowlist: no credentials, real workspace/customer files, repository internals, or unnecessary authoring artifacts in its served assets.

## Acceptance

- A built container serves the frontend/API without Vite and refuses protected operations before authentication is configured.
- Both storage adapters conform to the shared contract where their modes intentionally overlap.
- Local mode opens, edits, presents, and exports without an Azure account or managed server.
- Container restart/shutdown cannot report an uncommitted write as saved.

## Validation and evidence

Run pnpm check, adapter/route contract tests, clean-container startup/readiness checks, build-context inspection, and the local-mode browser smoke. Add runtime health evidence, not just a successful image build.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-57-atlas-server.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-57
title: "Production server and shared service boundaries"
status: in-progress
priority: P0
track: azure-internal
milestone: M1
effort: L (estimate; revalidate before implementation)
depends_on: [DG-71]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```
