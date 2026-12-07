# Whiteboard precision, line styles and arrange commands Update Log

## 2026-12-07

* **Product call (Whiteboards product owner)**: This item also builds the floating selection bar itself. DG-534 ships without it, because none of its own actions needs one.

* **Part 1**: Shared snapping, arrangement and style resolution live in new `src/spec/whiteboard-*.mjs` modules with adjacent declarations so the browser and managed server can use the same calculations. Sketch path generation stays in `src/whiteboard/sketch-path.ts` and uses the existing seeded review-mark maths.
* **Geometry**: The capture and release boundary is 8 screen pixels, with no hold distance. Grid snapping uses an 8-unit lattice as a fallback and can be turned off by the caller. Among other targets the nearest wins, then edge or ruler before centre before equal-gap, then lower ID. Equal-gap detection uses the 50 nearest overlapping candidates on each axis. The resolver works in hundredths and skips a target that would require a finer stored position or guide coordinate. Alt bypass hands back the raw box. Tidy orders movable boxes by existing position, excludes and reports locked IDs, and gives preview and apply one set of boxes. Each connected placement leaves a 48-unit edge gap and uses the stored anchor vocabulary.
* **Line style**: Resolve line and pattern independently from the authored object before normalization, which fills both defaults. Shapes and connectors alone are eligible. Sketch changes the drawn path while the caller keeps canonical geometry and connector attachments.
* **Part 2**: Integrate candidate and selection collection, snapping and ruler controls, typed geometry, the floating selection bar, previews and undo, shared reading and export, schema/persistence, and MCP. Prove browser, export, DB, MCP parity and gesture timing on the integrated tree.

* **Part 1 review**: Grid tidy reads boxes top to bottom. A box joins the current row when its vertical centre lies within the height of the row's first box. Each row then sorts by x, y and ID before the layout fills its columns. Resize snapping rejects a candidate below the editor minimum, with a caller-provided minimum supported. Returned boxes and guide coordinates normalize negative zero.
* **Editor integration from review**: Pass the editor's minimum into the resolver and commit the returned box directly. The caller excludes the moving selection, connectors, ink and anything without a box. Move a frame, group or layout with its members through `expandForMove`. A grid snap has a result cue but no line to draw. Consolidate style defaults with `normalizeWhiteboard` and expose whether the object overrides the board.

* **Part 2 decisions from review**: Snap to the stored box of pictures and placed content, including when a picture is cropped. For aspect-locked resize, the smaller screen-space correction leads (x on a tie) and the other dimension follows the ratio through `resizeBox`. Try the next candidate if either dimension would fall below the editor minimum. Keep only guides that match the final box. At a corner, pass the snapped scale on both axes so the other dimension cannot take over.

## 2026-12-05

* **Hardening**: Created by splitting DG-534 (owner brief of 2026-12-05 asked whether to split; evidence: the precision, style and arrange work shares no code with the save loop and none of DG-535 to DG-538 needs it). Depends on DG-534 only. Added scope, interfaces, interaction specification, MCP operations and acceptance.
* **Initialization**: Created roadmap item [item.md](item.md).
