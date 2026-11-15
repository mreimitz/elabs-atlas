---
type: "Roadmap Item"
title: "Dialog migration: editors, catalog and Explorer"
description: "The remaining dialogs (document editor, diagram editor, catalog, Explorer, components, documentation reader) use the dialog shell, so no dialog in Atlas keeps its own size, footer or focus behaviour."
tags: ["roadmap", "DG-189"]
timestamp: "2026-10-26T13:00:44Z"
status: "done"
---

# Dialog migration: editors, catalog and Explorer

## Goal

The remaining dialogs (document editor, diagram editor, catalog, Explorer, components, documentation reader) use the dialog shell, so no dialog in Atlas keeps its own size, footer or focus behaviour.

## Why it matters

Second half of the dialog migration; split from the shell item so each worktree touches at most six source areas.

## Problem

The dialogs outside the workspace areas carry the same footer, width and focus drift (finding C4): stacked full-width buttons in Publish component [101]; the image picker replaces the Edit entry dialog instead of stacking over it [97]; Delete entry focuses Cancel [98].

Dialogs in scope: [entry-editor.tsx](../../../../src/catalog/entry-editor.tsx), [image-picker.tsx](../../../../src/catalog/image-picker.tsx), [catalog-folder-tree.tsx](../../../../src/catalog/catalog-folder-tree.tsx), [explorer.tsx](../../../../src/explorer/explorer.tsx), [media-actions.tsx](../../../../src/explorer/media-actions.tsx), [component-workflow.tsx](../../../../src/components/component-workflow.tsx), [component-publication.tsx](../../../../src/managed/component-publication.tsx), [image-promote-dialog.tsx](../../../../src/managed/authoring/image-promote-dialog.tsx), [media-upload-dialog.tsx](../../../../src/managed/authoring/media-upload-dialog.tsx), [document-section-link.tsx](../../../../src/managed/document-section-link.tsx), [visual-layout-controls.tsx](../../../../src/visual/visual-layout-controls.tsx), [workspace-tree.tsx](../../../../src/shell/workspace-tree.tsx), [diagram-shell.tsx](../../../../src/shell/diagram-shell.tsx), [documentation-reader.tsx](../../../../src/documentation/documentation-reader.tsx).

The figure and chart editors and the reference picker are rebuilt by their own items and are not migrated here.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Publish component shows Cancel, a secondary Review existing replacements and a primary Publish in one footer row.
- Opening the image picker from Edit entry keeps Edit entry visible and dimmed behind it; Cancel returns to it with its fields unchanged.
- Delete entry opens with focus on the dialog, not on Cancel.
- Every dialog in the list declares a size from the shell's scale (Node test over the list).

## Milestones

- [x] Migrate the catalog dialogs: Edit entry, image picker (stacked over its parent, not replacing it [97]), catalog folder tree, delete entry.
- [x] Migrate the Explorer, media and component dialogs; Publish component gets the standard footer with the replacements review as a second step ([101]).
- [x] Migrate the editor dialogs: image promote, media upload, document section link, visual layout, workspace tree and diagram shell confirms.
- [x] Hosted browser proof steps for the catalog edit, image picker and publish component dialogs.

## Files to touch

- [entry-editor.tsx](../../../../src/catalog/entry-editor.tsx)
- [image-picker.tsx](../../../../src/catalog/image-picker.tsx)
- [media-actions.tsx](../../../../src/explorer/media-actions.tsx)
- [component-workflow.tsx](../../../../src/components/component-workflow.tsx)
- [component-publication.tsx](../../../../src/managed/component-publication.tsx)
- [visual-layout-controls.tsx](../../../../src/visual/visual-layout-controls.tsx)

Source areas: `src/catalog`, `src/explorer`, `src/components`, `src/managed/authoring`, `src/visual`, `src/shell` plus the documentation reader.

## Dependencies

[DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md) (the shell).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

Rebuilding the Visual layout dialog's content ([45], unscheduled); the figure, chart and reference dialogs.

## Decisions needed

None beyond the track-level decisions in the research topic.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
