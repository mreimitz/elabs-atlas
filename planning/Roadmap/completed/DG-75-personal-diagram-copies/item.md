---
type: "Roadmap Item"
title: "Private diagram copies, provenance, and source restrictions"
description: "Private diagram copies, provenance, and source restrictions"
tags: ["roadmap", "DG-75", "internal-v1", "azure-internal", "M3", "P0"]
timestamp: "2026-10-10T15:46:40Z"
status: "done"
depends_on: ["DG-73", "DG-74"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M3"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-75 — Private diagram copies, provenance, and source restrictions

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized and started. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Internal services are implemented; managed HTTP/UI and live acceptance remain open.

## Owner decisions that change this item

- Owner decision of 2026-10-04: "My copies" is replaced by the Personal area (every person's own folder tree, with a "Shared with me" area for content others share). Copies are placed in the copier's Personal area; read step 2's "My copies browsing" as browsing copies there.

## Finding and scope

Every permitted employee can adapt a published diagram privately. A private copy is a managed document with immutable provenance, not a writeable branch of the shared publication.

## Steps and checks

1. Add copy creation from an authorized immutable publication, storing source document/revision, dependency manifest, author, and source-policy lineage.
2. Add My copies browsing, clear source/version labels, private editing/autosave, and the ability to submit a chosen saved revision to DG-76.
3. Preserve transitive source restrictions on managed duplicates and references. Ordinary source/folder owners cannot browse a user's private workspace.
4. Surface upstream updates without silently replacing private edits. Provide an explicit compare/reconcile entry point.
5. Implement the protected-component editing rule agreed in DG-71; do not accidentally detach or weaken existing reusable component protections.

## Acceptance

- Alice can modify a copy while the published original and Bob's copies remain byte-for-byte unchanged.
- Only Alice can access her private content except through explicit audited recovery or a submitted proposal snapshot.
- Revoking source access makes the copy and its managed derivatives inaccessible.
- Source publication updates neither overwrite private edits nor mutate the pinned base.

## Validation and evidence

Browser journeys for two employees, source-hash checks, concurrent copy creation, nested provenance/revocation, and authorization against direct copy/revision/asset IDs.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

DG-71 must resolve component detachment/edit rules before implementing that path. Downloaded/reimported files cannot be promised enforceable source provenance.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Implementation evidence — 2026-10-03

Internal content services are implemented in `3b85572`, with independently reviewed corrections in `67c2108`. Copy creation uses the exact authorized publication, including revisions owned by private submission containers, preserves its full dependency/catalog/asset manifest and immutable origin, and chooses its frozen published title by default. Private saves preserve invalid YAML exactly; explicit rebase changes the review base without changing origin. Complete selected sources remain governed even when unused in the text.

Actual PostgreSQL cases cover private publication copies, source revocation, conflicting saves, current session checks, transactional rollback and exact catalog selection round-trips. Final focused verification passed 27 PostgreSQL and 171 unit/contract tests. The full project gate passed 835 tests, typechecking, lint, production builds and static UI audit under Node22.23.3; the focused database run used Node22.22.0. Independent rereview closed all four findings with no new actionable findings.

My copies browsing/editing, proposal commands, managed HTTP/browser journeys and corporate employee acceptance remain open. This backend evidence does not close the full work package.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-75-personal-diagram-copies.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-75
title: "Private diagram copies, provenance, and source restrictions"
status: in-progress
priority: P0
track: azure-internal
milestone: M3
effort: M (estimate; revalidate before implementation)
depends_on: [DG-73, DG-74]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-03
release: internal-v1
```
