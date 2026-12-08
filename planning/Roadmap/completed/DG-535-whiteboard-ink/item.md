---
type: "Roadmap Item"
title: "Whiteboard ink and Smart assist"
description: "Authors draw on a board with pen and brushes, stroke width and theme colors, erase whole strokes, and use Smart assist to fit supported lines and shapes while the raw stroke stays recoverable, with stylus and pointer input on desktop and tablet."
tags: ["roadmap", "DG-535"]
timestamp: "2026-12-08T03:03:15Z"
status: "done"
depends_on: ["DG-534"]
mcp: "in-item"
---

# Whiteboard ink and Smart assist

## Goal

Authors draw on a board with pen and brushes, stroke width and theme colors, erase whole strokes, and use Smart assist to fit supported lines and shapes while the raw stroke stays recoverable, with stylus and pointer input on desktop and tablet.

## Why it matters

Basic pen support is an approved first-release capability, and tablet editing is only credible with ink that keeps up with the stylus.

## Milestones

- [x] Pen and brushes with width and theme color roles that hold in Light and Dark
- [x] Whole-stroke erase by gesture and by selection
- [x] Smart assist fits supported lines and shapes with a preview and keeps the raw stroke recoverable
- [x] Mouse on desktop meets the frame-interval targets set by the study; the stylus on a physical tablet is measured in the owner's device session ([DG-456](/Roadmap/DG-456-pilot-acceptance/item.md))
- [x] MCP: stroke data with brush, width, color and optional pressure; the same Smart assist fit; erase by ID or evaluated selection
- [x] Craft review: a named reviewer checks stroke quality, the ink bar and the Smart assist preview against the mock in Light and Dark before READY; the feel of a real pen is judged in the owner's device session (DG-456)

## Scope

- Pen and brushes, stroke width, theme color roles, whole-stroke erase, Smart assist shape and line fitting with recoverable raw stroke, stylus pressure where available; MCP stroke operations.
- Stroke storage: points in board units with at most two decimals and optional pressure, simplified on pen-up so that a stroke holds at most 2,000 points (proposal); the smoothing that draws the stroke is a pure function of the stored points, brush and width, so every renderer and export draws the same outline.
- Keyboard: drawing freehand is a pointer action. A keyboard-only author can select, restyle, move, convert (Smart assist on an existing stroke) and delete strokes, and has shapes and connectors for new marks. This limit is stated in the keyboard help, not hidden.

## Dependencies

- [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md)

## Affected interfaces

Read on 2026-12-05.

- **No ink code to extend.** No freehand or ink library is installed. The nearest code is the feedback pen in `src/feedback/marks.ts` with `src/feedback/feedback-overlay.tsx` (screen-space, not stored in an asset) and the seeded sketch maths in `src/comments/marks/rough.ts`. The ink layer is new, in `src/whiteboard/ink/`, on the foundation chosen by [DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md); the feedback pen is not changed and `feedbackCaptureWalk` must stay green.
- **Fitting:** pure fitting in `src/spec/whiteboard-assist.mjs` (line, arrow, rectangle, ellipse, triangle, diamond), shared with the MCP server like the snap resolver of [DG-545](/Roadmap/completed/DG-545-whiteboard-precision-line-styles/item.md).
- **Dialect:** the `ink` object type and its limits in the whiteboard validator (`src/spec/`, DG-533).
- **Colors:** color roles from `src/themes/drawing-palette.mjs`; six roles in the ink bar.
- **Walk input:** the walk has touch contexts but no stylus emulation. This item adds a helper that dispatches pointer events with `pointerType: "pen"` and a pressure ramp; it proves the code path, not the feel. The feel is the tablet run.
- **MCP:** operations in `server/managed/mcp/whiteboard-tools.mjs`.
- **Tests to add:** `scripts/tests/whiteboard-ink.test.mjs`, `whiteboard-assist.test.mjs` with recorded strokes in `scripts/tests/fixtures/whiteboards/strokes-v1.json`, walk step `whiteboardInkWalk`.

## Ownership

experience-engineer; platform-engineer for MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Pen, brushes, width, theme colors and Smart assist are in the first release (owner 2026-12-05).

## Proposed defaults

