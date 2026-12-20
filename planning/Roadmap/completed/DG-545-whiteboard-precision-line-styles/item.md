---
type: "Roadmap Item"
title: "Whiteboard precision, line styles and arrange commands"
description: "Authors place and arrange board objects exactly: grid and object snapping with visible guides, equal gaps, reusable guides, typed position and size, Clean and Sketch line styles with a separate Solid, Dashed and Dotted pattern, and the Add connected item and Tidy selection commands, each with keyboard and pointer paths and one undo step; MCP runs the same geometry code."
tags: ["roadmap", "DG-545"]
timestamp: "2026-12-20T09:52:04Z"
status: "done"
depends_on: ["DG-534"]
mcp: "in-item"
---

# Whiteboard precision, line styles and arrange commands

## Goal

Authors place and arrange board objects exactly: grid and object snapping with visible guides, equal gaps, reusable guides, typed position and size, Clean and Sketch line styles with a separate Solid, Dashed and Dotted pattern, and the Add connected item and Tidy selection commands, each with keyboard and pointer paths and one undo step; MCP runs the same geometry code.

## Why it matters

Placement accuracy is a launch condition, and the object and save core is large enough on its own. Splitting precision and arrange commands out of the canvas core lets ink, media, asset placement and layouts start as soon as the core lands, while this slice proves snapping and tidy on its own fixtures.

## Milestones

- [x] Precision: grid and object snapping, equal gaps, reusable guides, exact size and position in board units; release matches the displayed snap target at 25%, 100% and 400% zoom on both sides of the origin
- [x] Line styles: board default Clean or Sketch and pattern Solid, Dashed or Dotted; objects following the default update when it changes; overrides kept; exact geometry and bindings unchanged
- [x] Add connected item and Tidy selection with preview, keyboard and pointer paths, one undo each
- [x] MCP: arrange, style, connected creation and tidy through whiteboard write, using the same geometry and snapping code as the browser
- [x] Craft review: a named reviewer checks snapping guides, tidy preview and the line style control against the mocks and the written states in Light and Dark before READY

## Scope

- Precision: grid and object snapping (edges, centres, equal gaps), reusable guides, typed position and size in board units, temporary snap bypass, cancellation.
- Line styles: board default Clean or Sketch and pattern Solid, Dashed or Dotted; follower objects update; per-object overrides kept.
- Arrange commands: Add connected item from shape handles or the keyboard, and Tidy selection from the toolbar, menu or keyboard. Each is one undo step.
- MCP operations for all of the above, running the same resolver.
- Not here: objects, selection and saves ([DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md)); layouts and their cells ([DG-538](/Roadmap/completed/DG-538-whiteboard-layouts/item.md)); ink ([DG-535](/Roadmap/completed/DG-535-whiteboard-ink/item.md)).

## Dependencies

- [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md): the objects, selection and undo this slice arranges.
- Not a dependency of [DG-535](/Roadmap/completed/DG-535-whiteboard-ink/item.md), [DG-536](/Roadmap/completed/DG-536-whiteboard-media-clipboard-quick-actions/item.md), [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md) or [DG-538](/Roadmap/completed/DG-538-whiteboard-layouts/item.md): they need objects and saves, not snapping. An item that lands after this one uses the resolver for its own objects; one that lands before adds its objects to the resolver's candidate set in this item.
- [DG-544](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md) depends on this item.

## Affected interfaces

Read on 2026-12-05.

- **Snap resolver:** a new pure module `src/whiteboard/snap.ts`. The only snapping in Atlas is `src/story/slide-snap.ts` (slides, 8 px, screen space) with its guide drawing in `src/story-editor/snap-lines.tsx`; the diagram canvas has none. The resolver reuses the candidate-and-threshold idea but works in board units and takes the zoom as an argument so that the threshold is constant on screen. `slide-snap.ts` and its tests stay unchanged; the slide editor must keep passing `slideEditorWalk`.
- **Sketch rendering:** `src/comments/marks/rough.ts` (own seeded line maths: `seedOf`, `line`, `rectPath`, `circlePath`, `arrowPath`; also used by `src/feedback/marks.ts`). Sketch style calls it with a seed derived from the object ID so a stroke looks the same on every render and in every export. Its two callers keep their output; `diagramCommentMarksWalk` and `feedbackWalk` must stay green.
- **Board settings:** the line style control lives in the board's Properties panel when nothing is selected, and in the floating selection bar for overrides.
- **Shortcuts:** additions to the board key hook of DG-534; `docs/keyboard.md` rows.
- **MCP:** `server/managed/mcp/whiteboard-tools.mjs` operations; the resolver is imported from the shared spec build so browser and server run one implementation (the way `src/spec` code is shared today).
- **Tests to add:** `scripts/tests/whiteboard-snap.test.mjs`, `whiteboard-tidy.test.mjs`, walk step `whiteboardPrecisionWalk`.

