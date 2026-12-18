---
type: "Roadmap Item"
title: "Whiteboard layout containers"
description: "Authors add Grid, Bento, Card and Card grid layouts, place text, notes, images and asset tiles in their cells, and move or resize a layout as a unit; one cell-geometry model serves the editor, connectors, rendering and Story focus."
tags: ["roadmap", "DG-538"]
timestamp: "2026-12-18T07:30:37Z"
status: "done"
depends_on: ["DG-534"]
mcp: "in-item"
---

# Whiteboard layout containers

## Goal

Authors add Grid, Bento, Card and Card grid layouts, place text, notes, images and asset tiles in their cells, and move or resize a layout as a unit; one cell-geometry model serves the editor, connectors, rendering and Story focus.

## Why it matters

Layouts turn a loose board into a readable review artifact. A single geometry model prevents the editor, connector endpoints and Story camera from disagreeing about where a cell is.

## Milestones

- [x] Grid, Bento, Card and Card grid presets with board-space tracks, spans and stable cell IDs stored in the revision
- [x] Content placement into cells; move and resize the layout as a unit; cells reflow by the authored tracks
- [x] One cell-bounds calculation shared by hit testing, connector endpoints, rendering and focus, proven by a test that compares all four
- [x] Card look built from the color, radius and shadow tokens the workspace cards use (`CoverCard` has no form for a fixed box); document gallery and cover grid behavior unchanged
- [x] MCP: create and edit layouts, place into a cell ID, read cell geometry
- [x] MCP: `place` of an Atlas asset accepts `cell` (`{layoutId, cellId}`) beside `box` and `at`, with the access and version rules of DG-537 (moved from DG-537 on 2026-12-07)
- [x] Craft review: a named reviewer checks each preset, cell selection and track handles against the mock in Light and Dark before READY

## Scope

- Grid, Bento, Card and Card grid layouts with stable cell IDs, tracks and spans; cell content; move and resize as a unit; one cell-bounds model for hit testing, connectors, rendering and focus; MCP layout operations.

## Dependencies

- [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md)

## Affected interfaces

Read on 2026-12-05.

- **Geometry:** a new pure module `src/whiteboard/layout-cells.ts` (tracks, spans, gap, cell bounds), shared with the server for MCP and with the Story adapter of [DG-539](/Roadmap/completed/DG-539-whiteboard-walkthrough-story/item.md) for focus.
- **Existing grids are not the mechanism.** `BentoGrid` in `src/managed/blocks/gallery-block.tsx` and the cover grid in `src/home/landing-parts.tsx` (`CoverCard`, `COVER_GRID_CLASS`) are responsive CSS grids that size themselves to the page; a board layout has authored tracks in board units. What can be shared is the card's look (surface, radius, title bar), extracted only if `CoverCard` can take a fixed box without a responsive branch; otherwise the board draws its own card from the same tokens. `documentGalleriesWalk`, `assetCoverWalk` and the home walks must stay green.
- **Dialect:** layout and cell rules in the whiteboard validator (`src/spec/`, DG-533): capacity 20 layouts, 48 cells each.
- **Connectors:** a connector end may bind to a cell ID; the binding code of DG-534 asks this module for the cell's box.
- **MCP:** `layout` operations in `server/managed/mcp/whiteboard-tools.mjs`.
- **Tests to add:** `scripts/tests/whiteboard-layout-cells.test.mjs`, walk step `whiteboardLayoutWalk`.

## Ownership

experience-engineer; dialect-engineer for layout source rules; platform-engineer for MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Grid, Bento, Card and Card grid use one geometry model across the editor, connectors, rendering and Story (owner 2026-12-05).

## Proposed defaults

