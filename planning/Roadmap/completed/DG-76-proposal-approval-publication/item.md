---
type: "Roadmap Item"
title: "Change proposals, owner self-approval, and atomic publication"
description: "Change proposals, owner self-approval, and atomic publication"
tags: ["roadmap", "DG-76", "internal-v1", "azure-internal", "M3", "P0"]
timestamp: "2026-10-10T15:46:48Z"
status: "done"
depends_on: ["DG-75", "DG-73"]
effort: "L (estimate; revalidate before implementation)"
milestone: "M3"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-76 — Change proposals, owner self-approval, and atomic publication

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Bounded implementation slices are authorized; Azure provisioning, spending, corporate identity registration and production promotion remain owner actions. Progress and evidence are in this item's log.

## Finding and scope

Users suggest changes from private copies. Approval must publish precisely the snapshot reviewed, and self-approval is an explicit business decision.

## Steps and checks

1. Define submitted, changes-requested, approved, rejected, withdrawn, and stale proposal states with immutable submitted revision and expected published base.
2. Add submission and review UI with YAML/semantic comparison context, decision notes, and current reviewer authority. The source owner sees the submission, not the author's entire private history.
3. Allow the assigned diagram owner or folder owner to approve, including their own proposal. Capture author and approver separately even when identical.
4. Atomically validate current rights, YAML, full reference visibility, publication base, dependency pins, decision, audit, and new publication pointer. Use idempotency keys and concurrent-approval protection.
5. For a stale base, reconcile with the common ancestor and require renewed review of the resulting snapshot. Handle owner departure and ownership transfer.

## Acceptance

- Later private edits cannot alter an already submitted proposal.
- Self-approval succeeds for an authorized owner and is visible in the audit trail.
- Two approvals racing from the same base cannot both overwrite the current publication.
- Unauthorized/private-only dependencies block publication without disclosing their content.
- Rejection or withdrawal never modifies the shared diagram.

## Validation and evidence

State-machine and real transaction tests, duplicate-request retries, concurrent approvals, permission changes during review, stale three-way comparisons, and complete browser author/reviewer/self-approval journeys.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-76-proposal-approval-publication.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-76
title: "Change proposals, owner self-approval, and atomic publication"
status: planned
priority: P0
track: azure-internal
milestone: M3
effort: L (estimate; revalidate before implementation)
depends_on: [DG-75, DG-73]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-02
release: internal-v1
```
