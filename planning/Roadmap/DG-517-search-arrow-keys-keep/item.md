---
type: "Roadmap Item"
title: "Search: arrow keys keep the selected row in view"
description: "In the search window, moving the selection with ArrowUp, ArrowDown, Home or End scrolls the result list so the selected row stays fully visible."
tags: ["roadmap", "DG-517"]
timestamp: "2026-12-01T20:23:22Z"
status: "planned"
mcp: "n/a: browser keyboard behaviour only, no hosted capability"
---

# Search: arrow keys keep the selected row in view

## Goal

In the search window, moving the selection with ArrowUp, ArrowDown, Home or End scrolls the result list so the selected row stays fully visible.

## Why it matters

Today ArrowDown moves the selection below the visible part of the list without scrolling (defect from DG-482, found in the DG-484 review), so keyboard and screen reader users lose the selected row.

## Milestones

- [ ] A unit test mounts the search window with more rows than fit and fails while ArrowDown leaves the selected row outside the list's visible area; it passes once the list scrolls the row into view (nearest edge, no smooth scroll)
- [ ] A walk step presses ArrowDown past the last visible row and asserts the selected row is inside the list's visible bounds, light and dark
- [ ] Pointer hover and the existing scroll position kept by Open tab (DG-484) are unchanged

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