- Whole-stroke erasing only in the first release; partial erase is a later candidate.
- Brushes: Fine pen, Marker, Highlighter (translucent, drawn under text). Widths 1, 3, 6, 12.
- Smart assist is off by default per board session and remembered per person.
- A fit is offered only when the fit error is under 6% of the stroke's bounding diagonal.
- Point cap 2,000 per stroke after simplification; 300 strokes per board.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| I1 | `strokes-v1.json` (20 generated strokes: 5 lines, 3 arrows, 4 rectangles, 3 ellipses, 5 scribbles) | n/a | Fit each | The 15 shapes fit to their expected type and box within 1 unit; the 5 scribbles are not fitted; the same input gives the same output on every run | Unit `whiteboard-assist.test.mjs`; all 20 also drawn with the browser's mouse in `whiteboardInkWalk` |
| I2 | same | n/a | Simplify and render each stroke twice | At most 2,000 points; outline path identical in both renders | Unit `whiteboard-ink.test.mjs` |
| I3 | `wb-small`, Light then Dark | Author, mouse | Draw with each brush, change width and color, erase by eraser drag and by select then Delete, undo each | Each undo restores the previous source exactly; stroke colors resolve to the theme role in both themes | Walk `whiteboardInkWalk` |
| I4 | `wb-small` | Author, synthetic pen events with pressure 0.2 to 0.9 | Draw one stroke; touch the canvas with a finger while the pen is down | Stored stroke carries pressure; the finger contact adds nothing and does not pan | Walk |
| I5 | `wb-small` | Author | Smart assist on: draw a rough rectangle, hold, release; then "Keep my stroke" | The preview chip shows before release; release stores a shape; one undo returns the raw stroke; "Keep my stroke" stores the stroke instead | Walk |
| I6 | `wb-small` | Author, keyboard only | Select a stroke, change color and width, convert with Smart assist, delete | Each works without a pointer | Walk |
| I7 | `wb-small` | Reader; Reader's key | Open the board; force an `ink` write with the API and with MCP | No ink bar; both writes refused; nothing stored | Walk, DB suite `managed-whiteboard`, `managed-mcp` |
| I8 ◆ | `wb-small` | Author | Draw three strokes while the save POST is held, then lose the acknowledgement (as E9 of DG-534) | Three strokes after reload, not six and not zero | Walk |
| I9 ◆ | `wb-small` | Author in two pages | Page 2 saves; page 1 draws | Conflict banner of DG-534; "Keep mine" keeps the stroke once | Walk |
| I10 | `wb-small` | Author's key | `ink` with points, brush, width, color, pressure; `ink` with `assist: true`; `erase` by IDs and by rectangle | Stored objects byte-equal to the browser's for the same points; the fitted shape equals I1's | `managed-mcp.test.mjs` parity, DB suite |
| I11 | a stroke of 2,001 points; a 301st stroke | Author's key | `validate`, then `write` | Typed capacity diagnostic; nothing stored | Unit and DB suite |
| I12 | `wb-representative` | Author, desktop, mouse | 5 scripted strokes of 2 s each | Frame-interval and ink-latency thresholds of DG-532 met | `scripts/tests/whiteboard-timing.mjs` |
| I13 | `wb-representative` | Author on the named tablet with its pen | 10 strokes, 10 erases, palm resting | Camera count within the stylus target; no stray marks | Owner device session, recorded in a finding; moved to DG-456 |

The fixture contains generated strokes, not strokes recorded from a hand: I1 is met for the generated set. Strokes drawn by a hand are checked in the owner's device session (DG-456), together with I13.

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- Revocation while drawing is the save path of DG-534 (E10): strokes stay on screen and in the downloaded copy.
- Phone: readers see strokes; no ink tools exist on a phone (checked in I7's reader part at 390×844).

Proof needed: unit (fit, simplification), walk step `whiteboardInkWalk`, DB and MCP parity, timing script, tablet run (owner device).

## MCP slice

- **Operations added to `whiteboard write`:** `ink` (`points`: array of `[x, y]` or `[x, y, pressure]`, at most 2,000; `brush`; `width`; `color` role; optional `assist: true`), `erase` (`ids`, or `rect` with `mode`). `validate` with `assist: true` answers the fitted shape or "no fit" without storing.
- **Docs rows:** operation table and limits in `docs/managed-mcp.md`, regenerated.
- **Versions:** MCP contract next minor at landing.
- **Budget:** nothing in the default list; about 1,200 bytes in the `whiteboards` group.

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

**Tools and keys:** D selects the pen (P is the shell's Present), Shift+D cycles brushes, X selects the eraser, 1 to 4 pick a width, Escape returns to Select. While the pen is active, a mouse or pen drag draws; two-finger touch still pans and zooms; one-finger touch draws only when no pen has been seen in this session.

**Ink bar** (mock: ink-line-preview): a floating bar under the tool row with "Brush" (select: Fine pen, Marker, Highlighter), "Width" (stepper), six color swatches (role names as tooltips; the selected swatch has a 2 px ring), and the checkbox "Smart assist". The bar appears over `--t-fast` when the pen is chosen and leaves with it.

**Drawing feedback**

- The line starts under the pointer in the frame of the first move; no smoothing delay is visible (the tail is predicted and corrected on pen-up).
- Pen-up: the stroke settles to its stored outline with no animation.
- Eraser: strokes under the eraser dim to 40% while the gesture runs and disappear on release; Escape during the gesture restores them.
- Hover with a pen in range shows a dot of the brush width and color.

**Smart assist**

- While the pointer rests for 400 ms at the end of a stroke, a fitted outline appears over the raw stroke in the accent color and a chip at the bottom left reads "Line preview · release to accept" (or "Shape preview · release to accept").
- Release accepts; moving on more than 8 px dismisses the preview and keeps drawing.
- After an accepted fit a toast offers "Keep my stroke" for 5 seconds; Mod+Z does the same.
- No fit: nothing appears; there is no error.

**States:** read-only has no pen; while a save is failing strokes stay local and the DG-534 banner shows; a stroke over the point cap is ended at the cap with the status line "This stroke is at its maximum length."; at 300 strokes the pen is disabled with the tooltip "This whiteboard has the maximum number of strokes."

**Exact wording:** "Brush", "Width", "Smart assist", "Line preview · release to accept", "Shape preview · release to accept", "Keep my stroke", "This stroke is at its maximum length.", "This whiteboard has the maximum number of strokes."

## Visual states

- Ink bar and line preview (mock: ink-line-preview): Brush "Fine pen", Width 3, six swatches, "Smart assist" ticked; chip "Line preview · release to accept" at the bottom left; the fitted line over the rough stroke.
- Eraser dimming, the pen hover dot and the "Keep my stroke" toast have no mock; the descriptions above are the specification.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [editor launch acceptance](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-editor-acceptance.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
