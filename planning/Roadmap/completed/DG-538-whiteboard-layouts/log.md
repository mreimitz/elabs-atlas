# Whiteboard layout containers Update Log

## 2026-12-17

* **State at the start (main `c82d733f84`)**: No milestone is complete. Already on main: stored layouts with stable cell IDs, cell boxes relative to the layout, the limits of 20 layouts and 48 cells, validation, plain drawing, the outline, moving and proportional resizing with the members, duplicating with new cell IDs, the step view `{layout}` and the MCP scope read of cells. Missing: presets, tracks, gap and spans, placing into a cell, finding a cell by point, a connector bound to a cell, the shared cell-bounds calculation with its four-way test, all of the editor's layout UI, the MCP operations and the craft review.
* **Source shape (product call)**: A layout gets the optional fields `columns`, `rows` (lists of track sizes) and `gap`; with them each cell holds `column`, `row` and optional `columnSpan`, `rowSpan` instead of `box`. The space left after the gaps is shared among the tracks in proportion to their sizes, so resizing a layout writes its box only and rounding never leaves a remainder. The normalized board always carries the derived cell `box`, so every reader keeps one shape. Not chosen: storing the cell boxes beside the tracks, because the two could disagree. A layout written with cell boxes stays valid and keeps its meaning; it has no track handles.
* **Connector to a cell (product call)**: The end stays `{object: <id>, anchor}` and the ID may now be a cell's. All IDs of a board share one space, so this is unambiguous, and a second key would double every reader. Such a source was refused before, so no valid file changes meaning.
* **Minimum track**: The 48-unit minimum is enforced by the edit commands, which the browser and MCP share. The source itself only requires that every track is larger than zero.
* **Module place**: The shared calculation lives in `src/spec/whiteboard-layout.mjs`, not in `src/whiteboard/layout-cells.ts`, because the server and the source reader import it.
* **One source for a layout's geometry**: Validation refuses a layout that gives both tracks and cell boxes (`conflicting-props`) and a `gap` without tracks (`missing-prop`), so the two cannot disagree. An older layout with stored cell boxes opens, moves and resizes as before. A change to its tracks, gap or cells is refused with the reason, and nothing is written; it is not converted, because its boxes need not lie on any tracks.
* **One ID space**: Objects and cells have shared one ID space in the validator since the whiteboard kind was introduced (DG-533), so no valid stored board holds an object and a cell of the same ID, and none stops opening. A test covers duplicates and IDs supplied through MCP. When a cell goes, with its layout or in a change of the cells, the connectors bound to it go as they do with a deleted object.
* **Content of cells (product calls)**: Content is fitted to the cell less 8 units on each side: images, Atlas assets, groups and ink keep their proportions and are centred, everything else fills the cell. One object per cell. Connectors, frames and layouts cannot go into a cell; of a group, only the whole group can. Content of a cell that a track change drops stays on the board, free, where it was. "Keep content" leaves everything at its boxes and puts it into the frame or group that held the layout. Fewer tracks cut spans and drop the cells outside; added tracks get new cells of one by one.
* **Editor (product calls)**:
  * The Layout button takes the Frame button's place in the tool row. Frame is the first entry of its menu and keeps `F`; `G` opens the menu. The row has no more buttons than before.
  * A click anywhere on a layout selects it, but its own content wins. The pointer's position decides the cell of a drop. A new object, an image or a single Atlas asset placed over an empty cell fills it; over a full cell it lies free on top.
  * `Enter` on an empty cell opens the menu of its plus: sticky note, text, shape, image, Atlas asset. `Delete` in a cell removes the content, never the layout.
  * A track bar is drawn on the longest stretch of its line that no wide or tall cell crosses, so it never covers content. A line that cells cross from end to end, such as the one inside the Bento grid's large cell, has no bar; its tracks change with the neighbouring bars, in the source or through MCP.
  * The two sizes shown while a track is dragged stand just outside the layout, at the end of the bar, so they cover no handle and no cell.
  * A cell's plate is a light tint of the ink color, not the muted surface, which was almost invisible on the Light canvas. It shows on the canvas and inside a frame in both themes.
  * The message "Cell 4 of 5, empty" goes as soon as something fills the cell.
  * A layout drawn too small gets its preset's smallest size, and resizing stops where a track would have 48 units.
* **Deviation, "Apply"**: Properties has no "Apply" button. Every field there already applies on `Enter` or when it is left, and a button for one kind of object would make the same action look different.
* **Editor, after building it (product calls)**:
  * An object dragged out of a cell joins the frame it lands in. A group that holds a layout never goes into that layout, and a locked layout takes nothing.
  * Several Atlas assets placed at once lie free; only a single one fills a cell.
  * "Keep content" is the first button of the Remove dialog, because it loses nothing. `Escape` cancels.
  * A cell smaller than 36 pixels on the screen shows its plus only while it is focused.
