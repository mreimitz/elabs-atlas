---
type: "Roadmap Item"
title: "Managed threat model and cross-surface security hardening"
description: "Managed threat model and cross-surface security hardening"
tags: ["roadmap","DG-64","internal-v1","azure-internal","M4","P0"]
timestamp: "2026-11-11T08:56:59Z"
status: "planned"
priority: "P0"
release: "internal-v1"
milestone: "M4"
track: "azure-internal"
effort: "L (estimate; revalidate before implementation)"
depends_on: ["DG-72","DG-73","DG-75","DG-76","DG-58"]
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
mcp: "n/a: security hardening, no new capability"
---


# DG-64 — Managed threat model and cross-surface security hardening

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Planning only. Read [CURRENT.md](../plans/current.md), the [deployment concept](../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. This item is not implementation or deployment authorization.

## Finding and scope

The localhost guard and existing export defenses are useful delivered behavior, not production authorization. Hosted access creates new identity, reference, publication, and data-exposure threats.

## Steps and checks

1. Threat-model tenant/employee eligibility, private copies, restricted descendants, history, moves, references, proposals, export jobs, and administrative recovery.
2. Enforce server-side schema/size/depth limits, safe YAML handling, path/ID validation, escaped markdown/HTML, sanitized SVG uploads, and appropriate CSP.
3. Verify secure cookies/CSRF, session revocation, authenticated assets/events, private caching, and authorization on every direct resource path.
4. Keep tokens/document bodies out of logs; test failed audit persistence and transaction integrity. Treat document/LLM-facing text as data, never executable instructions.
5. Review supply-chain/image/workflow privileges and secret management; leave hosted MCP inaccessible until DG-82 passes. Security checks for enabled MCP must be repeated there.

## Acceptance

- Direct requests cannot cross user/folder/source boundaries, including historical revisions and export result URLs.
- Hostile markdown/SVG/YAML and oversized reference graphs fail safely.
- Permission changes during long-running jobs are respected at execution/delivery.
- No anonymous or unauthenticated managed MCP access exists; security findings have recorded disposition.

## Validation and evidence

Negative API/integration suite, browser CSP/XSS/CSRF cases, resource exhaustion limits, cache/event leakage probes, and reviewed threat-model evidence. Do not claim an LLM can never follow injected text based on one transcript.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Preserve the current local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-64-security-hardening.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-64
title: "Managed threat model and cross-surface security hardening"
status: planned
priority: P0
track: azure-internal
milestone: M4
effort: L (estimate; revalidate before implementation)
depends_on: [DG-72, DG-73, DG-75, DG-76, DG-58]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```
