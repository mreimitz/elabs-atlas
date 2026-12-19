---
type: "Research Output"
title: "Design system conformance: prototypes and token sheet"
description: "Before and after of Home, the diagram viewer and a document, plus the proposed type scale, colour roles with measured contrast, selected looks, layers and avatar sizes."
tags: ["research", "output", "RS-48"]
timestamp: "2026-12-19T12:30:00Z"
status: "review"
---

# Design system conformance: prototypes and token sheet

**Status: a proposal.** Pictures, not code. Nothing here changes a current contract until a roadmap item does. The editable source of every picture is the Design canvas `https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC` (private Design canvas, owner only); the JPEGs in `prototypes/` are its exports at 1008 px width, taken 2026-12-19. Finding numbers (`U-`, `R`) refer to `docs/findings/2026-12-19-ui-audit-live.md`.

The visual system the other three topics build on: sizes, colours, selection and layering, measured.

## House rules every picture follows

- Menu and toolbar actions are icons; the label and shortcut appear in a tooltip and are the button's accessible name. A text button is used only for the one primary next step, in lime.
- Every user card, byline, owner line, lock, history entry, comment, review card and people row shows the person's avatar (photo, or initials on a colour from the name).
- One lime primary per surface; no status shown twice; brand-ui components and theme tokens only; generic names; everything a user can do stays doable over MCP.

## Before and after

Left: production on 2026-12-19. Right: the proposal with every finding applied.

| Screen | Before | After | Findings it answers |
| --- | --- | --- | --- |
| Home | ![before](prototypes/before-home.jpg) | ![after](prototypes/after-home.jpg) | R1, R2, R3, U-03 to U-24 |
| Diagram viewer | ![before](prototypes/before-diagram.jpg) | ![after](prototypes/after-diagram.jpg) | R3, R4, R10, U-38 to U-47 |
| Document, Pages view | ![before](prototypes/before-document.jpg) | ![after](prototypes/after-document.jpg) | R1, R6, U-52 to U-57 |

## Specs for builders

### Type, colour roles, layers and avatars

![Type, colour roles, layers and avatars](prototypes/spec-tokens.jpg)

Type scale of six sizes and three weights (display 36/44, title-1 28/36, title-2 20/28, title-3 16/24, body 14/20, meta 12/16, document body 16/26); density never changes font size. Colour roles with contrast measured on their background: muted text #5f646a 6.0:1, sidebar muted #a3a9b1 on #272e38 5.8:1, ink on lime 11.1:1, selected or focus ring #4f5a00 7.5:1. One selected look per control family. Layers 0, 10, 30, 40, 50, 60. Avatar sizes by use: 16 inline mention, 20 byline and lock, 24 comment and list row, 32 people table, 40 profile card, 64 profile page.

## Rules the builder checks against

- Lime is a fill for the one primary action, never a state colour; state uses #4f5a00 (rings, bars, switch tracks).
- Every text pair meets 4.5:1; icons and graphics meet 3:1.
- Icon buttons: 16 px glyph, 32 px target, tooltip after 500 ms with label and shortcut.
- No component sets its own z-index outside the six layers.

## References

Product patterns that informed these pictures are summarised in [the reference note](../sources/2026-12-19-reference-patterns.md).

# Citations

- `docs/findings/2026-12-19-ui-audit-live.md` (this repository)
- Design canvas: https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC (export of 2026-12-19)
