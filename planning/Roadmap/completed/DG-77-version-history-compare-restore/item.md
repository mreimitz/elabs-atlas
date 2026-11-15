---
type: "Roadmap Item"
title: "Full saved history, YAML comparison, and restore as a new revision"
description: "Full saved history, YAML comparison, and restore as a new revision"
tags: ["roadmap", "DG-77", "internal-v1", "azure-internal", "M3", "P0"]
timestamp: "2026-10-27T07:24:08Z"
status: "done"
depends_on: ["DG-74", "DG-73", "DG-76"]
effort: "M (estimate; revalidate before implementation)"
milestone: "M3"
priority: "P0"
release: "internal-v1"
source: "planning/Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md"
track: "azure-internal"
---

# DG-77 — Full saved history, YAML comparison, and restore as a new revision

**Internal V1 priority: professional organization employee platform.** No deferred V2 item is a release prerequisite.

Implementation authorized and started. Read [CURRENT.md](../../plans/current.md), the [deployment concept](../../../Research/RS-07-hosted-platform-architecture/outputs/2026-10-02-azure-deployment-concept.md), and dependency contracts first. Internal services are implemented; managed HTTP/UI and live acceptance remain open.

## Remaining work (2026-10-10)

Steps 4 and 5 are delivered and every acceptance bullet is met (see the log); the timeline, compare and restore screens are in the hosted app and in browser walk step 11. What is still open:

- **Publication markers (step 1, code).** Timeline rows show "Current draft" and "Has problems" but never mark which versions were published (`src/managed/history-panel.tsx`; tests in `scripts/tests/managed-history-ui.test.mjs`; a check in walk step 11). No test reads history after a rename or move.
- **Structured change labels (step 2, code).** The server labels only `$.nodes` and `$.edges`; Atlas `flows` are reported as plain property changes, and references, labels and settings have no labels of their own (`server/managed/snapshot-assembly.mjs`).
- **Reproduction wording (step 3, text).** The before/after previews resolve from the pinned dependency list but do not say they are drawn with today's renderer, so exact past visuals are not guaranteed (`src/managed/revision-preview.tsx`).
- **Unchecked in the browser.** Phone width, dark theme, keyboard-only and screen-reader use of the history, compare and restore screens.

## Open steps moved to the collaboration track (2026-10-24)

Owner decision 2026-10-24 (recorded in [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md)): the four open steps above move to the collaboration items, and this item is retired.

- Publication markers (step 1) move to [DG-213](../DG-213-history-release-timeline/item.md), the history timeline.
- Structured change labels (step 2) move to [DG-212](../DG-212-history-digest-compare-server/item.md), the history server.
- Reproduction wording (step 3) moves to [DG-214](../DG-214-compare-review/item.md), the compare review.
- Phone width, dark theme, keyboard-only and screen-reader checks move to DG-213 and DG-214 for their screens, and to [DG-218](../../DG-218-collaboration-parity-proof/item.md) for the end-to-end proof.

## Owner decisions that change this item

- Owner decision recorded in this item's log: restoring an older version of a published shared diagram makes it the working draft only; publication still needs a proposal the author submits. Step 4's "by creating a new approval proposal" is superseded: restore never creates a proposal automatically.

## Finding and scope

Users require all saved versions for the document lifetime, comparison, and rollback without deleting subsequent history. The existing local Git view is not a complete managed-history UI.

## Steps and checks

1. Build a paginated timeline with author, timestamp, save summary, publication markers, and stable document identity across rename/move. Group autosaves only visually.
2. Add exact YAML side-by-side diff and structured changes for nodes, edges, references, labels, and settings; offer before/after previews.
3. Resolve each preview from its pinned dependency manifest. Distinguish historical architecture reproduction from exact renderer/visual reproduction.
4. Restore a private draft by appending a revision with restore provenance; restore shared published content by creating a new approval proposal, never rewriting old revisions.
5. Handle invalid historical YAML, schema incompatibility, inaccessible sources, large histories, and concurrent writes without losing data.

## Acceptance

- Every saved version remains available while the document exists, including autosaves hidden inside timeline groups.
- Restoring revision 3 after revision 10 appends a new revision and retains revisions 4–10.
- Published content changes only after the required approval, including an authorized owner's self-approval.
- Comparison/history/preview reveal no restricted ancestor content after a move or access change.

## Validation and evidence

Exact text/diff fixtures, pinned-reference replay, large paginated histories, conflict/invalid-draft tests, and browser compare/restore/publish journeys with two accounts.

Record the tested commit/image/environment and actual outcomes. Do not label pending CI, mocked corporate integration, or unexercised recovery as verified. UI changes need browser evidence; data/security changes need direct negative and transaction tests. Local file mode was retired by owner decision on 2026-10-10 (DG-113); verify in hosted mode (`pnpm dev:managed`) instead of preserving a local-mode workflow.

## Prerequisites and stop conditions

None beyond the dependencies and the common planning boundaries in CURRENT.md.

Stop the affected implementation slice if a required policy, API compatibility decision, or external authorization is missing; continue independent authorized work. The common constraints in CURRENT.md apply.

## Implementation evidence — 2026-10-03

Internal history, comparison and restore services are implemented through reviewed correction `67c2108` after `3b85572`. Chronological keyset reads preserve PostgreSQL microseconds and UUID ties. Raw comparison preserves exact YAML and reports unavailable structural interpretation honestly. Restore appends the selected historical bytes, manifest and assets with restore provenance; its parent and review base follow the current head, and both historical and current source access are checked.

Actual PostgreSQL verification paged exactly 1,002 retained revisions, tested timestamp ties, malformed private text, revocation, concurrent writes and immutable request capture during restore authorization. Final focused checks passed 27 PostgreSQL and 171 unit/contract tests; the full gate passed 835 tests plus typechecking, lint, builds and static UI audit. Independent rereview approved all corrections. All owned database resources were removed.

Public encrypted cursors, timeline/diff/preview/restore UI, proposal approval and two-employee browser journeys remain open. No saved history is deleted by the implemented services; this is internal service evidence, not complete platform acceptance.

## Original roadmap metadata

Preserved verbatim from `roadmap/DG-77-version-history-compare-restore.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-77
title: "Full saved history, YAML comparison, and restore as a new revision"
status: in-progress
priority: P0
track: azure-internal
milestone: M3
effort: M (estimate; revalidate before implementation)
depends_on: [DG-74, DG-73, DG-76]
source: docs/2026-10-02-azure-deployment-concept.md
updated: 2026-10-03
release: internal-v1
```
