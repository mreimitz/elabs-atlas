---
type: "Roadmap Item"
title: "One asset bar for every asset view"
description: "Every asset view (document, diagram, story, and any asset kind added later) shows the same top bar: the folder breadcrumb and the asset's state on the left, the view switches in the middle, and the actions on the right in the story bar's quiet button style (bare icon buttons with name and shortcut in the tooltip, a gray plate only where a word is needed, at most one accent). The bar is one shared component that a new asset kind must use."
tags: ["roadmap", "DG-454"]
timestamp: "2026-11-24T13:06:34Z"
status: "active"
mcp: "n/a: presentation only, no hosted capability added or changed"
---

# One asset bar for every asset view

## Goal

Every asset view (document, diagram, story, and any asset kind added later) shows the same top bar: the folder breadcrumb and the asset's state on the left, the view switches in the middle, and the actions on the right in the story bar's quiet button style (bare icon buttons with name and shortcut in the tooltip, a gray plate only where a word is needed, at most one accent). The bar is one shared component that a new asset kind must use.

## Why it matters

Owner, 2026-11-24: the story view got a cleaner toolbar, but the document and diagram bars still use the older outlined buttons with key chips, and the story view lacks the breadcrumb the others have. The owner wants one unified concept for all kinds of assets introduced now or later.

## Milestones

- [x] Shared asset bar: one component with breadcrumb, state, view-switch and action slots; the controls rule and docs name it as the bar every asset view uses; a unit test fails when an asset view renders its own bar (evidence: `src/shell/asset-bar.tsx`; `.claude/rules/ui-controls.md`; `docs/managed-server.md` "One asset bar"; `scripts/tests/asset-bar.test.mjs` 19/19, fails 20 of 52 with the source change reverted)
- [x] Document bar: Edit, comments and Export become bare icon buttons (name and shortcut in the tooltip, no key chip); Use this template becomes a gray plate; the Template mark is a filled badge without a border (evidence: asset-bar test cases doc/template; walk shots dg454-document-bar-view/edit light and dark)
- [x] Diagram bar: Edit and the outlined actions become bare icon buttons in the same order and icons as the document and story bars; segmented view switches keep their own style (evidence: `scripts/tests/story-document-bar.test.mjs`, asset-bar diagram cases; walk shots dg284-bar-view/edit 1718 and 1280, light and dark)
- [x] Story bar: shows the same folder breadcrumb as the document and diagram bars, followed by its state badge. Owner decision 2026-11-24: the folder path as plain text is enough, so it is not clickable and does not end with the asset's name (evidence: walk shots dg454-story-bar-view light and dark, dg454-story-bar-edit light)
- [x] Browser proof: the walk steps that open a document, a diagram and a story pass, with screenshots of all three bars in light and dark (evidence: `pnpm gate --walk -- --only workspaceCompositionWalk,storyEditorWalk,editWalk,readerOpenWalk,historyWalk,documentExportWalk,diagramDownloadWalk,craftProofWalk` exit 0, 8 steps, 421 checks, 0 failed; dg454-story-bar-view light and dark)

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)
