---
type: "Research Output"
title: "Editor shell: prototypes and header spec"
description: "Before and after pictures of the diagram, document, chart-block and story editors, plus the editor header in every state with its measurements."
tags: ["research", "output", "RS-46"]
timestamp: "2026-12-19T12:30:00Z"
status: "review"
---

# Editor shell: prototypes and header spec

**Status: a proposal.** Pictures, not code. Nothing here changes a current contract until a roadmap item does. The editable source of every picture is the Design canvas `https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC` (private Design canvas, owner only); the JPEGs in `prototypes/` are its exports at 1008 px width, taken 2026-12-19. Finding numbers (`U-`, `R`) refer to `docs/findings/2026-12-19-ui-audit-live.md`.

One header and one problems model for all nine editors. The four editors shown are the ones the audit walked live; the others inherit the same frame.

## House rules every picture follows

- Menu and toolbar actions are icons; the label and shortcut appear in a tooltip and are the button's accessible name. A text button is used only for the one primary next step, in lime.
- Every user card, byline, owner line, lock, history entry, comment, review card and people row shows the person's avatar (photo, or initials on a colour from the name).
- One lime primary per surface; no status shown twice; brand-ui components and theme tokens only; generic names; everything a user can do stays doable over MCP.

## Before and after

Left: production on 2026-12-19. Right: the proposal with every finding applied.

| Screen | Before | After | Findings it answers |
| --- | --- | --- | --- |
| Diagram editor | ![before](prototypes/before-diagram-editor.jpg) | ![after](prototypes/after-diagram-editor.jpg) | R8, R12, U-85 to U-96 |
| Document editor and slash menu | ![before](prototypes/before-document-editor.jpg) | ![after](prototypes/after-document-editor.jpg) | R8, U-97 to U-106 |
| Chart block in a document | ![before](prototypes/before-doc-chart.jpg) | ![after](prototypes/after-doc-chart.jpg) | R10, U-113 to U-116 |
| Story editor | ![before](prototypes/before-story-editor.jpg) | ![after](prototypes/after-story-editor.jpg) | R8, R12, U-107 to U-112 |

## Specs for builders

### Editor header in every state

![Editor header in every state](prototypes/spec-editor-header.jpg)

Seven states one above the other (editing and saved, saving, saved but not valid, offline, unpublished changes, someone else editing, viewing) with the anatomy and its measurements: height 48, title 16/600, breadcrumb 13/400 muted, state chip 12/500, lock as avatar 20 plus text 12/400, icon buttons 32 with tooltips, Done or Edit as the one lime action. The canvas below never moves when the state changes.

## Rules the builder checks against

- Save status: *Saved hh:mm* (muted, no toast); *Saving…* only after 400 ms; *Saved as draft · not valid* never blocks saving; *Offline · n changes waiting* keeps Done enabled.
- Published and unpublished changes are one chip (*Published v3 · changes not published*), never two.
- Someone else editing: their avatar and name, read only, one action *Ask to edit*.
- Undo and Redo are icon buttons with ⌘Z / ⌘⇧Z in the tooltip; a drag or an inline edit is one undo step.
- The problems chip opens the list by click or ⌥P; each problem jumps to its source.

## References

Product patterns that informed these pictures are summarised in [the reference note](../sources/2026-12-19-reference-patterns.md).

# Citations

- `docs/findings/2026-12-19-ui-audit-live.md` (this repository)
- Design canvas: https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC (export of 2026-12-19)
