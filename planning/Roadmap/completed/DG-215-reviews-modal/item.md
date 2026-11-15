---
type: "Roadmap Item"
title: "Reviews modal"
description: "Reviews become one large modal: proposal list with filters, the proposal as a release entry with digest tiles, each document expanding to the Compare review, threads on the proposal and a Decision block, opened from the sidebar and inbox."
tags: ["roadmap", "DG-215"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# Reviews modal

## Goal

Reviews open as one large modal with the same anatomy as the compare review: a list of open proposals and folder publications on the left, the selected one on the right with its compare (tiles, Visual, Structured, Text), the review threads made on it, view counts, and a decision block (Approve, Request changes, Reject with a note). The old Reviews pages are removed and their links open the modal on the same proposal.

## Why it matters

REVIEW-4 found reviewing split across a Reviews page, a proposal page and a folder-publication page, each with its own compare. Reviewers should see changes, comments and the decision in one place.

## Problem

`.review/menus/REVIEW-4-history-compare.md` §3 ("Reviews — same anatomy") and §4 specify the modal: proposal list grouped by folder with status, the compare from [DG-214](../DG-214-compare-review/item.md), threads filtered to the proposal (comments made while reviewing carry `proposal_id`, from [DG-203](../DG-203-comments-core/item.md)), and the decision block. Request changes already exists on the server for proposals ([routes/proposals.mjs](../../../../server/managed/routes/proposals.mjs)) and folder publications ([routes/folder-publications.mjs](../../../../server/managed/routes/folder-publications.mjs)). Owner decision 2026-10-24 (this session): remove the old pages and redirect their links to the modal. Prototype: history prototype scene 3, "Reviews — same anatomy, one large modal".

## Design

- New in `src/reviews/`: `reviews-modal.tsx` (xl dialog), `proposal-list.tsx`, `proposal-entry.tsx`, `decision-block.tsx` (existing approve, request-changes and reject routes), `proposal-threads.tsx` (the shared thread components from [DG-207](../DG-207-diagram-comments/item.md) with `?proposal=`), `reviews-link.ts` (`#reviews=<proposalId>`).
- The modal opens from the navigation's Reviews entry and from inbox rows for `review-requested` (DG-210).
- [reviews-view.tsx](../../../../src/managed/reviews-view.tsx), [proposals.tsx](../../../../src/managed/proposals.tsx) and `folder-publication-review.tsx` (deleted by this item): the page routes become redirects that open the modal on the same proposal or publication; their page bodies are deleted once the modal covers them.
- Each proposal entry shows view counts from [DG-205](../DG-205-asset-views-channels/item.md) (source `review`), so a reviewer sees whether others have looked.

## Acceptance criteria

Checked in the hosted browser proof with two test sign-ins unless stated otherwise.

- The approver opens Reviews from the navigation; the modal opens on To review with the pending proposal (filters To review, Mine, Done, and search); selecting it shows the proposal as a release entry with digest tiles and one expandable row per document whose body is the compare review.
- The entry shows the open-thread count; Approve stays possible with open threads (§11 row 3) and the count is recorded with the decision.
- The entry shows the audience of the current publication ("v1 was viewed 143 times by 38 people", plan §14) from DG-205.
- After a decision, the decision block shows who decided and when.
- The approver comments on a changed node inside the modal; the thread is stored with the proposal id and appears under the proposal's threads; the author sees it.
- Request changes with a note sends the proposal back; the author's inbox shows the decision (with DG-210 merged); Approve publishes.
- A folder publication shows in the same list and can be approved from the modal.
- Opening an old proposal page link opens the modal on that proposal; opening the old Reviews page link opens the modal.
- Escape closes only the modal; the modal works with the keyboard alone, at phone width and in dark theme.

## Milestones

- [x] Modal, list and entry on the xl dialog shell, reusing the compare review.
- [x] Decision block over the existing routes.
- [x] Proposal threads and view counts.
- [x] Redirects from the old pages; delete the page bodies.
- [x] Browser proof steps.

## Files to touch

New (owned by this item):

- `src/reviews/reviews-modal.tsx`, `src/reviews/proposal-list.tsx`, `src/reviews/proposal-entry.tsx`, `src/reviews/decision-block.tsx`, `src/reviews/proposal-threads.tsx`, `src/reviews/reviews-link.ts`

Changed:

- [reviews-view.tsx](../../../../src/managed/reviews-view.tsx), [proposals.tsx](../../../../src/managed/proposals.tsx), `folder-publication-review.tsx` (deleted by this item)
- [navigation.tsx](../../../../src/managed/navigation.tsx): the Reviews entry opens the modal.

Shared (additive): [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs) (existing review steps move to the modal).

Source areas: `src/reviews`, `src/managed`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md), [DG-205](../DG-205-asset-views-channels/item.md), [DG-207](../DG-207-diagram-comments/item.md), [DG-213](../DG-213-history-release-timeline/item.md) (shared history client), [DG-214](../DG-214-compare-review/item.md).

## Parallel work

- [DG-200](../DG-200-page-grid-consistency/item.md): blocked-by. It restyles the Reviews page in [reviews-view.tsx](../../../../src/managed/reviews-view.tsx); this item then removes that page. Owner decision 2026-10-24 makes DG-200's Reviews work short-lived; whether the parallel session skips it is the owner's call, and DG-200 is not edited here.
- [DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md): blocked-by (xl dialog shell) and for [proposals.tsx](../../../../src/managed/proposals.tsx), which it migrates to the new dialog.
- [DG-190](../DG-190-details-panel-loader-timeouts/item.md): blocked-by for [proposals.tsx](../../../../src/managed/proposals.tsx) loaders.
- [DG-197](../DG-197-access-dialog-unification/item.md): blocked-by if it changes `folder-publication-review.tsx` (deleted by this item); check its final diff first.
- [DG-187](../DG-187-shared-item-folder-menus/item.md), [DG-192](../DG-192-workspace-command-palette/item.md), [DG-201](../DG-201-markdown-folder-import/item.md): must rebase on [navigation.tsx](../../../../src/managed/navigation.tsx).
- [DG-186](../DG-186-overlay-layers-escape-contract/item.md): blocked-by (Escape contract).
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The hosted browser proof (CI job `managed-e2e`) with the review steps moved to the modal; affected browser flows for proposals and folder publications, light and dark, phone width.

## Out of scope

New review states or server routes; changing who may approve. Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

- Decided 2026-10-24 by the owner: the old Reviews, proposal and folder-publication pages are removed and their links redirect to the modal.

## Findings

- Escape over a nested confirmation (2026-10-27): the walk check "Escape closes the confirmation only" failed under load because an Escape pressed right after the Approve confirmation opened closed the Reviews modal instead. Cause, in Radix DismissableLayer 1.1.19 (the design system's dialogs): each layer works out whether it is the highest while rendering (`isHighestLayer`) and adds its document capture Escape listener only then, so between the nested confirmation mounting and both layers rendering again the modal beneath still holds the only Escape listener, and the confirmation none. A 500 ms wait in the walk hid it; that wait is not the fix. Fix: while the confirmation is open, it listens on the window in the capture phase, which runs before every document listener, takes an Escape pressed inside itself, stops it there and closes itself (`useNestedDialogEscape` in `src/shell/layer-stack.ts`, used by `CommentDecisionDialog` and by the compare review's Restore confirmation, `CompareRestoreConfirm`); the listener is removed on close, and an Escape with no confirmation open still closes the modal or the review beneath. Any other dialog opened over a dialog has the same Radix race and should use the hook.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
