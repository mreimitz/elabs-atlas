---
type: "Roadmap Item"
title: "One asset bar for every asset view"
description: "Every asset view (document, diagram, story, and any asset kind added later) shows the same top bar: the folder breadcrumb and the asset's state on the left, the view switches in the middle, and the actions on the right in the story bar's quiet button style (bare icon buttons with name and shortcut in the tooltip, a gray plate only where a word is needed, at most one accent). The bar is one shared component that a new asset kind must use."
tags: ["roadmap", "DG-454"]
timestamp: "2026-11-24T13:06:34Z"
status: "planned"
mcp: "n/a: presentation only, no hosted capability added or changed"
---

# One asset bar for every asset view

## Goal

Every asset view (document, diagram, story, and any asset kind added later) shows the same top bar: the folder breadcrumb and the asset's state on the left, the view switches in the middle, and the actions on the right in the story bar's quiet button style (bare icon buttons with name and shortcut in the tooltip, a gray plate only where a word is needed, at most one accent). The bar is one shared component that a new asset kind must use.

## Why it matters

Owner, 2026-11-24: the story view got a cleaner toolbar, but the document and diagram bars still use the older outlined buttons with key chips, and the story view lacks the breadcrumb the others have. The owner wants one unified concept for all kinds of assets introduced now or later.

## Milestones

- [ ] Shared asset bar: one component with breadcrumb, state, view-switch and action slots; the controls rule and docs name it as the bar every asset view uses; a unit test fails when an asset view renders its own bar
- [ ] Document bar: Edit, comments and Export become bare icon buttons (name and shortcut in the tooltip, no key chip); Use this template becomes a gray plate; the Template mark is a filled badge without a border
- [ ] Diagram bar: Edit and the outlined actions become bare icon buttons in the same order and icons as the document and story bars; segmented view switches keep their own style
- [ ] Story bar: shows the same clickable folder breadcrumb as the document and diagram bars, followed by its state badge
- [ ] Browser proof: the walk steps that open a document, a diagram and a story pass, with screenshots of all three bars in light and dark

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)
