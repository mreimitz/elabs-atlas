---
type: "Roadmap Item"
title: "Block handle menu and Block side panel"
description: "Document blocks lose their permanent grey label bars; hovering or selecting a block shows one handle with the block name, a `…` menu (Edit, Turn into, Duplicate, Move up, Move down, Copy anchor link, Delete) and drag; Edit opens a docked Block panel with Content, Appearance and Layout tabs using the standard form controls."
tags: ["roadmap", "DG-193"]
timestamp: "2026-10-27T12:16:40Z"
status: "done"
---

# Block handle menu and Block side panel

## Goal

Document blocks lose their permanent grey label bars; hovering or selecting a block shows one handle with the block name, a `…` menu (Edit, Turn into, Duplicate, Move up, Move down, Copy anchor link, Delete) and drag; Edit opens a docked Block panel with Content, Appearance and Layout tabs using the standard form controls.

## Why it matters

Every block shows a grey label bar that looks disabled and pushes content down, and blocks use three editing styles with their own form controls ([66], [104], [105]).

## Problem

- Each block shows a grey label bar ("Band", "Lead paragraph") with a ghost Edit button that opens an inline form; the Decoration form inside a dark band uses its own selects, number input and checkbox ([66]). The Feature form is Icon plus Heading inline ([104]).
- Selected blocks get a floating move and delete toolbar ([105]); charts and figures open dialogs instead. Three editing idioms with no rule.
- Code: [brand-block-editor-view.tsx](../../../../src/document-editor/views/brand-block-editor-view.tsx), [decoration-view.tsx](../../../../src/document-editor/views/decoration-view.tsx), [brand-block-views.tsx](../../../../src/document-editor/blocks/brand-block-views.tsx), [brand-blocks.ts](../../../../src/document-editor/blocks/brand-blocks.ts), [pointer-move.ts](../../../../src/document-editor/engine/pointer-move.ts), [block-moves.ts](../../../../src/document-editor/engine/block-moves.ts).
- Review part 2 §3 and part 3 pattern P1.

[DG-159](../DG-159-block-structure-drag-and/item.md) delivered the block handle's drag and keyboard move; this item adds the menu and the panel to that handle.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- In edit mode no block shows a label bar; hovering a block shows its handle and the block name as a tooltip.
- Choosing Edit on a Band opens the Block panel; changing its tone there updates the block and the preview without a dialog, and the document stays scrollable.
- Turn into on a Band offers only band variants; choosing Light band rewrites the directive's tone and keeps the content.
- Cmd+D duplicates the selected block; undo restores the previous state in one step.
- Every form control in the Block panel is a brand-ui control (Node test over the panel's imports).
- A document edited through the panel saves Markdown identical to the same edit made in Source mode (round-trip test).

## Milestones

- [x] Handle menu on the existing block handle: Edit, Turn into (within the same family, for example Band, Light band, Teal band), Duplicate, Move up, Move down, Copy anchor link, Delete; shortcuts Cmd+D duplicate and Cmd+Backspace delete.
- [x] Block panel docked right with the Inspector's chrome and Content, Appearance and Layout tabs; Band, Lead, Feature grid, Feature, Hero, Callout, Decoration and Data table move their inline forms into it with standard controls.
- [x] Label bars removed; the block name shows in the handle tooltip and the panel header.
- [x] The floating move and delete toolbar stays and gains Duplicate.
- [x] Hosted browser proof steps: edit a Band through the panel, turn it into a Light band, duplicate a Feature; the saved Markdown round-trips.

## Files to touch

- [brand-block-editor-view.tsx](../../../../src/document-editor/views/brand-block-editor-view.tsx)
- [decoration-view.tsx](../../../../src/document-editor/views/decoration-view.tsx)
- [brand-block-views.tsx](../../../../src/document-editor/blocks/brand-block-views.tsx)
- [block-moves.ts](../../../../src/document-editor/engine/block-moves.ts)
- [markdown-visual-pane.tsx](../../../../src/managed/markdown-visual-pane.tsx)

The panel is hosted by the document workspace's visual pane; its chrome reuses the Details panel's chrome when that item has landed.

## Dependencies

[DG-186](../DG-186-overlay-layers-escape-contract/item.md). Chrome shared with [DG-190](../DG-190-details-panel-loader-timeouts/item.md) when available, otherwise extracted here and reused there.

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- The compatibility corpus and the document round-trip tests.

## Out of scope

Chart and figure editing (their own items; their handle menu shows Edit, which opens their editor); the bubble toolbar; a mobile layout for the panel.

## Decisions needed

- Decided 2026-10-24 by the owner: The Block panel is docked on the right, like the diagram Inspector.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
