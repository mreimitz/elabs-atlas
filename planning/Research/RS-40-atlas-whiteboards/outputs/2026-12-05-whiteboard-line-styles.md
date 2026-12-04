---
type: "Research Output"
title: "Atlas Whiteboard line styles"
description: "Board-wide and per-object line styles with stable geometry, theme-aware rendering and consistent exports."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-04T23:07:56Z"
status: "review"
---

# Atlas Whiteboard line styles

## What the control changes

Every native board object has a **Line style** wherever it draws a line or border.
Offer **Clean** for precise paths and **Sketch** for a hand-drawn appearance. Offer
**Solid**, **Dashed** and **Dotted** as a separate **Pattern** control so a sketch can
also show a dashed relationship. Use **Straight**, **Elbow** and **Curved** for connector
routing. Color, width, fill, corner shape, arrowheads and pen pressure remain independent.
These labels and the initial preset set are proposed defaults.

The owner chose inheritance. A change to the board default updates existing objects
set to **Follow board** and supplies the style for new objects. An object with a local
override keeps it. Set Clean as the initial board default and Solid as the initial line
pattern for new work. Let a starter choose a different default explicitly.

## Using it in the editor

- In **Board settings**, show **Default line style** with actual Clean and Sketch samples.
  Changing it previews the affected objects before saving. That preview includes locked
  objects following the board. A direct object edit still respects locks. Apply the
  board change as one undoable command.
- In **Properties**, put **Line style** next to stroke color, weight and pattern. A single
  selection shows **Follow board**, **Clean** and **Sketch** with sample swatches. A multiple
  selection shows **Mixed** when its authored values differ, even if they currently look
  identical. A style edit applies once to eligible objects, with a count of locked items
  when applicable. **Follow board** clears the selected override. Use the same control in
  the contextual toolbar where space allows, with named keyboard and tablet options.
- Keep drawing mode, tool defaults and board defaults visibly distinct. A selection
  edit changes the selected objects. Creating with any tool follows the board unless
  the author deliberately chooses an override during creation.
- Reuse the canvas Properties, multi-selection, grouping and history commands. Choosing a
  style and then undoing must restore the prior authored choice, including inheritance.
  In a cross-board frame or object copy, preserve the visible source style. Where inherited
  styles would resolve differently at the destination, copy them as explicit overrides.
  Whole-board copy carries the board default.

| Object | What Line style controls |
| --- | --- |
| Shapes | The perimeter and authored internal lines of a native shape. Text and fill keep their own styles. |
| Lines, arrows and connectors | The shaft follows the chosen treatment and pattern. The route, attachment points, direction and any solid arrowheads stay geometrically defined. |
| Stickies, text, cards and card grids | The authored outer border, card dividers and optional text box border. Border visibility stays separately adjustable. Text glyphs remain ordinary text. |
| Images, Atlas asset tiles and link cards | The Whiteboard-owned border and divider. The source image, text or diagram preview keeps its original appearance and access behavior. |
| Frames and layout containers | The authored frame, cell or layout borders. A group applies the control to its eligible descendants. Selecting a container addresses its own border, with a separate selection of children for a bulk edit. |
| Ink and highlighter | The appearance along the saved stroke at its chosen thickness and pressure. Sketch can use controlled edge variation. Pattern follows the stroke centerline. Smart assist still fits a shape only when the author invokes or accepts it. |

Editing guides, selection rings, resize handles, comment markers and walkthrough crop
overlays use their own display styles. These controls still need a crisp boundary
when the authored object is sketched or has a hidden border.

## Research and implementation options

Published editor references cover mixed selections and show precedent for separating
roughness from dash pattern. The SVG standard already handles regular stroke patterns
and line caps. Use that for the clean path. For a pressure-sensitive filled ink ribbon,
segment the authored centerline into intervals, interpolate pressure at the cuts and
draw each interval with the stroke generator. Dashing the ribbon perimeter would give
the wrong visual result. Use round caps for dots and a whole-stroke opacity layer for
highlighter compositing.

| Approach | Evidence and trade-off |
| --- | --- |
| A small, general-purpose, seeded SVG path generator | Recommended for the rendering study. A candidate is already present transitively in the lockfile. It supports varied outlines and consumes canonical vector paths through a geometry API. In a local Node sample, five shapes were deterministic and the line, elbow and cubic kept their two endpoints with endpoint preservation enabled. A direct, pinned import would still require a bundle size, license notice and browser/export check. |
| Extend Atlas's existing review-mark geometry | Existing code demonstrates seeded line, rectangle, ellipse and arrow paths. A local sample confirmed repeatability and also confirmed that both ends of its line are intentionally jittered. Endpoint preservation, rounded closed outlines and general shape coverage would need additional work. Keep the useful seeding and spline ideas available if the general candidate misses the visual or performance target. |
| Adopt a complete canvas editor for styles | Offers an established selection and style experience. It also brings an editor and persistence model into the core canvas decision. Evaluate that only in the broader editor study if Atlas's existing components and a small adapter cannot deliver the experience. |

