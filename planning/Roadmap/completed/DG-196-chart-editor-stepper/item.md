---
type: "Roadmap Item"
title: "Chart editor rebuilt as tabs"
description: "The chart editor moves onto the block-editor shell with tabs Type, Data, Refine, Annotate and Layout, the same for a new and an existing chart and usable in any order, with the preview always visible; it opens on the tab that matches what was clicked; Apply saves without closing."
tags: ["roadmap", "DG-196"]
timestamp: "2026-10-26T21:35:31Z"
status: "done"
---

# Chart editor rebuilt as tabs

## Goal

The chart editor moves onto the block-editor shell with tabs Type, Data, Refine, Annotate and Layout, the same for a new and an existing chart and usable in any order, with the preview always visible; it opens on the tab that matches what was clicked; Apply saves without closing.

## Why it matters

The current editor shows about 40 controls at once in three columns, numbers steps it does not enforce, gives data entry a third of the height, and has a different anatomy from the figure editor (review part 2 §1).

## Problem

Review part 2 §1: [chart-editor-dialog.tsx](../../../../src/document-editor/views/chart-editor-dialog.tsx) is a single full-size screen with a rail (three numbered steps it does not enforce plus recipes), a stage (preview plus bottom drawers for data, source and notes capped at a third of the height) and an inspector that changes shape on every click. Save or Insert is one button; there is no Apply and keep editing. Its anatomy differs from the figure editor's.

The review judged it from source only, because on production the editor does not open ([106], [107]). That fault is code, not deploy (see the research topic), and is an open milestone on [DG-176](../DG-176-chart-editor-modal/item.md). This item restructures the editor; it must not start before that fault is fixed and proven in the hosted walk.

Chart code: [chart-block.tsx](../../../../src/document-editor/blocks/chart-block.tsx), [chart-catalog.ts](../../../../src/document-editor/blocks/chart-catalog.ts), [chart-head.ts](../../../../src/document-editor/blocks/chart-head.ts), [brand-block-editor-view.tsx](../../../../src/document-editor/views/brand-block-editor-view.tsx).

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Inserting a chart opens on the Type tab; every tab is reachable without choosing a type first (a default type is preselected); the preview is visible on every tab.
- On the Data step the grid uses the full left column height; pasting three CSV rows updates the preview within 500 ms.
- Clicking the chart title in the preview while editing opens the Annotate step with the title field focused.
- Apply saves the block and keeps the editor open; the saved head equals the head written by the current editor for the same settings (fixture test).
- Escape with unsaved changes asks before closing (per the overlay contract).
- The existing chart probe (`scripts/tests/chart-editor-probe.mjs`) is updated and passes.

## Milestones

- [x] Type step: category chips, chart cards with a one-line use-when, recipes as a second row, one search over both.
- [x] Data step: the grid takes the whole left column with paste, CSV and type modes, header detection, series rename, transpose; validation messages shown here.
- [x] Refine, Annotate and Layout steps from the current inspector sections as accordions; clicking a part of the preview opens the matching section.
- [x] Tabs in both modes, in any order; a new chart opens on Type; footer Cancel, Apply and Insert chart or Save.
- [x] Hosted browser proof steps: insert a bar chart through all steps, edit its title by clicking it in the preview, Apply, and check the saved head.

## Files to touch

- [chart-editor-dialog.tsx](../../../../src/document-editor/views/chart-editor-dialog.tsx)
- [chart-catalog.ts](../../../../src/document-editor/blocks/chart-catalog.ts)
- [chart-head.ts](../../../../src/document-editor/blocks/chart-head.ts)
- [chart-editor-probe.mjs](../../../../scripts/tests/chart-editor-probe.mjs)

The current file is about 2,270 lines; split it into one module per step as part of the move.

## Dependencies

[DG-176](../DG-176-chart-editor-modal/item.md) milestone "Edit chart opens the editor on the hosted build"; [DG-195](../DG-195-block-editor-shell-figure/item.md) (shell); [DG-186](../DG-186-overlay-layers-escape-contract/item.md).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- `scripts/tests/chart-editor-probe.mjs` (run by hand) and the print probe for charts.

## Out of scope

New chart types or head keys; the chart drawing; mobile layout below the large breakpoint.

## Decisions needed

- Decided 2026-10-24 by the owner: Tabs in both modes; no enforced stepper when inserting.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
