---
type: "Roadmap Item"
title: "Collaboration parity, accessibility and browser proof"
description: "Comments reach components, catalog entries and presentation mode; cluster pins, the keyboard chain and screen-reader names are finished; the hosted browser proof covers the plan's acceptance for comments and views."
tags: ["roadmap", "DG-218"]
timestamp: "2026-11-11T08:56:59Z"
status: "active"
mcp: "in-item"
---

# Collaboration parity, accessibility and browser proof

## Goal

Comments work on every asset kind (catalog entries, images, components, presentation mode), and the whole collaboration track is proven in the hosted browser proof with two users, keyboard alone and screen-reader names, in light and dark themes and at phone width.

## Why it matters

Plan §1 principle 1 (`.review/comments/PLAN-comments.md`): comments on every asset and every part, the same way everywhere. The plan's acceptance (§8 criteria 1 to 7, §14) and REVIEW-4 §4 need one end-to-end proof once the parts have merged.

## Problem

[DG-207](../completed/DG-207-diagram-comments/item.md) and [DG-208](../completed/DG-208-document-comments/item.md) cover diagrams and documents. Catalog entries, images (rect anchors on the picture), components (in the component viewer) and presentation mode (read-only pins on the current step) are left. Owner decision 9 (§11 row 9) amends plan §8 criterion 4: an MCP-written comment shows its author with no badge. Prototype: comments prototype scenes 1 to 3; history prototype scenes 1 to 3.

## Design

- `src/comments/catalog-comments.tsx` mounts the shared panel and pins on catalog entries; an image adapter maps `rect` anchors to image pixels in [image-asset-preview.tsx](../../../src/managed/image-asset-preview.tsx).
- [presentation-view.tsx](../../../src/interaction/presentation-view.tsx) shows read-only pins for the current story step; clicking one opens the thread read-only.
- [entry-view.tsx](../../../src/catalog/entry-view.tsx) gets the Comments toggle and panel.
- The component viewer reuses the diagram surface from DG-207 (components are diagrams); only the toggle placement is new.
- Browser proof: a two-user scenario per plan §8 criterion and per REVIEW-4 §4 acceptance line, the keyboard chain (Shift+F10, C, Shift+C, J/K, Escape), and accessibility tree assertions for pins ("Comment 2 by <name>, open"), cards and the compare dialog.

## Design update 2026-10-24: hand-drawn marks replace pins

The owner replaced numbered comment pins with hand-drawn marks on 2026-10-24. The UI contract is the marker prototype `.review/comments/atlas-marker-concept.html` (kept on the owner's machine and ignored by git, so cited as text; a light-theme board). Where this item says pin, read mark plus chip.

- Catalog entries, images, components and presentation mode show marks and chips through the shared components of [DG-207](../completed/DG-207-diagram-comments/item.md); presentation mode shows them read-only for the current step. Cluster pins become chip clusters (an avatar stack with a count). Accessible names move from pins to chips.
- The final browser proof covers, on every asset kind: a highlighter stroke following a wrapped range across two lines; a frame staying attached after switching lens and direction; marks and chips identical after a reload; hover on a panel card raising its mark to 100 % and dimming the others; resolved marks grey and hidden under the Open filter; twenty threads on one page with no overlapping chips; and all of it in light and dark theme.

## Acceptance criteria

Checked in the hosted browser proof with two test sign-ins.

- Plan §8 criteria 1, 2, 3, 5, 6 and 7 each pass as scripted steps in one end-to-end run.
- Plan §8 criterion 4, amended by decision 9: a reply written through MCP resolves the thread, the commenter's inbox names the resolver, and the reply shows the key owner's name with no "via MCP" badge.
- Mention email (§11 row 5) is checked only if DG-150 has merged; otherwise the step is reported as not run.
- A comment on a catalog entry, on a marked area of an image and on a component node each round-trips between the two users.
- In presentation mode, pins for the current step show read-only; the composer is not offered.
- Every collaboration flow is completed with the keyboard alone, at phone width and in dark theme; pins, cards, the compare dialog and the Reviews modal have accessible names.
- REVIEW-4 §4 acceptance lines for history, compare and reviews pass as steps.
- No comment appears in an exported PNG, SVG, PDF or published interactive HTML (decision 10).

## Milestones

- [x] Catalog entries and images.
- [x] Component viewer toggle and presentation read-only pins.
- [x] Two-user proof steps for plan §8 and REVIEW-4 §4.
- [x] Keyboard chain, phone width, dark theme and accessibility tree assertions.
- [x] Export check for decision 10.

## Files to touch

New (owned by this item):

- `src/comments/catalog-comments.tsx`, `src/comments/image-anchor.ts`

Changed:

- [entry-view.tsx](../../../src/catalog/entry-view.tsx), [image-asset-preview.tsx](../../../src/managed/image-asset-preview.tsx), [presentation-view.tsx](../../../src/interaction/presentation-view.tsx)
- [managed-e2e-browser.mjs](../../../scripts/tests/managed-e2e-browser.mjs) (the end-to-end steps)

Source areas: `src/comments`, `src/catalog`, `src/managed`, `src/interaction`, `scripts/tests`.

## Dependencies

[DG-203](../completed/DG-203-comments-core/item.md) to [DG-217](../completed/DG-217-collaboration-statistics/item.md): runs last, after the items it proves have merged. Steps for an item that has not merged are left out and reported, not faked.

## Parallel work

- [DG-190](../completed/DG-190-details-panel-loader-timeouts/item.md): blocked-by for [entry-view.tsx](../../../src/catalog/entry-view.tsx) if it changes the catalog entry panel; check its final diff first.
- [DG-189](../completed/DG-189-dialog-migration-editors-catalog/item.md): must rebase on catalog files if it touches [entry-view.tsx](../../../src/catalog/entry-view.tsx).
- Independent of every other item in DG-186 to DG-202; by the time this item starts, the batch is expected to have merged.

## Gates

- `pnpm check`, `pnpm format:check`.
- The hosted browser proof (CI job `managed-e2e`) in full, against `pnpm dev`; affected browser flows, light and dark, phone width.

## Out of scope

New collaboration features. Plan-wide exclusions: no realtime sync; no comments in exports (decision 10, checked here); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9, checked here).

## Decisions needed

None.

## Linked research

- [RS-17](../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
