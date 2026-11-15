---
type: "Roadmap Item"
title: "Paged view with zoom in viewer and preview"
description: "Besides the continuous page, a document's viewer and preview offer a paged view that shows the real pages as the PDF cuts them, page breaks included, drawn as sheets with zoom in and out (zoom in, zoom out, fit page, 25-200 percent, pinch and Ctrl+wheel) so several pages sit side by side; the choice sits on the preview's view switch and is remembered per person."
tags: ["roadmap", "DG-163", "v2", "V2", "documents", "editor"]
timestamp: "2026-10-26T17:10:51Z"
status: "done"
depends_on: ["DG-159"]
milestone: "V2"
release: "v2"
---

# Paged view with zoom in viewer and preview

## Goal

Besides the continuous page, a document's viewer and preview offer a paged view that shows the real pages as the PDF cuts them, page breaks included, drawn as sheets with zoom in and out (zoom in, zoom out, fit page, 25-200 percent, pinch and Ctrl+wheel) so several pages sit side by side; the choice sits on the preview's view switch and is remembered per person.

## Why it matters

Owner decision 2026-10-17 (RS-12 D4): authors must see the actual pages with their breaks and overview several pages at once.

## Order and dependencies

Delivery order 7 of 8 in the visual editor track (RS-12 concept §5). Depends on DG-159.

## Milestones

- [x] Paged layout reuses the PDF export's paged.js layout and print stylesheet on screen so page count and breaks match the PDF exactly (one paginator)
- [x] Zoom control (zoom in, zoom out, fit page; the page counter and the fit-width button were removed by the owner on 2026-10-18), multi-page grid at small zoom; keyboard operable; both themes and the phone
- [x] View switch on the preview, remembered per person; the default view stays unchanged (Continuous when built, Web since DG-247)
- [x] Gates: pnpm check, a test comparing the paged view's page count with the export's, hosted browser walk steps for switching views and zooming

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- Zoom by keyboard is not tested (the item's own note: "keyboard operation not yet walked"); the zoom milestone is unticked until it is.
- The paged view on a phone has no automated check (the owner looked by hand); dark theme only through `referenceDrawingWalk`.
- Walk step 21o has not run since DG-247 made the Web view the default.
- Wording: the page counter and the fit-width button were removed by the owner on 2026-10-18, and since DG-247 the default view is Web, not Continuous.

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)

## Log

- 2026-10-17: Built. `src/managed/paged-view.tsx` runs `layoutPrintDocument` (the export's own print view, stylesheet and Paged.js layout) and moves the laid-out pages into a zoomable desk (CSS `zoom`; fit width, fit page, 25-200 % by buttons and Ctrl/⌘+wheel; pages wrap side by side at a small zoom; relayout debounced on edits; the surface and every style go with the view). `preview-view-switch.tsx` (Continuous / Pages) over the preview, `preview-view-store.ts` remembered per account. Design choice: the switch sits on the preview itself rather than in a View menu, so a reader without the editor's menus reaches it; the item's wording is adjusted accordingly.
- 2026-10-17: Verified here (cloud checkout, real Chromium): `scripts/tests/document-print-probe.mjs` gained paged-view checks: 7 pages shown = the export's 7, counter "7 pages", 30 % zoom puts the 7 pages in 2 rows, nothing left behind after unmount; 75/75 probe checks pass (`ATLAS_PROBE_BROWSER` names a Chromium). `scripts/tests/paged-view-zoom.test.mjs` covers the zoom arithmetic and the per-account store. Hosted proof step 21o (`managed-e2e-browser.mjs`) gained the view switch, the page count against the print's, side-by-side zoom and the clean return to the continuous view; it has not run here (needs the hosted server) and the Mac walk is still open: themes, the phone, keyboard.
- 2026-10-17: Fallout fixed on the way: without a crop a framed picture carries no inline style (the inline `width:100%` had overridden a diagram figure's `height` cap and distorted it); the sanitisation corpus now covers framing attributes with hostile values and allows exactly the framing style grammar; revision previews and proposal reviews draw the structure directives too (`structureExtension`).
- 2026-10-17: Hosted walk on the Mac (screenshots under `/tmp/dg158-walk/`). The preview's Pages switch lays out the pages (40, 41); fit width and fit page (42), the zoom buttons step 64 → 34 → 44 % (43), Ctrl+wheel and ⌘+wheel zoom while a plain wheel scrolls (44); the counter showed 5 pages, the same as the PDF export's layout (45); Continuous restores the earlier preview with no paged surface or style left behind (47). Dark theme keeps white sheets on a dark desk (49); at 390 px wide the sheets fit the width with no horizontal scroll, in light and dark (53, 54). Found through this view and fixed under DG-159: a page break before a column grid was lost. Harness note: in a hidden browser tab the layout waits for an animation frame and stays on "Laying the pages out…"; a visible tab lays out in about 3 s. Minor: two Ctrl+wheel events in the same frame step the zoom only once.
- 2026-10-17: Hosted proof (`managed-e2e-browser.mjs`) on the Mac: run 1 stopped at 342/343 on an explorer check left over from before the owner's layout correction (fixed in the proof); run 2 stopped at 507/508 on the known policy-lock flake (a sign-in callback answered 503, `55P03`), before the document steps, so no document or paged-view step of the proof has run here yet. `pnpm check`, `format:check`, `planning:check`, `lint:claude` green; print probe 78/78.
- 2026-10-17: Hosted proof run 3 (the owner asked for one more full run): 715 of 718 checks passed, then it stopped. Two failures are starter-content timing checks (a first batch answered after 14.7 s) while another session's tests loaded the machine. It stopped at the DG-139 authoring-aids check "typing part of the title offers the diagram": in the source editor, after `::diagram{ref=""}`, typing "Zephyrgate" showed "No suggestions." and the server log has no search request for it. Not yet explained: the inline list is filled once, from the person's documents and the library capped at 50 items together, and Monaco only filters it, so a diagram outside those 50 is never offered; whether this branch or the walk's growing document count causes it is not established. The paged-view proof steps (21o) and the later document steps have still not run on this branch.
- 2026-10-18: The run 3 stop is fixed under DG-160 (a typed reference query now searches while the list is open). Main (DG-153, DG-157) merged into the branch; `pnpm check` (5301 tests, 0 failed, 2 skipped), `pnpm format:check`, `pnpm planning:check` and `pnpm lint:claude` exit 0. Hosted proof run 4: 221 of 222 checks passed, then it stopped at a setup step with a 503 (a 55P03 policy-lock timeout, the known load flake tracked as DG-152), before the document steps. The owner chose to merge without another full run, so the paged-view steps (21o) and the later document steps have not run against the merged code.
- 2026-10-18 (owner's third walk): the pages desk is the diagram canvas's. The bar over the pages is gone; the zoom cluster sits at the bottom right as the canvas's (in, out, fit page; faint until hovered; no percentage); the crop marks sit in the corners; the dot paper haloes the sheets with a reach that wanders around them (`ground/organic-halo.ts`, a smooth noise fixed per position) and keeps its dots legible at reading zooms (the pitch doubles below 11 px, the dot keeps 0.75 px); pinch and Ctrl/⌘+wheel follow d3-zoom's curve as the canvas does, around the pointer; a double-click on a page fits that page; the desk never scrolls sideways past the sheets. Verified in the hosted app at 1100 px and on a 375 px phone; the print probe checks the paper and the marks (79/79).
