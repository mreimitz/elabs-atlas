---
type: "Roadmap Item"
title: "Present mode as cinema"
description: "Presenting dims the chrome to one top strip (title, step rail, exit), gives the story caption a large-type card with the step number as a display numeral, a segmented progress rail across the top, a soft inset vignette on the canvas, and keyboard hints that show once; the published viewer keeps parity."
tags: ["roadmap", "DG-87", "ui", "P1"]
timestamp: "2026-12-07T09:37:14Z"
status: "done"
depends_on: ["DG-86", "DG-31"]
effort: "S (half a day)"
mcp: "n/a: reverted by the owner on 2026-10-07, no hosted capability"
priority: "P1"
source: "docs/findings/2026-10-03-ui-concept-drafting-table.md"
track: "experience"
---

# Present mode as cinema

## Goal

Presenting dims the chrome to one top strip (title, step rail, exit), gives the story caption a large-type card with the step number as a display numeral, a segmented progress rail across the top, a soft inset vignette on the canvas, and keyboard hints that show once; the published viewer keeps parity.

## Why it matters

Present mode today is the editing canvas minus the toolbar: a plain white caption card, a thin progress line and no sense of occasion. Fourth slice of the drafting-table UI concept in the finding (in the source repository).

## Boundary

- `src/interaction/canvas-overlays.tsx`: the presentation strip gains a step rail (`Meter segments`, "n/m") before the pause and Exit controls; labels unchanged ("Exit presentation").
- `src/story/story-bar.tsx`: while presenting the bar is wider (40 rem), the caption carries the step number as a display numeral and the title at `Heading size="title"` with body-size prose, and the controls row shows the ← → Esc keys; the caption → progress → controls anatomy, "Step n of m", "Present story" and the "Step progress" slider stay.
- `src/story/use-story-room.ts`: the room cap follows the presenting width.
- `src/panes/canvas-pane.tsx` + `src/index.css`: `data-presenting` on the lens root; a static inset vignette on each pane's `.react-flow` between the renderer and the panels (outside every export, identical in the viewer).
- Out of scope: a dedicated viewer header, autoplay changes, the legend (it stays where the room logic expects it).

## Acceptance

- The strip stays at most 24 px from the top-right; caption above progress above controls; the pinned labels and roles are unchanged.
- The bar is 640 px wide at 1440 while presenting; the numeral, title and key hints render; the rail shows one cell per step with the current step filled.
- Exports taken while presenting carry no vignette; both themes at 1440 and 1024; `pnpm check`, `pnpm format:check`, `pnpm planning:check`, `pnpm lint:claude` green.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `claude/practical-galileo-9knw8q`, with DG-84 to DG-86).
- [x] Verify the acceptance criteria (evidence appended to the finding). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research; the design input is the finding above.
