---
type: "Roadmap Item"
title: "Document comment marks in every view"
description: "Document comments draw their marks and chips in the paged view, presentation mode, the edit-mode result-only layout and the source editor's split view, as they do in the visual editor and the read view."
tags: ["roadmap", "DG-271"]
timestamp: "2026-11-05T13:18:07Z"
status: "done"
---

# Document comment marks in every view

## Goal

Document comments draw their marks and chips in the paged view, presentation mode, the edit-mode result-only layout and the source editor's split view, as they do in the visual editor and the read view.

## Why it matters

Document comments show today only in the visual editor, the read view and the split view's result; in the other views a reader or editor sees no marks. The owner deferred these views from document comments on 2026-10-27.

## Milestones

- [x] Marks and chips in the paged view and presentation mode.
- [x] Marks and chips in the edit-mode result-only layout and the source editor's split view.
- [x] Browser proof in each view, light and dark.

## Decisions

- Supervisor 2026-11-02: when the paged view or a presentation lays pages side by side there is no room right of the text, so only the marks are drawn (no chips); a mark still opens its thread. The default stands until the owner overrules it.
- Supervisor 2026-11-02: presentation mode is read-only (as DG-218); a mark opens the thread in the comments reader, Escape closes it and keeps presenting.
- Supervisor 2026-11-02 (taken in the owner's place): while a presentation's comments reader is open, the chips give way to it and the marks stay; the chips return when it closes.
- Lands after DG-268; the chart value's thread is re-proven on DG-268's chart anchor after the rebase, before the item is retired.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
