---
type: "Roadmap Item"
title: "Figure styles on screen and in print"
description: "The same figure is shown in any of five styles chosen by the host: line, accent part, dot matrix, pencil and textured walls. Each style keeps its look in the browser print, in PDF and slide exports and on the offline page, at print resolution and with no loss of quality."
tags: ["roadmap", "DG-476"]
timestamp: "2026-12-19T13:50:32Z"
status: "done"
depends_on: ["DG-474"]
mcp: "in-item"
release: "unscheduled"
---

# Figure styles on screen and in print

## Goal

The same figure is shown in any of five styles chosen by the host: line, accent part, dot matrix, pencil and textured walls. Each style keeps its look in the browser print, in PDF and slide exports and on the offline page, at print resolution and with no loss of quality.

## Why it matters

Owner decisions of 2026-11-29 (RS-15): all five styles are wanted; a styled figure prints as itself, not as a plain fallback; a captured frame may be up to 50 MB and quality is never traded for size.

## Milestones

- [x] Style and hero drawing as host inputs, not model fields: a default per file and an override by the host; the line and accent part styles live and as kit stills, the accent part with a derived side tone per theme (check: both themes, tones measured, monochrome print legible, live view and still agree)
- [x] Shader styles live: dot matrix, pencil and textured walls from the bundled style files, loaded only when used; reduced motion holds every animated texture still (check: each style in both themes with two accent colours, measured on rendered pixels)
- [x] Browser print: on the print event the figure swaps its drawing surface for a frame the engine draws at the placed width times 300 dpi, lossless and with the grain on, and swaps back afterwards; a frame over 50 MB is reported, never reduced (check: a printed document page compared with the screen)
- [x] Server exports: the render service headless browser draws the same frame for PDF, slide and image exports (check: a non-blank frame equal to the screen frame at the requested resolution; cold-start time and size per style recorded; when capture fails the line still is shown and the export says so)
- [x] The offline page: the frame is drawn at publish time and embedded as an image, within a 20 MB frame budget per page (check: with WebGL off the page shows each frame in its style; past the budget a figure keeps the line still with the note, and the author is told how many and why)
- [x] MCP, solo and last: `style` and `hero` arguments on `illustration_build`, `illustration_validate` and `illustration_preview` with a figure, in their one input schema; a shader style answers its line still with `styleDrawn: false` and a plain note; documented rows and contract version
- [x] Proof, once, at the end, by machine: a document's PDF in print media, a story's PDF and its scene image through the render service, and the offline published page, each showing a shader style at paper density inside the size budget; a document printed through a real browser's print dialog and the owner's look at the results move to DG-456 (pilot acceptance)

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Steps and checks

Each milestone above is one bounded deliverable that ends in a commit. Implementers check their own work with direct `node --test` runs of the test files they wrote or changed and report at once. The orchestrator runs one `pnpm gate` on the merged result, and the browser proof milestone runs once, at the end of the item, not per deliverable (owner preference: full browser and app checks only at the end of larger work).

- Milestone 1 first. Milestones 2 and 3 follow; 3 needs 2 for the shader styles. Milestone 4 (render service) and milestone 5 (publish) are disjoint and may run side by side after 3. Milestone 6 touches the MCP tools and `docs/managed-mcp.md`: solo and last. Milestone 7 is the one proof.

## Inputs

- [Live figure engine concept](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-live-figure-engine-concept.md), sections "Styles" and "Styles away from the screen".
- [Print capture crops](../../../Research/RS-15-illustration-assets/outputs/2026-11-29-print-capture-crops.png) and the print capture test in the [note](../../../Research/RS-15-illustration-assets/notes/2026-11-29-line-figure-direction-and-evidence.md): what was measured and what was not.

## Decisions already taken (owner, 2026-11-29)

All five styles are wanted. A styled figure prints as itself. One captured frame may be up to 50 MB. Quality is not traded for size: frames are lossless and the grain stays on. Do not re-ask.

## Boundaries

- No bitmap enters an illustration SVG, and nothing is stored in the figure file: a frame is derived from the model, the style and the theme each time.
- The resolution rule (placed width times 300 dpi, with a stated upper bound) applies; drawing more pixels than the target shows is not quality.
- A frame over the budget, or a failed capture, is reported to the person exporting. Nothing is silently reduced or replaced.

## Stop conditions

Stop and ask if the render service cannot draw a frame at all (no usable graphics path in its browser): record what was tried. The capture was tested only outside Atlas.

## Delivery track

[Line figures and live figures: order and how one orchestrator runs it](../../plans/2026-11-29-line-figures-plan.md).