Atlas already has stroke primitives and export infrastructure in the editor and
illustration stack. Its illustration stroke helpers assume screen-space weights for
that renderer. Define Whiteboard strokes in board units so the authored weight can
be reproduced at the same scale in Edit, Story, Print and export.

## Geometry, contract and rendering

1. **Store intent in the revision.** Represent one board default and an optional object
   override with a small validated vocabulary. Resolve effective style for both reads
   and rendering. Derive a stable, nonzero sketch seed from the object's persisted
   identity, with a versioned rendering rule. Keep line pattern, width and theme role
   as separate values. Retain compatibility with saved boards using earlier rule
   versions. Preserve the preview's seed identity through save.
2. **Draw on top of canonical geometry.** Compute selection, bounds, collision, guides,
   snapping, routing, frame membership, media clipping and walkthrough targets from
   the underlying shape. Apply the treatment to its paint path. Use nominal fills and
   keep connector terminals exact. Bound variation on fine strokes, very small objects
   and tight corners. Preserve the nominal clip and add enough render padding to avoid
   cutting off the visible stroke when a figure fits to content.
3. **Reuse across surfaces.** Share pure path resolution across Edit, Read, Story,
   scoped Documents, thumbnails, PNG and PDF. Resolve stroke color from paired Light
   and Dark theme roles. Keep paths stable across theme changes and pan. Cache bounded
   paths by object geometry, style and renderer version. Recompute the objects that
   need it after a style or shape change. Profile a dense board before adopting a
   two-pass sketch or a more expensive ink treatment.
4. **Expose parity via MCP.** The Whiteboard contract describes the board default,
   supported overrides, pattern and stroke roles. Reads return authored choice and
   effective style. The same validated batch commands set the board default, style a
   selection or reset it to **Follow board**. Dry run reports affected items. Save
   through normal revision checks, preview authorization and idempotent retry behavior.
   Inputs name supported styles and use the same typed geometry as the UI.

## Release evidence

| Case | Observable result |
| --- | --- |
| Apply a default to a mixed board | Put at least one of each native object kind in a fixture. Pin some to Clean or Sketch, then change the board default. Every follower updates and every override retains its style. Undo and redo in one action. Repeat after a save and through MCP. |
| Style a mixed selection | Inspect a selection with both inherited and explicit values. Apply a local override, reset it, and confirm locked direct selections and hidden borders behave as shown in the preview. Test keyboard, screen reader and tablet selection. |
| Preserve geometry | Move, resize, rotate and style closed shapes and every connector route. Verify exact attachments and stable object bounds, snapping, clip, comments and walkthrough target. Compare selection before and after for one thin dashed arrow and a tight curved connector. |
| Preserve ink and contrast | Compare thin and thick ink, low and high pressure, single-point marks, highlighter overlaps and handwriting. Switching style keeps stroke intent and pressure. Check thin/dashed lines in Light and Dark and verify at least 3:1 for boundaries that convey information. |
| Compare all readers | Render a saved revision in Edit, Read, Story, a cropped Document figure, PNG and PDF. Compare style, pattern, route and clipping at matched scale in both themes. Reload and verify deterministic path geometry. |
| Measure a busy board | Use the 100-object representative fixture and the 500-object stress fixture. Measure one board-wide style toggle, resize, pan and zoom in both themes. Compare Clean with Sketch using the existing provisional gesture budget and record path count, paint time and memory. |

The evidence so far covers source research and a small geometry check. Browser rendering,
real stylus behavior, export parity and performance remain to be measured.

# Citations

- [Whiteboard interaction concept](2026-12-04-whiteboard-interaction-concept.md),
  [media and precision](2026-12-04-whiteboard-media-and-precision.md) and
  [MCP concept](2026-12-05-whiteboard-mcp.md).
- [Atlas seeded review paths](../../../../src/comments/marks/rough.ts),
  [illustration stroke primitives](../../../../src/illustration/kit/primitives.mjs) and
  [picture export](../../../../src/io/export.ts).
- The named external editor, library and standards sources, with local probe results,
  are recorded in ignored research evidence.
