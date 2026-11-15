---
type: "Roadmap Item"
title: "Block structure: drag and move, page break, column grid"
description: "Every block in the visual editor has a handle to drag it elsewhere or move it with the keyboard; a page break block (::pagebreak) is inserted from the toolbar, shown in the editor and preview and breaks the page in the PDF; a column grid (:::columns with 2-4 :::column regions and an optional ratio) is inserted like a table, edited inside each column, and laid out the same way in the preview, the published viewer and the PDF."
tags: ["roadmap", "DG-159", "v2", "V2", "documents", "editor"]
timestamp: "2026-10-27T12:16:40Z"
status: "done"
depends_on: ["DG-158"]
milestone: "V2"
release: "v2"
---

# Block structure: drag and move, page break, column grid

## Goal

Every block in the visual editor has a handle to drag it elsewhere or move it with the keyboard; a page break block (::pagebreak) is inserted from the toolbar, shown in the editor and preview and breaks the page in the PDF; a column grid (:::columns with 2-4 :::column regions and an optional ratio) is inserted like a table, edited inside each column, and laid out the same way in the preview, the published viewer and the PDF.

## Why it matters

Reorganising paragraphs, page breaks and a web-grid layout of a section are must-haves of the owner's request (RS-12); they are the first constructs that need new directives in the shared grammar.

## Order and dependencies

Delivery order 2 of 8 in the visual editor track (RS-12 concept §5). Depends on DG-158.

## Milestones

- [x] Grammar: pagebreak, columns and column known to server/managed/document-references.mjs with ratio validation; documented in docs/managed-platform-contract.md
- [x] Editor: block handle (drag with a drop indicator, Alt+Arrow move, undo), page break node, column grid node with per-column editing, ratio and column count changes, remove grid keeping its content
- [x] Rendering parity: preview, viewer and PDF draw the page break and the grid identically (grid stacks on a phone; PDF breaks at the page break)
- [x] Gates: pnpm check, round-trip fixtures for every construct, hosted browser walk steps for a drag, a page break and a grid, PDF export check with a page break

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. All three closed 2026-10-27 (see the log):

- Undo of a block move has no test, and the drop line shown while dragging is checked nowhere.
- The column grid stacking on a phone has no test.
- The PDF page break is checked only by the hand-run print probe (`document-print-probe.mjs`), which is in neither `pnpm check` nor the walk.

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)

## Log

- 2026-10-17: Hosted walk on the Mac (screenshots under `/tmp/dg158-walk/`). Alt+Up and Alt+Down move a block up and down (13, 14); the toolbar inserts a page break, stored as `::pagebreak` (15), and a two-column grid, stored as `:::columns` with two `:::column` regions (16, 17). Bug found and fixed: a page break directly before a column grid was ignored in the PDF and the paged view. Paged.js treats an element with an inline style but no inline `display` as not displayed and skips it when it moves `break-after` onto the next element; the grid's column template is an inline style. `layoutPrintDocument` now writes each inline-styled element's computed display. The print probe gained three checks (the text, a sized figure and a column grid after a break each start the next page); the grid check failed without the fix (77/78) and passes with it (78/78). Live, the walk document then showed 5 pages with the grid on page 5, equal to the export layout (45).
- 2026-10-17: Stays active: no hosted-proof steps exist yet for a drag, a page break or a grid. Observed, not fixed: after a reference is inserted into a column, the column keeps an extra blank line (stored as two blank lines).
- 2026-10-17: Hosted proof (`managed-e2e-browser.mjs`) on the Mac: run 1 stopped at 342/343 on an explorer check left over from before the owner's layout correction (fixed in the proof); run 2 stopped at 507/508 on the known policy-lock flake (a sign-in callback answered 503, `55P03`), before the document steps, so no document or paged-view step of the proof has run here yet. `pnpm check`, `format:check`, `planning:check`, `lint:claude` green; print probe 78/78.
- 2026-10-17: Hosted proof run 3 (the owner asked for one more full run): 715 of 718 checks passed, then it stopped. Two failures are starter-content timing checks (a first batch answered after 14.7 s) while another session's tests loaded the machine. It stopped at the DG-139 authoring-aids check "typing part of the title offers the diagram": in the source editor, after `::diagram{ref=""}`, typing "Zephyrgate" showed "No suggestions." and the server log has no search request for it. Not yet explained: the inline list is filled once, from the person's documents and the library capped at 50 items together, and Monaco only filters it, so a diagram outside those 50 is never offered; whether this branch or the walk's growing document count causes it is not established. The paged-view proof steps (21o) and the later document steps have still not run on this branch.
- 2026-10-18: The run 3 stop is fixed under DG-160 (a typed reference query now searches while the list is open). Main (DG-153, DG-157) merged into the branch; `pnpm check` (5301 tests, 0 failed, 2 skipped), `pnpm format:check`, `pnpm planning:check` and `pnpm lint:claude` exit 0. Hosted proof run 4: 221 of 222 checks passed, then it stopped at a setup step with a 503 (a 55P03 policy-lock timeout, the known load flake tracked as DG-152), before the document steps. The owner chose to merge without another full run, so the paged-view steps (21o) and the later document steps have not run against the merged code.
- 2026-10-18: Owner report: reordering by drag rarely worked and showed no target. The handle now moves its block with the pointer (`engine/pointer-move.ts`): the grip captures the pointer, the nearest boundary among the block's siblings gets a 3 px line in the theme colour, the release moves the block in one transaction (node selection afterwards), Escape lets go; the cursor plugin's drop indicator is styled too. Verified in the hosted app (a paragraph dragged above a heading and back; the line drawn at 3 px, 704 px wide; gone after a cancel). Tests: the boundary and index arithmetic at the top level and inside a column.
- 2026-10-27: Closed the three audit gaps with proof only; no product code changed. `document-editor-structure.test.mjs` has "a move by Alt+Arrow or by dragging is one undo step, and redo moves it again": Alt+ArrowUp through the editor's keymap and a drag are each undone by one undo, and redo moves the block again. It fails when either move is left out of the undo history. Walk step `structureBlocksWalk` (Step 21w) gains four checks: while a paragraph is dragged, the drop line stands inside the empty column; the line is gone on release; in the Pages view, which is the PDF's own layout (`layoutPrintDocument`), the text after the page break starts the next page (`{"pages":4,"before":2,"after":3}`); at 390×844 the reading view stacks the grid's two columns at full width. The walk slice passed with the four checks. With the drop line hidden, the phone rule removed and the page start after a break turned off, the three positive checks failed (`{"line":false}`, `{"before":2,"after":2}`, columns 212 and 106 px side by side), and they passed again once restored. The PDF page break is now checked in the walk; the hand-run print probe still checks it as well.
