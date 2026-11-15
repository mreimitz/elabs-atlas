---
type: "Roadmap Item"
title: "Data lifecycle, deletion recovery, and approved retention"
description: "Data lifecycle, deletion recovery, and approved retention"
tags: ["roadmap", "DG-65", "internal-v1", "azure-internal", "M3", "P0"]
timestamp: "2026-10-10T15:46:16Z"
status: "done"
depends_on: ["DG-71", "DG-74", "DG-73"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M3"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-65 — Data lifecycle, deletion recovery, and approved retention

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized and started. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Retention decisions remain prerequisites for permanent deletion.

## Finding and scope

Lifetime saved-version retention and ungoverned downloads are agreed. Deleted-document retention, backup archives, classification requirements, and permanent deletion remain decisions, not permission to purge data.

## Steps and checks

1. Record stored data categories, locations, responsible operators, classification requirements, and approved document/trash/backup/audit retention in a data-handling document.
2. Add soft deletion and restore with authorization, audit, ownership/source lineage, stable identity, and conflict handling for reused paths.
3. Preserve every saved revision while its document exists. Never turn a UI autosave grouping into history expiry.
4. Implement configurable permanent purge only after retention/deletion decisions are accepted; account for derivative records, pinned assets, legal holds if required, and retained backups.
5. Describe export governance truthfully: downloads leave Atlas control. Do not add a new download ban or mandatory transformation contrary to the accepted scope without an explicit policy decision.

## Acceptance

- A soft-deleted document can be restored with its history/permissions under the approved policy.
- Unauthorized users cannot recover or discover deleted restricted content.
- No automatic permanent purge runs while retention policy is unresolved.
- Object cleanup cannot remove an asset needed by a retained document revision or recoverable backup.

## Validation and evidence

Deletion/restore and path-collision tests, retention boundary fixtures with a controlled clock, policy/audit review, and cross-check with DG-80 recovery manifests.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

Trash, archive, audit retention and classification policy need named owner/IT decisions. Proposed 90-day deletion retention is not already approved.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Implementation evidence — 2026-10-03

Internal soft-delete and undelete services through `ebe44b4` passed independent specification/quality review. Recovery rechecks current folder, author/owner and complete source access, including the resumed publication audience; it preserves the document identity, revisions, lineage, ownership and publication pointer. Retained foreign-publication containers cannot be deleted. Actual PostgreSQL tests prove denied recovery, audit/outbox rollback and publication/deletion ordering.

The final folder-workflow suite passed 23 PostgreSQL cases; the full project gate passed 810 tests plus typechecking, lint, builds and static UI audit. HTTP/UI recovery, approved retention/classification, asset cleanup and backup reconciliation remain pending. Permanent purge stays disabled.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-65-data-classification-retention.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-65
title: "Data lifecycle, deletion recovery, and approved retention"
status: in-progress
priority: P0
track: azure-internal
milestone: M3
effort: M (estimate; revalidate before implementation)
depends_on: [DG-71, DG-74, DG-73]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-03
release: internal-v1
```