## Ownership

experience-engineer for the editor; platform-engineer for the MCP operations; a named craft reviewer (not the builder) for the last milestone.

## Settled decisions

- Clean and Sketch line styles with Solid, Dashed and Dotted as a separate pattern; changing the board default updates followers, overrides are kept (owner 2026-12-05).
- Add connected item and Tidy selection are part of the first release (owner).
- Sketch never changes exact geometry, bindings or hit areas (RS-40 line styles output, owner approval recorded there).

## Proposed defaults

- Snap threshold 8 screen pixels at every zoom; grid step 8 board units; equal-gap detection among at most 50 nearest candidates.
- Tidy layouts: Row, Column, Grid; default gap 16 units.
- Add connected item places the new object 48 units from the source in the direction of the pressed arrow, same type and size as the source.
- Board default line style Clean, pattern Solid.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| P1 | synthetic candidate sets in the test file | n/a | Resolve a drag near two adjacent candidates, at a tie, across the origin, with the bypass key | The documented winner (nearest, then edge before centre, then lower ID); bypass returns the raw position | Unit `whiteboard-snap.test.mjs` |
| P2 ◆ | `wb-small` | Author, pointer | Drag to an edge, a centre and an equal-gap target at 25%, 100% and 400% zoom, at x<0 and x>0 | The released box equals the guide's coordinates exactly (difference 0 board units); a planted 1-unit offset in the resolver fails this line | Walk `whiteboardPrecisionWalk` |
| P3 | `wb-small` | Author, keyboard only | Type X, Y, width and height in Properties; then move by arrows | Stored geometry equals the typed numbers; pointer and typed paths give byte-equal sources for the same target | Walk |
| P4 | `wb-small` | Author | Drag a reusable guide from the ruler edge, snap two objects to it, delete the guide | Objects keep their positions; guide list in Properties updates | Walk |
| P5 | `wb-small` with 3 followers and 2 overrides | Author, Light then Dark | Change the board default from Clean to Sketch and the pattern to Dashed | Followers change, overrides do not; every box and binding is byte-equal before and after except the two style keys | Unit and walk; one screenshot pair per theme kept as evidence |
| P6 | same | Author | Render the same Sketch object twice and export it | Path data identical in both renders (seeded by ID) | Unit |
| P7 | `wb-small` | Author, keyboard; then pointer | Add connected item from a selected shape | A new object and a bound connector exist; the caret is in the new label; one undo removes both | Walk |
| P8 | `wb-small` with one locked object in the selection | Author | Tidy selection: open preview, change layout and gap, Apply; undo | Ghosts show the final boxes; applied boxes equal the preview; the locked object did not move and the status line says so; one undo restores every box | Unit `whiteboard-tidy.test.mjs` and walk |
| P9 | `wb-small` | Author's key | `whiteboard write` with `tidy`, `connected`, `style`, `arrange`; `validate` with `tidy` | Stored geometry equals the browser result of P7 and P8 on the same fixture; validate answers the same boxes and stores nothing | `managed-mcp.test.mjs` parity test, DB suite `managed-mcp` |
| P10 | `wb-small` | Reader; Reader's key | Open the board; call the P9 operations | No snapping guides, no Tidy, no style control; every write refused, nothing stored | Walk and DB suite |
| P11 ◆ | `wb-small` | Author in two pages | Page 2 saves; page 1 applies Tidy | The DG-534 conflict banner; "Keep mine" stores the tidy once; no object is duplicated | Walk |
| P12 ◆ | `wb-small` | Author's key | `tidy` repeated after a dropped response with the same retry key | One revision; boxes as in P8 | DB suite |
| P13 | `wb-representative` | Author | Scripted drag with snapping on among 100 objects | Frame-interval threshold of DG-532 met with guides visible | `scripts/tests/whiteboard-timing.mjs` |
| P14 | `wb-small` | Author, reduced motion | Tidy Apply | Objects jump to their boxes with no transition | Walk |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- Revocation in the middle of a tidy or style write is the save path of DG-534 (E10) and is not repeated here; P10 proves the refusal on this item's own operations.
- Phone: no phone surface.

Proof needed: unit (resolver, tidy, seeded sketch), walk step `whiteboardPrecisionWalk`, DB and MCP parity, timing script.

## MCP slice

