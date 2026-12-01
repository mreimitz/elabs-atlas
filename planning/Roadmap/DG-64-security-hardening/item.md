---
type: "Roadmap Item"
title: "Managed threat model and cross-surface security hardening"
description: "Managed threat model and cross-surface security hardening"
tags: ["roadmap","DG-64","internal-v1","azure-internal","M4","P0"]
timestamp: "2026-12-01T18:00:00Z"
status: "active"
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

## Milestones

- [ ] Narrower deployer role (moved from DG-78, 2026-11-30): the release identity and the registry release task's identity hold **Contributor** on the whole resource group today (`infra/azure/main.bicep:469`, `deployerContributor`; `docs/managed-deployment.md`, "Open items"), so either can change any workload's image or identity and so reach every secret a workload can read. Replace it with a custom role limited to what a release does: read and update the `atlas` Container App and its revisions and traffic (`Microsoft.App/containerApps/read`, `write`, `revisions/*`), read, update, start and stop the jobs and read their executions (`Microsoft.App/jobs/read`, `write`, `start/action`, `stop/action`, `executions/read`), join the environment (`Microsoft.App/managedEnvironments/read`, `join/action`), assign the user-assigned identities (`Microsoft.ManagedIdentity/userAssignedIdentities/assign/action`), and read the registry, its tasks and its runs (`Microsoft.ContainerRegistry/registries/read`, `registries/runs/read`, `registries/tasks/read`); AcrPush on the registry stays as it is for the release workflow, and the registry release task's identity gets AcrPull on the registry (2026-12-01, supervisor decision: a role that fails the next release does not ship). The list is the intended one, not yet checked against Azure: a static test of the template's action list proves it here, and its live proof (a full `/release` under the narrower role) is in pilot acceptance (DG-456).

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
