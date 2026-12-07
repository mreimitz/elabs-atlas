---
type: "Roadmap Item"
title: "Percent area charts in documents"
description: "An area chart in a document that is set to percent is drawn as shares that fill the plot to 100 percent, with an axis in percent, on the page, in print and in a published document. Until a chart can draw that, the document says so instead of drawing plain amounts."
tags: ["roadmap", "DG-576"]
timestamp: "2026-12-07T21:34:15Z"
status: "done"
mcp: "n/a: documents already accept the percent setting through MCP, only its drawing changes"
---

# Percent area charts in documents

## Goal

An area chart in a document that is set to percent is drawn as shares that fill the plot to 100 percent, with an axis in percent, on the page, in print and in a published document. Until a chart can draw that, the document says so instead of drawing plain amounts.

## Why it matters

A document's chart dialog and its source text accept percent for an area chart, but the chart is drawn as plain amounts on top of each other. A reader who expects shares misreads it, and nothing on the page warns them.

## Milestones

- [x] A percent area in a document draws each period as shares of 100 percent, with percent on the axis and both the share and the amount in the tooltip; a period whose total is zero draws nothing and does not break the chart
- [x] The same holds in print and in a published document
- [x] A drawing test fails when the shares are drawn as amounts; a hosted browser check reads the axis of a percent area in a document

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)

## Log

- 2026-12-07: Found while the stacked areas were fixed for DG-555. `src/document-editor/blocks/chart-head.ts` accepts `percent` for an area, and every stacked area is drawn as amounts. The new chart editor does not offer percent areas; a document's chart dialog and its source text do. Known limit of the release that brings the chart editor.
- 2026-12-07: The library's area component can expand an ordinary stack to shares, but connects the filled bands through empty periods. The document renderer uses the library's range-area bands on a fixed percent axis instead. The shared calculation in `src/chart/chart-shares.mjs` keeps each period independent and retains the original amounts for the tooltip. Periods with a zero total have no bands. The document grammar in `server/managed/document-references.mjs` accepts blank cells for this combination only. A blank cell contributes zero when there are other values in that period. A chart with any negative value shows a sentence explaining why it cannot draw shares.
- 2026-12-07: A reference line uses percentage points, while a note attached to a data point follows the band's upper edge. The chart title, alternative text and stored amounts retain their authored values. The screen, published revision and paper all use the document chart drawing. Conversion parity stays with DG-557.
- 2026-12-07: The drawing and blank-cell regressions failed against the original code. The targeted unit and runtime staging suites passed 71 tests. The hosted Chromium walk passed all 15 checks, including the actual filled bands, empty periods, tooltip, four theme and width combinations, the published revision and the paged print drawing. The chart asset conversion is still open.
- 2026-12-07: Chart track review confirmed that both original regression tests fail without the original patch and pass with it. The follow-up keeps the no-numbers message, gives the drawing its chart title and accessible description with notes, and places value labels inside their own bands. Percent areas keep straight edges and leave gaps at empty or zero periods. The chart-library settings `curve`, `analytics`, `nulls` and `y2` do not affect the percent-area drawing. References use percentage points, with raw annotations in 0-to-1 coordinates.
- 2026-12-07: With review fixes applied, both focused units passed 25 tests and the hosted walk passed 17 checks. The no-numbers unit failed before its fix. Disabling just the value labels made the hosted band's label assertion fail. The source was restored byte for byte and the reviewed print capture shows the chart.
- 2026-12-07: The second milestone no longer includes the conversion of a percent area to a chart asset; that part is now a milestone of DG-557 (call by the release lead, elabs-atlas-cb). Reason: the conversion does not exist yet, so only DG-557 can build and prove it. Print and the published document are covered by `documentPercentAreaWalk`, which passed on main at b905d59459.