* **MCP (product calls)**:
  * The typed operation `layout` creates a layout or, given an existing ID, changes it. The generic `update` and `remove` keep their meaning; `remove` with `keepContent` true or false runs the browser's own removal.
  * `cellId` is the cell's ID or its number from 1. `cell` puts content in; with `content: null` it takes the content out and leaves it where it is.
  * `place` and `image` take `cell` instead of `box` or `at`. A `frameId` beside it is refused, because the content belongs to the layout.
  * The answers of `write` and `validate` list each touched layout with its cells and their boxes. `read` with the layout as its scope also gives the kind, tracks, gap, and each cell's place and members.
  * A cell or content ID that the board already uses is refused as `duplicate-id`. More than 48 cells or tracks are refused as `capacity-exceeded`.
* **Craft review (2026-12-17)**: A reviewer who did not build it (the brand-ui visual reviewer agent) compared 16 hosted screenshots in Light and Dark with the mock and the specification. Verdict: fix, nothing blocking. Fixed: the sizes of a dragged track covered a resize handle; the cell plates were too faint in Dark; the Remove dialog had an empty body and now says what each answer does with the content. Not changed, with the reason:
  * The outline around a layout that a reader chose in the outline panel is the mark every object gets there. A reader's cells have no outline, handle or plus.
  * A long word breaks in a very narrow sticky note. Every sticky does that; text does not shrink by itself on a board.
  * The fill of a drop target is the accent at 12 percent, as specified.
  * Decimals in X, Y, Width and Height appear for every object drawn at a zoom other than 100 percent. Two decimals are the rule of [DG-545](/Roadmap/completed/DG-545-whiteboard-precision-line-styles/item.md), which shipped.
  * Not judged from still pictures: the flash of a full cell, the wider bar under the pointer and touch targets.
* **Speed (L11, 2026-12-17)**: Resizing a layout with its content on `wb-representative` plus four layouts, 17 live previews drawn: 95 percent of the frames within 16.7 ms (limit 20 ms), 1,070 frames, worst run 16.8 ms. Light, 100 percent zoom, Apple M4 Max. The machine was loaded (5.4 to 9.5), so this is a pass but no baseline.
* **Fail-without-fix (L1 and L8)**: L1's unit test fails with a planted one-unit gap error. L8's lost answer: with the retry key renewed on every attempt and the editor no longer taking its own stored text as its own, the walk check fails, and so do 12 of 29 tests in `whiteboard-save.test.mjs`; restored, both pass. Renewing the key alone does not fail the walk check, because the editor settles when the stored text is the text it shows.
* **No references**: A layout and its cells store only IDs of objects on the same board, never a pin to other content. The kind `whiteboard` stays `references: "none"` in `server/managed/asset-kinds.mjs`, on which the access check for a board's earlier releases relies.
* **Card look**: `CoverCard` (`src/home/landing-parts.tsx`) is a responsive page card without a form for a fixed box. The board therefore draws its own card from the same color, radius and shadow tokens, and the galleries stay as they are.
* **Order of work, with pass/fail criteria**:
  1. Source, schema and cell bounds. Pass: every stored fixture normalizes to the same board as before; overlapping cells, cells outside the tracks and a box too small for its gaps are refused with a path; acceptance L1 compares the hit test, connector end, renderer and focus for every preset, at negative coordinates and with a spanned cell, and fails with a planted one-unit gap error.
  2. Edit commands: create from a preset or tracks, change tracks and gap, put content into a cell, take it out, remove with or without the content. Pass: each result is a valid board, untouched text and comments stay, a second object in a cell and a track under 48 units are refused with nothing written.
  3. Editor: Layout menu and G, selecting layouts and cells, track handles, dropping into a cell, the empty cell's plus, Properties, Remove layout. Pass: walk step `whiteboardLayoutWalk` covers L2 to L6 and L10; `documentGalleriesWalk` and `assetCoverWalk` stay green.
  4. MCP: `layout`, `cell`, `place` with `cell`, `update` and `remove` on a layout, scope read with tracks. Pass: the database suites `managed-whiteboard` and `managed-mcp` show the same cell geometry as the browser, writes by a Reader are refused, and the facade stays under its byte ceiling.
  5. L11 timing and the craft review in Light and Dark against the mock, by a reviewer who did not build it.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-10. 0 milestone(s) ticked. (task board waived)

## 2026-12-07

* **Asset placement into a cell moves here from DG-537 (repo lead, 2026-12-07)**: `place` in `whiteboard write` gets `cell` in this item, because cells do not exist before it. Added as its own milestone. [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md) closes with placement at coordinates.

## 2026-12-05

* **Hardening**: Recorded that the gallery and cover grids are responsive CSS grids and cannot be the layout mechanism (only the card look may be shared, and only without a responsive branch), named the shared cell-geometry module, added limits, the interaction specification, MCP detail, a craft review milestone and an executable acceptance table. `depends_on` unchanged (DG-534).
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