- **Operations added to `whiteboard write`:** `arrange` (`ids`, `align`: left, centre, right, top, middle, bottom; or `distribute`: horizontal, vertical), `tidy` (`ids`, `layout`: row, column, grid; `gap`; optional `columns`), `connected` (`from`, `direction`, optional `text`, optional shape `type`), `style` (`ids` or `board: true`, `line`: clean or sketch, `pattern`: solid, dashed or dotted, `follow: true` to drop overrides), `guide` (`action: add`, `axis`, `at`; `action: remove`, `id` from `read`). The existing `arrange` operation with `to` still orders layers.
- **`validate`** accepts the same operations and answers the resulting boxes without storing, so an assistant can preview a tidy as a person does.
- **Docs rows:** operation table and one worked example ("tidy a selection, then connect a new item") in `docs/managed-mcp.md`, regenerated.
- **Versions:** MCP contract next minor at landing.
- **Budget:** nothing in the default list; about 2,000 bytes in the `whiteboards` group.

## Interaction specification

Tokens and components as in [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md).

**Snapping and guides**

- A guide is a 1 px line in the accent color across the two objects it relates, extended 8 px beyond each; an equal-gap match shows the two gaps as bracket marks with the gap value ("16") between them; a centre match shows a short cross at the centre.
- Guides appear in the frame in which the object snaps and vanish in the frame it leaves; no fade. At most two guides per axis show at once (the winning one and an equal-gap one).
- The object jumps to the target when within the threshold and follows the pointer again beyond it; there is no magnetic easing.
- Bypass: holding Alt (pointer) or toggling "Snap" in the zoom control (touch) disables snapping for the gesture; the status chip reads "Snapping off".
- Escape cancels the drag and restores the start box.
- Reusable guides: dragged from the top or left edge of the canvas; shown as a 1 px dashed line in the muted color; selected guide in the accent color; listed in Properties.
- Typed geometry: Properties shows X, Y, Width and Height in board units in right-aligned tabular numbers. Enter or leaving the field commits a valid edit. Escape reverts. Arrow up and down change the value by 1 (Shift by 8). The minimum and aspect lock are the same as for a drag. An invalid entry keeps the old value and shows "Enter a number." under the field.

**Line style control**

- Board settings (nothing selected): a segmented control "Line style" with Clean and Sketch, and a second "Pattern" with Solid, Dashed and Dotted, each segment drawn as a short sample line in its own style. No mock exists; the segmented control is the brand-ui one used in the lens switch.
- Selection bar: the same two controls plus "Follow board" (shown when the object overrides the default).
- The selection's "Line style…" context menu entry opens the same controls for keyboard users.
- Changing a default re-renders followers in the same frame; no cross-fade.

**Add connected item**

- Pointer: four small plus buttons appear outside a selected shape's sides on hover or keyboard focus. Their targets clear the resize handles at every zoom, including on touch. Click adds in that direction. Keyboard: Alt+Shift+arrow.
- The new shape inherits the source's explicit line and pattern choices. The connector follows the board.
- The new object appears with the caret in its label; typing replaces the placeholder "Label"; Escape keeps the empty object selected; a second Escape leaves it.

**Tidy selection** (mock: tidy-preview)

- Entry: "Tidy selection" in the floating selection bar (two or more eligible objects), in the context menu, and Alt+Shift+T.
- A popover titled "Tidy selection" with "Layout" (Row, Column, Grid), "Gap" (number, default 16), Cancel and the primary "Apply". While it is open, ghost outlines (1 px dashed accent, 40% fill) show each object's final box and update on every change of layout or gap.
- Focus goes to Layout. Tab order is Layout, Gap, Cancel, Apply. Enter on Layout opens its choices. Enter in Gap or on Apply commits. Escape cancels and removes the ghosts.
- Apply moves objects over `--t-base` with `--ease-standard` (instant under reduced motion) and is one undo step.
- States: fewer than two eligible objects disables the entry with the tooltip "Select two or more items to tidy."; locked objects stay and the status line says "{n} locked items were not moved."

**Exact wording**

- "Snapping off"
- "Enter a number."
- "Follow board"
- "Select two or more items to tidy."
- "Tidy selection", "Layout", "Gap", "Cancel", "Apply"

**Touch and stylus:** snapping works for touch drags with the same screen threshold; plus handles are 44 px targets on touch; the Tidy popover becomes a bottom sheet under 600 px width (tablet portrait split view).

## Visual states

- Tidy preview (mock: tidy-preview): floating bar "Tidy selection | Group" above the selection; popover with Layout "Row", Gap 16, Cancel and the green Apply; ghosts at the final positions.
- Snapping guides, equal-gap marks, reusable guides and the line style control have no mock; the descriptions above are the specification and the craft reviewer checks the build against them in Light and Dark.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [media and precision](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-media-and-precision.md), [line styles](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-line-styles.md), [MCP](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md), [editor launch acceptance](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-editor-acceptance.md)
