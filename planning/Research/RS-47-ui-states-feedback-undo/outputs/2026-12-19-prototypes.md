---
type: "Research Output"
title: "UI states, feedback and undo: prototypes and spec"
description: "Before and after of Trash, the state kit in three sizes, the outage banner, the Undo toast and the shared components kit."
tags: ["research", "output", "RS-47"]
timestamp: "2026-12-19T12:30:00Z"
status: "review"
---

# UI states, feedback and undo: prototypes and spec

**Status: a proposal.** Pictures, not code. Nothing here changes a current contract until a roadmap item does. The editable source of every picture is the Design canvas `https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC` (private Design canvas, owner only); the JPEGs in `prototypes/` are its exports at 1008 px width, taken 2026-12-19. Finding numbers (`U-`, `R`) refer to `docs/findings/2026-12-19-ui-audit-live.md`.

One state kit and one undo pattern, so a failed or empty region looks and reads the same everywhere.

## House rules every picture follows

- Menu and toolbar actions are icons; the label and shortcut appear in a tooltip and are the button's accessible name. A text button is used only for the one primary next step, in lime.
- Every user card, byline, owner line, lock, history entry, comment, review card and people row shows the person's avatar (photo, or initials on a colour from the name).
- One lime primary per surface; no status shown twice; brand-ui components and theme tokens only; generic names; everything a user can do stays doable over MCP.

## Before and after

Left: production on 2026-12-19. Right: the proposal with every finding applied.

| Screen | Before | After | Findings it answers |
| --- | --- | --- | --- |
| Trash with Undo and avatars | ![before](prototypes/before-trash.jpg) | ![after](prototypes/after-trash.jpg) | R9, U-71, U-72, U-125 to U-129 |

## Specs for builders

### Error, empty and loading in three sizes

![Error, empty and loading in three sizes](prototypes/spec-states.jpg)

Page, panel and inline sizes for ErrorState, EmptyState and Skeleton or LoadingState; the app-level outage banner; the action toast (width 320 to 420, height 48, radius 6, 14/400, one action, stays 10 s and pauses on hover or focus, bottom left); disabled controls use aria-disabled with the reason in a tooltip; a pending button shows a spinner and a verb in -ing.

### Shared components kit

![Shared components kit](prototypes/shared-components.jpg)

The fifteen shared candidates from the findings (EditorHeader, UndoRedo, ProblemsChip, state kit, Undo toast, AssetActions, Inspector frame, AssetPicker, CommentThread, CanvasViewport, ViewSwitch, PageHeader, HistoryPanel, StatusChip, scrim-safe layer) plus UserChip, each drawn with its states.

## Rules the builder checks against

- One message per failed region; filters and counts above it go grey, never show 0.
- One verb: *Try again*, with the reference code in 12 px under the message.
- Reversible actions run at once and offer Undo; confirm only the irreversible (empty Trash, revoke a key, delete forever).
- Skeletons appear only after 200 ms and have the shape of the content.
- Template fields render as italic muted text with a dashed underline, never as raw syntax.

## References

Product patterns that informed these pictures are summarised in [the reference note](../sources/2026-12-19-reference-patterns.md).

# Citations

- `docs/findings/2026-12-19-ui-audit-live.md` (this repository)
- Design canvas: https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC (export of 2026-12-19)
