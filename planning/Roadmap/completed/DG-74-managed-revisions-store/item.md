---
type: "Roadmap Item"
title: "PostgreSQL document revisions, assets, and migration tooling"
description: "PostgreSQL document revisions, assets, and migration tooling"
tags: ["roadmap", "DG-74", "internal-v1", "azure-internal", "M1", "P0"]
timestamp: "2026-10-27T12:46:55Z"
status: "done"
depends_on: ["DG-57", "DG-60"]
effort: "L (estimate; revalidate before implementation)"
milestone: "M1"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-74 — PostgreSQL document revisions, assets, and migration tooling

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized and started. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. The storage layer is under implementation; cloud provisioning remains a separate prerequisite.

## Finding and scope

Git remains the application release system. Managed documents require atomic version, ownership, proposal, and audit state; local Git history is not sufficient for the new collaboration model.

## Remaining work (2026-10-10)

Steps 1-3, 5 and 6 are delivered (see the log). What is still open:

- **Attachments (step 4, code).** Nothing writes `asset_objects` yet: uploads with immutable keys, transactional references, protection across history and backup recovery windows, asset manifests in backups, and upload-failure tests. Asset size limits need the asset part of the G-CAPACITY owner decision.
- **Unbuilt contract operations (code).** Still `target-only` and tagged DG-74: `listAssets`, `uploadAsset`, `getAssetBytes`, `getPublicationsAssetBytes`, `getProposalsAssetBytes`, `readReference`, `getDocumentAccess`, `getFolderAccess`, `listCatalog`, `resolveCatalog`, `getExportMaterialization`, `authorizeExportDownload`.
- **History export robustness (code).** An export with history fails as a whole when one document has more than 1,000 revisions, has no overall time limit, and reads a whole candidate page of histories in one read transaction that holds the shared policy lock, so policy changes can time out while it plans (security review, low).
- **Live object storage (owner gate).** Assets on real Azure storage with restore evidence are DG-123 milestone 4.

## Steps and checks

1. Implement PostgreSQL schema/repositories for stable document/folder IDs, exact YAML revisions, source lineage, publication pointers, ownership, grants, audit, and shared sessions. Define immutable revision parent/base relationships and content hashes.
2. Every accepted content-changing save appends a revision. Preserve every saved revision while its document exists; visually grouping autosaves must not delete them. Retain malformed private drafts with diagnostics; publication validation is separate.
3. Use optimistic revision preconditions and transactional state/audit writes. Model infrastructure metadata changes separately from document content and avoid destructive history edits on rename/move.
4. Store attachments with immutable object keys; finish uploads before referencing them transactionally. Protect referenced objects throughout document-history and backup recovery windows.
5. Add repeatable schema migrations, backup/restore-compatible asset manifests, and a dry-run import/export tool. Import current YAML and selected Git history with provenance, collision handling, and an explicit report of history that cannot be imported.
6. Import permissions/ownership only through approved mappings; do not publish existing repository files or seed private content automatically.

## Acceptance

- Two simultaneous saves cannot silently overwrite; a stale save returns a recoverable conflict.
- Raw YAML including comments and formatting round-trips byte-for-byte; rename preserves identity/history.
- Approval/content/audit transactions roll back together when any required write fails.
- An import preview changes nothing; a failed import can be retried without duplication or losing local files.
- Every revision and referenced asset is included in the recoverability model.

## Validation and evidence

Real PostgreSQL transaction/concurrency tests, object-upload failure injection, migration current/previous-version checks, Unicode/large/invalid draft fixtures, and import/export round trips. Local Git/filesystem adapter tests remain separate.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Implementation evidence — 2026-10-03

The internal PostgreSQL repositories and migrations 001–002 now preserve exact revision bytes, immutable lineage/manifests, atomic audit, and commit-ordered outbox records. Permanent manifest seals prevent a full logical restore from reopening committed children when transaction IDs are reused. The independently reviewed change is `65218e9`; migration 001 remains unchanged.

The disposable PostgreSQL harness passed 35 checks, including actual database restart and full dump/restore into a fresh cluster. At the restored historical transaction ID, all four tested late-insertion paths were rejected and source bytes/hashes remained unchanged. All owned test containers were removed. The complete repository gate at `65218e9` passed typechecking, lint, 753 tests, production builds and the strict static UI audit.

This is persistence integrity evidence. Catalog persistence and publication-scoped sources are in progress; business services, assets/import, previous-image compatibility, Azure recovery and measured RPO/RTO remain open. See [storage](../../../../docs/managed-storage.md) and [restore requirements](../../../../docs/managed-recovery-seals.md).

