---
type: "Roadmap Item"
title: "Optional authenticated hosted MCP using shared policy"
description: "Optional authenticated hosted MCP using shared policy"
tags: ["roadmap", "DG-82", "optional", "optional-platform", "Optional", "P1"]
timestamp: "2026-10-10T15:35:25Z"
status: "done"
depends_on: ["DG-73", "DG-74", "DG-76", "DG-64"]
effort: "M (estimate; revalidate before implementation)"
milestone: "Optional"
priority: "P1"
release: "optional"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "optional-platform"
---

# DG-82 — Optional authenticated hosted MCP using shared policy

Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Bounded implementation slices are authorized; Azure provisioning, spending, corporate identity registration and production promotion remain owner actions. Progress and evidence are in this item's log.

## Owner decisions that change this item

- Owner decision of 2026-10-04: clients authenticate with personal API keys acting as the person, not with Entra user tokens. Read "tokens" in steps 1 and 2 and in the acceptance as "personal API keys".
- Owner decision of 2026-10-05: Azure deployments serve hosted MCP by default. Step 4's "keep it disabled until security sign-off" is superseded for deployments; the G-HOSTED-MCP security and Technical Owner sign-off remains unrecorded and still blocks completion.

## Finding and scope

Local MCP can write files without a user identity. If hosted MCP is enabled, it must act as an authenticated protected resource and enforce the same rules as the browser. Web launch does not require enabling it.

## Steps and checks

1. Validate the current MCP authorization requirements against approved Entra token audiences/client registration and protected-resource discovery; document supported clients.
2. Validate user tokens and map every tool/resource/prompt to the shared policy/actions. Route write tools through revision/copy/proposal services rather than bypassing publication.
3. Enforce user-scoped search/resources/events, reference closure, rate limits, audit, and source revocation; do not expose workspace paths or private catalogs through read-only tools.
4. Keep endpoint/tools disabled until client interoperability, security, and multi-user tests pass. Preserve localhost MCP behavior only in local mode.

## Acceptance

- An approved client acts as its authenticated employee with no additional folder rights.
- A token for the wrong audience/tenant, an expired token, or another user's private revision is refused.
- A tool cannot change a published diagram without the same authorized approval transaction.
- When the optional capability is off, hosted MCP cannot be used anonymously or with a local configuration.

## Validation and evidence

Real client initialize/tools and write/read flows, token negative cases, two-user isolation, rate-limit/audit tests, and local MCP regression checks. Revalidate the live protocol before implementation.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

Explicit decision to enable hosted MCP, approved clients/identity integration, and current protocol verification. It is not a default web-launch blocker while disabled.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-82-hosted-mcp-authorization.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-82
title: "Optional authenticated hosted MCP using shared policy"
status: planned
priority: P1
track: optional-platform
milestone: Optional
effort: M (estimate; revalidate before implementation)
depends_on: [DG-73, DG-74, DG-76, DG-64]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: optional
```
