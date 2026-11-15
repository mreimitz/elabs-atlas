---
type: "Roadmap Item"
title: "Folder authorization, restricted subfolders, and revocation"
description: "Folder authorization, restricted subfolders, and revocation"
tags: ["roadmap", "DG-73", "internal-v1", "azure-internal", "M2", "P0"]
timestamp: "2026-10-10T15:46:20Z"
status: "done"
depends_on: ["DG-72", "DG-74"]
effort: "L (estimate; revalidate before implementation)"
milestone: "M2"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-73 — Folder authorization, restricted subfolders, and revocation

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized and started. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. The authorization evaluator is under implementation; live identity and revocation acceptance remain separate prerequisites.

## Finding and scope

Folder rights are the authority boundary. Diagram ownership permits approval within that boundary and must not bypass it. Private copy access also depends on its sources.

## Steps and checks

1. Implement one deny-by-default authorize(actor, action, resource) policy across REST, search/tree, references, history/diff, assets, exports, filtered events, and background jobs.
2. Add group-to-folder Reader/Contributor/Owner grants. Inherit by default; an explicitly restricted subfolder starts a new access boundary. Implement the DG-71 restricted-child administrator rule and ownerless-folder protection.
3. Add diagram ownership and folder-owner approval rights, including self-approval. Owners cannot use ownership to read a folder they no longer access.
4. Recheck policy for moves, copies, restores, approval, and download; preview exposure changes and prevent broader destinations from leaking restricted prior history.
5. Bound and invalidate permission/group caches, enforce transitive managed-source revocation, revoke events/sessions as appropriate, and define audited administrator recovery/offboarding.

## Acceptance

- A parent-folder reader cannot discover or access a restricted child through direct IDs, search, history, thumbnails, counts, or events.
- Revocation blocks a private copy and managed duplicates through all read/write paths within the agreed window.
- Ownership alone cannot override source-folder denial; folder grant changes are authorized and audited.
- Move/restore cannot silently expose restricted history or create an ownerless access boundary.

## Validation and evidence

Table-driven policy tests plus direct HTTP/database integration tests with two teams and multiple roles; revoked-session/event tests, descendant-policy changes, concurrent move/approval, and directory-outage cases.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Implementation evidence — 2026-10-03

The protected internal read boundary is implemented through `5c0bb47` and passed independent specification/quality review. Actual PostgreSQL cases cover current source/session revocation, policy-lock ordering, private publication scope, inherited/restricted folders and hidden ancestor projection. Fresh directory assignment evidence remains separate from actor authentication, including an eligible subject with no Atlas session.

The read-service scoped database suite passed 20 tests; its full project gate passed 797 tests plus typechecking, lint, builds and static UI audit.

Folder administration, shared ownership changes, directory search, persistent move previews and document deletion/recovery are implemented through `ebe44b4` and passed independent specification/quality review. Move proofs include every retained publication, including revisions stored in private submission containers. Search continuation preserves its original expiry across refreshed authentication. Final focused checks passed 23 PostgreSQL cases and 126 unit tests; the full project gate passed 810 tests plus typechecking, lint, builds and static UI audit. The earlier combined database run passed 108 cases before these final corrections.

Managed HTTP/UI, encrypted public cursors, corporate directory consent, the agreed revocation window and live employee acceptance remain unverified. These internal services do not close the full work package.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-73-folder-policy-revocation.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-73
title: "Folder authorization, restricted subfolders, and revocation"
status: in-progress
priority: P0
track: azure-internal
milestone: M2
effort: L (estimate; revalidate before implementation)
depends_on: [DG-72, DG-74]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-03
release: internal-v1
```
