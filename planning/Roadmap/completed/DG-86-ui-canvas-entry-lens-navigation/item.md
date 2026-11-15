---
type: "Roadmap Item"
title: "Canvas entry, lens control and navigation"
description: "A diagram assembles itself on open (zones, then nodes, then edges and labels, within 600 ms, silent under reduced motion and never captured by export), the lens control is a labeled segmented switch with a sliding indicator and its key, and the navigation panel is slim and translucent at rest."
tags: ["roadmap", "DG-86", "ui", "P1"]
timestamp: "2026-10-10T11:42:47Z"
status: "done"
depends_on: ["DG-84", "DG-85", "DG-30"]
effort: "S (half a day)"
priority: "P1"
source: "docs/findings/2026-10-03-ui-concept-drafting-table.md"
track: "experience"
---

# Canvas entry, lens control and navigation

## Goal

A diagram assembles itself on open (zones, then nodes, then edges and labels, within 600 ms, silent under reduced motion and never captured by export), the lens control is a labeled segmented switch with a sliding indicator and its key, and the navigation panel is slim and translucent at rest.

## Why it matters

Opening a diagram pops the whole picture in one frame; the lens toggle is two unlabeled icons; the navigation panel is a 200 by 150 opaque block. Third slice of the drafting-table UI concept in the finding (in the source repository).

## Boundary

- `src/motion.ts`: `ENTER` stage delays, the `sweep` budget and `ENTER_TOTAL_MS`.
- `src/panes/canvas-entry.ts`: the entry is a sweep along the diagram's `direction` (left to right for `LR`, top to bottom for `TB`): each node, edge and label gets `--enter-delay` from its position on that axis, read once before the flag raises the animation; zones lead, nodes slide in from upstream.
- `src/panes/canvas-pane.tsx`: the technical pane flags `data-entering` once its first layout is shown, for `ENTER_TOTAL_MS`, never under reduced motion; no entry on a lens switch (the existing crossfade is that moment).
- `src/index.css`: the staged keyframes under `[data-entering="true"]` on node wrappers, edges and the label renderer (never on `[data-lens-pane]`), gated by `data-motion-pref` and the OS preference; the translucent navigation panel.
- `src/io/export.ts`: `canvasDrawn()` also waits for the entry flag to clear, so exports and autosave thumbnails never capture a half-faded picture.
- `src/shell/top-bar.tsx`: the lens `ToggleGroup` gains labels, a sliding indicator and one visible `Kbd` "L"; `src/interaction/interaction-controls.tsx`: Present surfaces its `P`.
- `src/chrome/canvas-navigation.tsx`: a 150 by 96 map and 28 px zoom buttons.
- Edges fade rather than draw (owner decision: dotted, dashed and animated edges already own `stroke-dasharray`/`stroke-dashoffset`).

## Acceptance

- Opening `examples/lakehouse-aws.yaml`: `data-entering` appears on the pane and clears within 700 ms; node delays rise monotonically with `x` (and with `y` on a `TB` diagram); node animations are present with motion allowed and absent under `data-motion-pref="reduced"`.
- An SVG export triggered during the entry contains no node with opacity below 1.
- The lens control shows "Technical" / "Visual" with the indicator following `L`; the navigation panel is at most 160 px wide and translucent at rest.
- Both themes at 1440 and 1024; `pnpm check`, `pnpm format:check`, `pnpm planning:check`, `pnpm lint:claude` green.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `claude/practical-galileo-9knw8q`, with DG-84 and DG-85).
- [x] Verify the acceptance criteria (evidence appended to the finding). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research; the design input is the finding above.