Catalog persistence and exact publication-scoped dependency authority are implemented through additive migration 003 (`5308550`, reviewed fix `77dcea4`). Saved snapshots retain every contributing source and its actual revision owner; publications reuse the complete immutable manifest. Legacy catalog authority without provable provenance fails closed. Independent review approved the fixes for commit contention, cumulative metadata bounds, event identity and test cleanup.

Verification includes 117 original focused checks; the final fix passed 14 PostgreSQL and 82 policy checks plus typecheck/lint/format. The combined pre-fix database harness passed 46 checks across storage, identity, seals and catalog. Final focused concurrency evidence at 512/1,024 catalog entries showed 17/34 ms commits and successful unrelated writes with normal timeouts. Those are local measurements, not production latency guarantees. Business services and managed HTTP/UI remain the next integration steps.

Workflow metadata and bounded internal reads are implemented and independently reviewed in `f9f813a` (additive migration 004; prior checksums unchanged). Proposals freeze the submitted title/kind/summary; publications derive those values from the exact reviewed proposal. Legacy metadata is explicitly unavailable. Permanent proposal seals survive logical restore, and exact revision reads check cumulative byte/count limits before materialization. These repositories supply internal facts; they do not authorize public responses.

Final verification passed 22 focused and 71 combined real PostgreSQL tests, including upgrade, immutable metadata, concurrent rename, inclusive JSON bounds, rollback, least privilege and restored transaction-ID collision. The full project gate at `f9f813a` passed typechecking, lint, 787 tests, production builds and the strict static UI audit. Independent specification and quality review passed with no blocking findings. Authorized facts/read services, domain commands, assets/import, HTTP/UI and Azure recovery acceptance remain open.

Transaction-bound facts and authorized internal reads are implemented in `0d705dc`, with independently reviewed corrections in `5c0bb47`. Persisted session checks, complete bounded source facts, existing policy and safe projections execute in the same transaction. Publication/review responses preserve frozen metadata and exact selected revisions without exposing private authoring aggregates or unreadable ancestor IDs. Comparison preserves exact YAML differences and explicitly reports unavailable structural interpretation.

The initial combined PostgreSQL run passed 88 tests; the final correction passed 20 focused PostgreSQL and 40 unit/contract/projection tests. The full project gate at `5c0bb47` passed typechecking, lint, 797 tests, production builds and the strict static UI audit. Independent re-review resolved all four findings with no new findings. These are internal read-service results; folder/content commands, assets/import, HTTP/UI, Azure deployment and measured recovery remain open.

Content creation/save/copy, source preparation, authoring history/compare/restore and bounded pure catalog enumeration are implemented through independently reviewed `67c2108` after `3b85572`. Exact source bytes and complete manifests survive invalid private drafts, source access is rechecked after locks, and actual inserted revision facts are authorized before commit. Scoped catalog allocation retains full artifact identity and independently authorized context without inventing permanent pins. No migration changed; schema5 remains current.

Final content verification passed 27 real PostgreSQL cases and 171 focused tests, including exact 1,002-revision paging, microsecond ties, concurrent saves, source revocation, immutable request capture and rollback. The full Node22.23.3 project gate passed 835 tests plus typechecking, lint, builds and static UI audit; PostgreSQL evidence used local Node22.22.0. Earlier B3 folder compatibility passed 23 PostgreSQL cases. Approval/publication commands, staged assets, imports, HTTP/UI and Azure recovery remain open.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-74-managed-revisions-store.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-74
title: "PostgreSQL document revisions, assets, and migration tooling"
status: in-progress
priority: P0
track: azure-internal
milestone: M1
effort: L (estimate; revalidate before implementation)
depends_on: [DG-57, DG-60]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-03
release: internal-v1
```

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- An operator export with history fails as a whole when one document has more than 1,000 revisions, has no overall time limit, and holds the shared policy lock in one read transaction (`operator-export-services.mjs`). Unfinished work for it sits uncommitted in the worktree `wp/DG-74-export`.
- Bookkeeping: contract operations still tagged DG-74 are superseded (`listCatalog`, `resolveCatalog` by DG-108; `readReference` by DG-137; `listAssets` by DG-157) or belong elsewhere (`getDocumentAccess`, `getFolderAccess` with DG-56; export materialization and download with DG-58).
- Object storage was dropped (owner decision 2026-10-15): pictures live in PostgreSQL, so DG-123's object-storage milestone now reads as a database restore.
