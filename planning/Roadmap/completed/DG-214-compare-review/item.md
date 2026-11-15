---
type: "Roadmap Item"
title: "Compare review: tiles, Visual, Structured and Text"
description: "Comparing two versions opens a review with a swap header, summary tiles, and Visual, Structured and Text tabs (changed hunks only, word highlights, folding, J and K), reusable inside the Reviews modal."
tags: ["roadmap", "DG-214"]
timestamp: "2026-10-27T07:24:08Z"
status: "done"
---

# Compare review: tiles, Visual, Structured and Text

## Goal

Comparing two versions opens one large review dialog: a header with both versions and swap, summary tiles (added, changed, removed, comments resolved), and three tabs: Visual (both versions side by side with change marks), Structured (a list of labelled changes) and Text (hunks with word-level highlights and folded context). Keyboard J and K step through changes; a link opens the same comparison; Restore left or right writes a new draft.

## Why it matters

REVIEW-4 found today's compare a raw text diff squeezed into the side panel. Reviewers need to see what changed in the picture, not only in YAML. This item also takes over DG-77's open step for reproduction wording.

## Problem

`.review/menus/REVIEW-4-history-compare.md` §3 and §4 specify the compare anatomy and acceptance: the xl dialog, tiles, the three tabs with Visual first for diagrams and Text first for documents, J/K local to the dialog, `&compare=<from>..<to>` links, swap, Restore. [DG-77](../DG-77-version-history-compare-restore/item.md)'s remaining step 3 (reproduction wording in `revision-preview.tsx`) moves here (owner decision 2026-10-24). Prototype: history prototype scene 2, "Compare versions".

## Design

- New in `src/history/compare/`: `compare-review.tsx` (the dialog, on [DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md)'s xl dialog shell), `compare-header.tsx`, `summary-tiles.tsx`, `visual-tab.tsx` (two read-only renders with marks from the compare response's `visual.marks`), `structured-tab.tsx` (the `structured` entries, grouped by part kind), `text-tab.tsx`, `compare-link.ts`.
- [yaml-diff.tsx](../../../../src/managed/yaml-diff.tsx) gains hunk mode, word-level highlights and folded unchanged context.
- [revision-preview.tsx](../../../../src/managed/revision-preview.tsx): reproduction wording (DG-77 step 3) and change marks on the preview.
- J and K move between changes only while the dialog has focus; Escape closes the dialog only.
- Restore left or right uses the existing restore route ("Restore as new draft").

## Acceptance criteria

Checked in the hosted browser proof unless stated otherwise.

- Comparing two diagram revisions opens the dialog on the Visual tab with changed nodes marked on both sides; the tiles show the right counts.
- Structured lists "Flow label changed: A → B", a changed reference and a changed setting with labels (data from DG-212).
- The tiles match the Structured tab's counts (REVIEW-4 §4 line 3).
- Text shows only hunks with word-level highlights; unchanged runs fold and expand.
- J and K move through changes and scroll each into view; they do nothing outside the dialog.
- Copying the compare link and opening it in a fresh tab opens the same comparison.
- Swap reverses the sides; Restore left creates a new draft equal to the left revision.
- A document comparison opens on the Text tab and has a block-level Structured tab; the sentence "no structural comparison" no longer appears anywhere (REVIEW-4 §4 line 4).
- Restore works from the compare header (REVIEW-4 §4 line 2).
- The revision preview uses the reproduction wording (DG-77 step 3).
- The dialog works with the keyboard alone, at phone width and in dark theme (DG-77's open accessibility step, for compare).

## Milestones

- [x] Dialog, header and tiles on the xl dialog shell.
- [x] Visual tab with marks; Structured tab.
- [x] Text tab with hunks, word highlights and folding.
- [x] Keyboard, compare link, swap and restore.
- [x] Reproduction wording; browser proof steps.

## Files to touch

New (owned by this item):

- `src/history/compare/compare-review.tsx`, `src/history/compare/compare-header.tsx`, `src/history/compare/summary-tiles.tsx`, `src/history/compare/visual-tab.tsx`, `src/history/compare/structured-tab.tsx`, `src/history/compare/text-tab.tsx`, `src/history/compare/compare-link.ts`
- `scripts/tests/compare-review.test.mjs`

Changed:

- [yaml-diff.tsx](../../../../src/managed/yaml-diff.tsx), [revision-preview.tsx](../../../../src/managed/revision-preview.tsx)

Shared (additive): [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `src/history`, `src/managed`.

## Dependencies

[DG-212](../DG-212-history-digest-compare-server/item.md) (compare response). [DG-213](../DG-213-history-release-timeline/item.md) mounts it in the history panel; until then the dialog is reachable from the compare link.

## Parallel work

- [DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md): blocked-by. The dialog uses its xl dialog shell.
- [DG-186](../DG-186-overlay-layers-escape-contract/item.md): blocked-by through DG-188 (Escape closes only the dialog).
- [DG-190](../DG-190-details-panel-loader-timeouts/item.md): independent files. It owns `history-panel.tsx`, which this item does not touch.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The hosted browser proof (CI job `managed-e2e`) with the steps above; affected browser flows for diagram and document compare, light and dark, and phone width.

## Out of scope

The history timeline ([DG-213](../DG-213-history-release-timeline/item.md)); server diff logic ([DG-212](../DG-212-history-digest-compare-server/item.md)). Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

- Decided 2026-10-24 by the owner: DG-77 step 3 and the compare part of its accessibility step move here.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
