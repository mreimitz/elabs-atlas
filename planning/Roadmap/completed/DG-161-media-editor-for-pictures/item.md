---
type: "Roadmap Item"
title: "Media editor for pictures and embedded diagrams"
description: "A picture or an embedded diagram figure in a document can be cropped, resized and aligned in a dialog, with caption and text alternative, without changing the stored bytes or the diagram; the result is stored as directive attributes (::image src alt width align crop caption; ::diagram width align crop) and drawn identically in the editor, the preview, the published viewer and the PDF."
tags: ["roadmap", "DG-161", "v2", "V2", "documents", "editor"]
timestamp: "2026-10-27T11:23:41Z"
status: "done"
depends_on: ["DG-158", "DG-165"]
milestone: "V2"
release: "v2"
---

# Media editor for pictures and embedded diagrams

## Goal

A picture or an embedded diagram figure in a document can be cropped, resized and aligned in a dialog, with caption and text alternative, without changing the stored bytes or the diagram; the result is stored as directive attributes (::image src alt width align crop caption; ::diagram width align crop) and drawn identically in the editor, the preview, the published viewer and the PDF.

## Why it matters

The owner wants in-place media editing equal to a modern web editor, and for embedded diagrams the ability to show only a sub-area (RS-12).

## Order and dependencies

Delivery order 5 of 8 in the visual editor track (RS-12 concept §5). Depends on DG-158, DG-165.

## Milestones

- [x] Grammar: image leaf directive and the width, align and crop attributes on diagram, with crop as a fraction rectangle validated on parse; documented in docs/managed-platform-contract.md
- [x] Dialog: crop rectangle with handles, aspect lock and numeric fields, width in percent or pixels, alignment left, centre, right and full, caption and text alternative; opened from the floating toolbar on a selected figure and from the block menu
- [x] One drawing function applies crop, width and alignment in the editor, the preview, the viewer and the PDF; a plain ![alt](asset:id) is upgraded to ::image only when the author changes something
- [x] Gates: pnpm check, round-trip and drawing tests, hosted browser walk steps for cropping a picture and a diagram figure in both themes, PDF export check

## Decisions

- Decided 2026-10-27 by the owner: the width takes a "% | px" switch beside its number. Switching converts at the width of the text the picture stands in, so nothing jumps. In pixels the slider runs from 16 to 1600, and a width in pixels is never drawn wider than the text. Full alignment stays percent only.
- Decided 2026-10-27 by the owner: a "Lock shape" switch beside Reset, off by default and not stored, keeps the crop window's current width to height for the handles and the W and H fields. There is no Shift-drag.

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Closed 2026-10-27 (see the log): the crop's aspect lock, widths in pixels and the PDF's drawing of a crop.

Closed by DG-195 (2026-10-26): the block handle's Edit opens the media editor for pictures and figures, and walk step `blockEditorShellWalk` crops a picture and a figure in light and dark and checks the saved directive.

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)

## Log

- 2026-10-17: Hosted walk on the Mac (screenshots under `/tmp/dg158-walk/`). On a picture the media editor applied 60 % width, centre alignment and a handle-dragged crop, stored as `::image{… width="60%" align="center" crop="0,0,0.75,0.7042"}` (30-32); on an embedded diagram it applied a caption, 60 % width, centre alignment and a crop, stored as `::diagram{ref="ws/…" caption="Walk figure cropped" width="60%" align="center" crop="0.1046,0.0169,0.81,0.9718"}` (34-38); view mode and the paged view draw the crop. Fixed on the way: the picture in the editor and the media editor stayed unloaded (picture-source context outside the portal provider). A diagram figure's first render took more than 8 s.
- 2026-10-17: Stays active: the dialog has no aspect lock and no width in pixels, both named in the dialog milestone, and there are no hosted-proof steps yet. Observed, not fixed: the dialog re-centres when its height changes; the Height field wraps to a second row; number fields can show "00"; the "How it will look" preview clips the caption.
- 2026-10-17: Hosted proof (`managed-e2e-browser.mjs`) on the Mac: run 1 stopped at 342/343 on an explorer check left over from before the owner's layout correction (fixed in the proof); run 2 stopped at 507/508 on the known policy-lock flake (a sign-in callback answered 503, `55P03`), before the document steps, so no document or paged-view step of the proof has run here yet. `pnpm check`, `format:check`, `planning:check`, `lint:claude` green; print probe 78/78.
- 2026-10-17: Hosted proof run 3 (the owner asked for one more full run): 715 of 718 checks passed, then it stopped. Two failures are starter-content timing checks (a first batch answered after 14.7 s) while another session's tests loaded the machine. It stopped at the DG-139 authoring-aids check "typing part of the title offers the diagram": in the source editor, after `::diagram{ref=""}`, typing "Zephyrgate" showed "No suggestions." and the server log has no search request for it. Not yet explained: the inline list is filled once, from the person's documents and the library capped at 50 items together, and Monaco only filters it, so a diagram outside those 50 is never offered; whether this branch or the walk's growing document count causes it is not established. The paged-view proof steps (21o) and the later document steps have still not run on this branch.
- 2026-10-27: Built the owner's two decisions. The width's "% | px" switch converts at the text width the editor measures; it also applies to stories, whose width is in percent like pictures and figures, and not to catalog cards, which keep their span. A width in pixels is capped at the text (`max-width:100%`) in every drawing. "Lock shape" keeps the window's shape for all eight handles and both size fields. Tests: `media-editor-round-trip.test.mjs` 9 of 9 (four new), `document-structure-preview.test.mjs` (cap); without the fix the new tests fail on their assertions, except "off where they do not apply", which hangs until the runner kills it. Print probe 110 of 110 with two new crop checks (the cropped window and the capped wide figure in the PDF). Walk step `blockEditorShellWalk` locks a crop, drags it, and sets a pixel width typed past 1600.
- 2026-10-27: The first walk of these steps found two faults, both fixed with a unit test that fails without the fix. A locked corner drag grew the window whenever either side moved outward, so a drag mostly inward with a slight outward wobble grew it; a corner now follows the side the pointer moved further. The width field showed 1600 as "1,600" in a box too narrow for it (only "1," was visible); it now shows "1600" in a wider box.
- 2026-10-27: Found on the way, outside this item: `comments-reader.test.mjs` failed on main from 10:15 UTC because its fixture comment was dated 10:00 and a comment is editable for only 15 minutes. Fixed in its own commit `e988ed11` (the comment is dated at the test's start), which landed first.
- 2026-10-18: The run 3 stop is fixed under DG-160 (a typed reference query now searches while the list is open). Main (DG-153, DG-157) merged into the branch; `pnpm check` (5301 tests, 0 failed, 2 skipped), `pnpm format:check`, `pnpm planning:check` and `pnpm lint:claude` exit 0. Hosted proof run 4: 221 of 222 checks passed, then it stopped at a setup step with a 503 (a 55P03 policy-lock timeout, the known load flake tracked as DG-152), before the document steps. The owner chose to merge without another full run, so the paged-view steps (21o) and the later document steps have not run against the merged code.