- Presets: Grid 3×2 equal tracks; Bento 4 columns with one 2×2 cell and four 1×1; Card one cell with a title bar; Card grid 3 equal cards. Default size 720×480 board units, gap 16.
- A cell holds one content object; dropping a second one swaps or is refused by a visible rule (proposal: refused with a message).
- Resizing a layout scales tracks in proportion; a track has a minimum of 48 units.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| L1 | each preset, plus a layout at negative coordinates and one with a spanned cell | n/a | Compute cell bounds through the four consumers: hit test, connector end, renderer, focus | The four boxes are equal for every cell; a planted 1-unit gap error in one consumer fails ◆ | Unit `whiteboard-layout-cells.test.mjs` |
| L2 | `wb-small`, Light | Author, pointer | Add each preset from the Layout menu; place a text, a sticky, an image and an asset tile into cells; move and resize the layout; reload | Content stays in its cell and follows the layout; cell IDs unchanged after move, resize and reload | Walk `whiteboardLayoutWalk` |
| L3 | `wb-small`, Dark | Author, keyboard only | Add a Bento grid, move between cells with arrows, place a sticky in the focused cell, change the gap in Properties, "Remove layout" | Works without a pointer; removing the layout keeps the content as free objects at the same boxes | Walk |
| L4 | `wb-small` with a connector bound to a cell | Author | Resize the layout; undo | The connector end stays on the cell edge; undo restores every box | Walk and unit |
| L5 | `wb-small` | Author | Drag a track handle below the minimum; drop a second object into a full cell | The track stops at 48 units; the drop is refused with the message and the object returns | Walk |
| L6 | a layout of 49 cells; a 21st layout | Author's key | `validate`, then `write` | Typed capacity diagnostic; nothing stored | Unit and DB suite `managed-whiteboard` |
| L7 | `wb-small` | Author's key; Reader's key | `layout` create with a preset, set tracks, `place` into a `cellId`, `read` with scope layout | Cell geometry equal to L1's expectations and to the browser's for the same inputs; Reader's writes refused | `managed-mcp.test.mjs` parity, DB suite `managed-mcp` |
| L8 ◆ | `wb-small` | Author in two pages; then a lost acknowledgement | Page 2 saves, page 1 adds a layout; separately add a layout with the response aborted | Conflict banner, "Keep mine" stores one layout; after the lost response one layout, not two | Walk |
| L9 | `wb-small` with a Bento grid | Reader; Reader at 390×844 | Open the board | Layout renders with the same cell boxes; no handles; on the phone the layout is readable after fit-to-layout | Walk |
| L10 | existing galleries and cover grids | Author | Run `documentGalleriesWalk` and `assetCoverWalk` | Pass unchanged | Existing walk steps |
| L11 | `wb-representative` plus four layouts | Author | Scripted layout resize | Frame-interval threshold of DG-532 met | `whiteboard-timing.mjs` |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.
- Revocation mid-save is DG-534's E10; this item adds no new write route.

Proof needed: unit (geometry parity, limits), walk step `whiteboardLayoutWalk`, DB and MCP parity, existing gallery walk steps.

## MCP slice

- **Operations added to `whiteboard write`:** `layout` (`preset` or explicit `columns`, `rows`, `gap`, `cells` with `id` and span; `box`), `update` on a layout (`box`, tracks, `gap`), `cell` (`layoutId`, `cellId`, `content`: an object ID or a new object), `remove` (keeps or removes content by `keepContent`).
- **`read`** with `scope: {layout: id}` answers tracks and every cell's ID and box.
- **Docs rows:** operations and limits in `docs/managed-mcp.md`, regenerated.
- **Versions:** MCP contract next minor at landing.
- **Budget:** nothing in the default list; about 1,500 bytes in the `whiteboards` group.

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

**Adding** (mock: layout-presets): the tool row's Layout button opens a menu with "Frame", a separator, then "Grid", "Bento grid", "Card", "Card grid", each with a small thumbnail of its cells. Choosing one arms the tool: a click places the preset at its default size, a drag draws its box. F stays the Frame key; G opens this menu.

**Selecting:** the first click selects the layout (one bounding box, eight handles); a second click or Enter goes into it and selects a cell (2 px accent outline inside the cell); arrow keys move between cells; Escape goes back out to the layout. Tab from a cell goes to its content.

**Editing**

- Track handles: thin bars on the inner track lines, shown only while the layout is selected; hover widens them to 4 px with the resize cursor; dragging resizes the two neighbouring tracks and shows their sizes in a small label; the 48-unit minimum stops the drag.
- Properties (mock: layout-presets): the layout's name ("Bento grid"), X, Y, Width, Height, Gap, the primary "Apply" and "Remove layout". Typed values follow the typed-geometry rules of DG-545 when it has landed.
- Placing content: dragging an object over a cell highlights the cell (accent fill at 12%); release puts it in the cell, fitted to the cell's box minus an 8-unit inset. Dragging content out returns it to the free canvas at the drop point.
- Empty cell: a dotted outline and, on hover, a centred plus that opens the quick menu for that cell.
- A full cell refuses a second object: the cell flashes its outline once over `--t-slow` and the status line says "This cell already has content."
- Moving and resizing the layout moves its content in the same frame; nothing animates.

**States:** read-only shows cells without outlines, handles or plus marks; an empty layout in a read-only board shows nothing but its card surfaces; loading content inside a cell uses the tile states of [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md).

**Touch:** track handles are 44 px targets; cell selection is tap, then tap again.

**Exact wording:** "Grid", "Bento grid", "Card", "Card grid", "Gap", "Apply", "Remove layout", "This cell already has content.", "Remove layout and keep its content?" with "Keep content" and "Remove everything".

## Visual states

- Layout presets (mock: layout-presets): the menu with Frame, then Grid, Bento grid, Card, Card grid; Properties titled "Bento grid" with X, Y, Width, Height, Gap, Apply and "Remove layout".
- Selected cell, track handles, the empty-cell plus and the refused drop have no mock; the descriptions above are the specification.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md)
