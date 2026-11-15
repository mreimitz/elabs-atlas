---
type: "Roadmap Item"
title: "History panel as a release timeline"
description: "The Versions history becomes a release timeline: day headers, status dots, summary, author, digest chips, resolved comments, autosave sessions, a compare bar, filters and a loader with timeout and retry."
tags: ["roadmap", "DG-213"]
timestamp: "2026-10-27T07:24:08Z"
status: "done"
---

# History panel as a release timeline

## Goal

The history panel reads like a release timeline: day headers, a status dot per entry (published, draft, restore, autosave session), the digest as chips, resolved comments, editable summaries, publication markers, filters with search, Load older, Copy link, and a compare bar that opens the compare review.

## Why it matters

REVIEW-4 found the panel a flat list of identical "Edited in Atlas" rows with no sense of what changed or which version is live. This item also takes over DG-77's open step for publication markers.

## Problem

`.review/menus/REVIEW-4-history-compare.md` §2 and §4 specify the timeline anatomy: grouped by day, autosaves collapsed into one session row, each entry showing kind, author avatar, summary (editable inline by its author or an owner), digest chips ("+2 nodes", "1 flow changed"), "Resolved 2 comments", and a publication marker ("Published as v4"); filters All, Published, With comments, Mine, and a search box; Load older; select two entries to compare. [DG-77](../DG-77-version-history-compare-restore/item.md)'s remaining step 1 (publication markers in the history panel) moves here (owner decision 2026-10-24). Prototype: history prototype scene 1, "History panel".

## Design

- New components in `src/history/`: `timeline-entry.tsx`, `compare-bar.tsx` (two selected entries, Compare, swap), `history-client.ts` (cursor paging, filters, summary edit against [DG-212](../DG-212-history-digest-compare-server/item.md)'s routes).
- [history-panel.tsx](../../../../src/managed/history-panel.tsx) becomes the timeline: uses the DG-190 panel shell and loader with timeout; its inline `CompareResult` and `BundleCompare` are replaced by [DG-214](../DG-214-compare-review/item.md)'s compare review, opened from the compare bar.
- [history-groups.ts](../../../../src/managed/history-groups.ts) groups by day and collapses autosave sessions by `kind`, not by the summary text.
- Copy link on an entry gives `#history=<revisionId>`; a compare link from DG-214 opens the review directly.

## Acceptance criteria

Checked in the hosted browser proof unless stated otherwise.

- After three edits, an autosave burst and a publish, the panel shows one day header, one autosave session row, three edit rows with digest chips, and "Published as v1" on the published entry (DG-77 step 1).
- Editing a summary inline saves it; a Reader sees no edit control.
- An entry whose revision orphaned threads says "2 threads lost their anchor" (§11 row 6), and an entry that resolved threads says "Resolved 2 comments".
- Filter Published shows only the published entry; With comments shows only entries that resolved threads; search "checkout" finds an entry by summary.
- With more than 50 entries, Load older fetches the next page.
- Each entry shows who, summary, digest and resolved comments without expanding; expanding shows the change rows with working diff and open links (REVIEW-4 §4 line 1).
- Selecting two entries and pressing Compare opens the compare review on those two; Compare with previous works from any entry (REVIEW-4 §4 line 2).
- The panel never hides the document (REVIEW-4 §4 line 5).
- If the history request takes longer than the DG-190 timeout, the panel shows the timeout state with Retry.
- Keyboard: entries are reachable with arrow keys and Enter opens the entry; the panel works at phone width and in dark theme (DG-77's open accessibility step, for the panel).
- Unit tests in [managed-history-ui.test.mjs](../../../../scripts/tests/managed-history-ui.test.mjs) cover day grouping and autosave collapsing.

## Milestones

- [x] History client with paging, filters and summary edit.
- [x] Timeline entry, day grouping and autosave sessions.
- [x] Publication markers, digest chips, resolved comments.
- [x] Compare bar wired to the compare review; Copy link.
- [x] Keyboard, phone width, dark theme; browser proof steps.

## Files to touch

New (owned by this item):

- `src/history/timeline-entry.tsx`, `src/history/compare-bar.tsx`, `src/history/history-client.ts`

Changed:

- [history-panel.tsx](../../../../src/managed/history-panel.tsx), [history-groups.ts](../../../../src/managed/history-groups.ts)
- [managed-history-ui.test.mjs](../../../../scripts/tests/managed-history-ui.test.mjs)

Shared (additive): [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `src/history`, `src/managed`, `scripts/tests`.

## Dependencies

[DG-212](../DG-212-history-digest-compare-server/item.md) (routes), [DG-214](../DG-214-compare-review/item.md) (the compare review replaces the inline compare).

## Parallel work

- [DG-190](../DG-190-details-panel-loader-timeouts/item.md): blocked-by. It owns [history-panel.tsx](../../../../src/managed/history-panel.tsx) during the batch (panel shell, loader and timeouts); start only after it merges and build on its shell.
- [DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md): indirect, through DG-214.
- Independent of every other item in DG-186 to DG-202.

## Gates

- `pnpm check`, `pnpm format:check`.
- The hosted browser proof (CI job `managed-e2e`) with the steps above; affected browser flows for diagram and document history, light and dark, and phone width.

## Out of scope

The compare dialog itself ([DG-214](../DG-214-compare-review/item.md)); server changes ([DG-212](../DG-212-history-digest-compare-server/item.md)). Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9): MCP revisions show their author like any other.

## Known limits

- History paging and the tenant-wide policy epoch: any document create or sign-in refuses every open history cursor, and the panel shows "The list changed". Retry recovers; narrower epoch needs server design, owner to decide.

## Decisions needed

- Decided 2026-10-24 by the owner: DG-77's open steps move to this item, DG-212 and DG-214, and DG-77 is retired.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
