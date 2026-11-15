---
type: "Roadmap Item"
title: "organization Entra sign-in, employee eligibility, and session lifecycle"
description: "organization Entra sign-in, employee eligibility, and session lifecycle"
tags: ["roadmap", "DG-72", "internal-v1", "azure-internal", "M1", "P0"]
timestamp: "2026-10-26T13:26:50Z"
status: "done"
depends_on: ["DG-74"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M1"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-72 — organization Entra sign-in, employee eligibility, and session lifecycle

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized and started. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. The transport-independent identity adapter is implemented; HTTP/UI integration, corporate configuration and live sign-in acceptance remain open.

## Owner decisions that change this item

- Owner decision of 2026-10-05: hosting is Azure Container Apps with revisions, not App Service slots. Read "slot" and "slot swap" in this item as "Container Apps revision" and "traffic switch between revisions".

## Finding and scope

Authentication and employee membership must come from organization Entra, not GitHub or an Atlas password directory. Session state must survive application promotion and multiple running slots.

## Steps and checks

1. Configure single-tenant authorization-code login using a maintained identity library; validate issuer, audience, tenant, state/nonce, and token lifetime.
2. Implement secure HTTP-only server sessions with CSRF defenses, logout, bounded renewal, and corporate Conditional Access compatibility. Use stable tenant/object IDs, not email keys.
3. Require assignment through approved company groups and exclude external/guest identities even when an administrator accidentally assigns a guest to an eligibility group.
4. Resolve group overage, direct/nested group policy, bounded directory caching, deactivation, and the agreed revocation window. Define fail-closed behavior on directory failures.
5. Show the actual managed user and capabilities in the existing account/Settings surfaces; preserve the honest local-mode session response.

## Acceptance

- Two eligible employee accounts can sign in from permitted external networks without GitHub accounts.
- An unassigned employee, external tenant, guest, expired token, and forged callback are refused.
- Offboarding/group removal invalidates access within the agreed and measured window.
- Logout/slot swap do not expose another user's session or depend on a single process's memory.

## Validation and evidence

Identity adapter tests plus live approved Entra test-account evidence; session fixation, CSRF, expiry, group-overage, logout, directory outage, and actual slot-session checks. No live-tenant behavior is claimed from mocks.

Scoped implementation evidence (2026-10-03): `9aea7cc` adds the actual `openid-client` adapter and shared sessions; `6d9da00` fixes timeout conversion found by independent review. The focused protocol suite passes 27 tests using actual signed tokens and the maintained library. Real PostgreSQL passes five identity tests plus the 22 storage tests, including committed one-use attempts and separate pools sharing/revoking sessions. Focused lint/format checks pass. See [identity integration and configuration](../../../../docs/managed-identity.md).

This evidence does not establish live Entra consent/property visibility, employee eligibility, Conditional Access, directory propagation, browser/HTTP cookie behavior, or Azure slot readiness. Those remain acceptance gates, and DG-72 remains in progress.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

organization tenant registration, approved eligibility groups, directory permissions, and agreed revocation/outage policies are required for live acceptance.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-72-entra-identity.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-72
title: "organization Entra sign-in, employee eligibility, and session lifecycle"
status: in-progress
priority: P0
track: azure-internal
milestone: M1
effort: M (estimate; revalidate before implementation)
depends_on: [DG-74]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-03
release: internal-v1
```
