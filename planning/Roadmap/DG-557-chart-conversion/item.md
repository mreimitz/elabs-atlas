---
type: "Roadmap Item"
title: "One-time conversion of existing charts"
description: "Every chart stored inside a document, in either of today's two forms, is converted once into a chart asset kept under that document; documents render the same before and after, and the two old forms and their code are removed."
tags: ["roadmap", "DG-557"]
timestamp: "2026-12-31T17:35:00Z"
status: "active"
milestone: "Now"
depends_on: ["DG-554", "DG-555", "DG-574"]
mcp: "in-item"
---

# One-time conversion of existing charts

## Goal

Every chart stored inside a document, in either of today's two forms, is converted once into a chart asset kept under that document; documents render the same before and after, and the two old forms and their code are removed.

## Why it matters

Owner decision 2026-12-05: convert all once, so one format and one editor remain. Leaving old forms means two editors forever.

## Milestones

- [x] An inventory lists every stored chart with its form, type and unknown keys, and a dry run reports what would change without writing; its run on the hosted data is the first step of the next milestone
- [ ] Conversion proven on copies of real documents: rendered output compared before and after, with every difference listed and resolved or accepted by the owner
- [x] A percent area in a document is still drawn as shares of 100 percent after it is converted to a chart asset (moved here from DG-576)
- [x] Conversion runs in the upgrade path as a server job behind a switch (off by default) with a revision per document, is repeatable, and can be undone by restoring the previous revision
- [ ] The inline chart form, the chart block form, their parsers and MCP paths are removed; the MCP reference and skills name only the chart asset
- [ ] The old chart dialog and the generic chart form are removed, after the conversion, once nothing opens them (moved here from DG-555)

## Open checks

- Removing the old forms (the last two milestones) starts only when all three hold (lead call 2026-12-20): the owner has accepted milestone 2 in pilot acceptance (DG-456); the conversion runs by default in the upgrade path, not only behind its switch; and one release has shipped the conversion before the release that removes the old forms.
- The charts of one document of a folder publication (`getFolderPublicationItemCharts`) have no MCP tool yet; an assistant reads a single proposal's charts with `proposal` verb `charts`.
- Milestone 2: the owner compares old and new drawings of real documents with the compare page (`scripts/chart-conversion-compare.mjs`) and answers per chart.

## Dependencies

- [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md)
- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)
- [DG-574](/Roadmap/completed/DG-574-chart-owned-by-parent/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-07: Product call 2026-12-07 (elabs-atlas-4b): the removal of the old chart dialog and the generic chart form moves from DG-555 to DG-557. The two items waited on each other: the dialog is the only visual editor for a chart written directly in a document, so it can go only after those charts are converted, and the conversion depends on DG-555.
- 2026-12-07: Two gaps found while preparing the conversion.
  - A converted chart is kept under its document, which only DG-574 makes possible, so this item now depends on it. The inventory and the dry run do not need it and may land before.
  - Product call: a chart asset gets shares as a choice of `stacked-area` and `stacked-bars`, not as two new forms, so a percent area and percent bars convert without a loss. Changing between amounts and shares then keeps the data, the marks and the steps. It is built here, after DG-576, on the same calculation as the chart in a document. Until then the dry run reports percent stacking as a setting it cannot carry over.
- 2026-12-07: Takes over from DG-576 that a percent area keeps its shares of 100 percent when it is converted to a chart asset (call by the release lead, elabs-atlas-cb). Documents draw percent areas since DG-576; the conversion itself is built here, so only this item can prove it.
- 2026-12-17: Owner decision (through the lead): a converted line chart with a single line takes the new dark blue, like a new chart. There is no special case for the old lime. The three look decisions of the same day are in the concept (RS-42, "Conversion round").
- 2026-12-17: The old scale gets a form of its own, `scale`: one bar cut into named segments from one value to another, drawn by the chart sheet. Markers become reference lines, the bracket a range on the value axis, the stop the last reference line drawn as a limit, the break a shortened axis. Product calls: no text is cut (a name without room stands in a key under the axis, the old drawing cut it), the number at a labelled marker and at the stop is written, negative starts are drawn, and the tones are words the theme colours. Refused, and kept as they are: a marker beyond the stop, and axis labels with a semicolon.
- 2026-12-17: Two settings join the chart format so that older charts keep what they said. A waterfall can lie (`design.orientation`) and show its increases or its decreases first between two totals (`design.sort`); both were refused until now. Missing values of lines and areas can stay a gap, be bridged, or count as 0 (`design.nulls`). Product call: a missing value that counts as 0 is drawn at 0. The chart library drew it at the top edge of the drawing, in the old charts too, so a converted chart looks different there and is right. Shares of 100 percent and charts split into two drawings keep the default for missing values; the report names the setting as left out.
- 2026-12-17: A waterfall that goes below zero ran out of its drawing and over the names of its steps, in old and new charts: the chart library read only the upper edge of each bar. Our patch of the library now counts the lower edge too, so such a chart is drawn a little flatter than before. With the decreases first this would have been the usual case.
- 2026-12-17: Product call, private copies (design, not built yet). Every document converts on its own and owns its charts, a private copy too, so the order of conversion and a deleted original do no harm. A record per converted chart (document, new chart, its first revision, and the old chart's hidden name or, without one, its old text) says which charts of a copy and of its original were one chart. An approval uses it once: the copy's chart is linked to the original's chart and not added as a second one. A chart the copy did not change since the conversion leaves the original's chart as it is. Bringing a copy up to date treats the two as the same chart, so the conversion itself is never a conflict. A chart without a counterpart arrives as a new chart, as DG-574 does it today.
  - Rejected: a copy that places the original's converted charts. They can be read only once somebody publishes them, and no publication is made that no person gave.
- 2026-12-17: Product call, comment threads (design, not built yet). The thread stays in the document and moves to the placed chart in the same transaction, with the series and category it was on where the new chart has exactly one such mark, otherwise to the chart as a whole. Resolved threads move too. What readers of a published version see follows with the next publication, as for every other thread.
- 2026-12-17: Settled here: a chart on paper stands at once. The chart library grew some forms frame by frame even where the chart was asked to stand still (board picture, exported file, print, less motion). Measured in Chromium, time after the draw until the picture stopped changing: radar 2.0 s, pace 1.7 s, donut and funnel 1.4 s, candlestick and scatter 1.1 s; with the processor slowed 20 times radar took 2.3 s. No form reached the 5 seconds a board picture waits or the 3 seconds an exported file waits, but printing a document or a story waits only until a chart has loaded, so print could have caught a half-grown chart. Fixed at the cause, in our patch of the chart library (`docs/brand-ui-updates.md`): inside its still drawing nothing grows or fades in. After the fix all 42 drawings measured stand within about 50 ms; a picture taken at 60 ms and one taken at 2.5 s were the same for 28 of 30 forms, and the calendar and the scatter chart differed by too little to see. On a page people watch, charts still grow as before.
- 2026-12-17: Comment threads are built (changes the design of the same day in one point). A thread on an older chart moves with the conversion to the placed chart, resolved threads too: to the one bar, series or category its old place maps to, otherwise to the chart as a whole. In the browser and over MCP a placed chart takes comments like a chart of the text, on the whole chart or on one bar; the editor now calls the block "Chart".
  - Changed: a thread that had already lost its place gets one again, on the chart as a whole, when its chart can be named without doubt. The design left such threads without a place.
  - Product calls: a comment on one part needs a drawing with bars. Charts split into small charts, charts of more than 400 categories, a series that is hidden and a name that occurs twice take the comment on the whole chart.
  - Known limit: whoever restores a version from before the conversion sees these threads without a place until the document is converted again. If the new chart was changed in between, a second chart is made and the thread stays without a place; it can be attached by hand.
- 2026-12-17: The conversion over a whole server is built as an operator command (`scripts/convert-charts-managed.mjs`, in the operations image). It previews by default, in transactions PostgreSQL holds read only; converting needs `--apply`. Each document is one transaction, so a stopped run is started again and a second run over converted content changes nothing. It needs only the app's own database rights. Its output names documents by id and reasons by code.
  - Decided, on the lead's request to warn or refuse: `--apply` refuses, before it connects, until a restore brings the conversion's records back (DG-572). A warning in a job log is read only after the documents have changed. No deployment step starts the command, and the app never waits for it; both the refusal and that wiring change together.
  - Product call: a document in the Trash that holds no older chart is not listed as skipped.
  - MCP: none. Converting every document of a server is an operator's job, not a person's.
  - Not yet run: the new database case, and the operations image with the command in it.
- 2026-12-18: Landed on main (e78afbb1f, API contract 1.96.0, MCP 4.75.0, migration 148). Met by this landing: a percent area keeps its shares of 100 percent. The conversion makes it a stacked area with shares switched on and keeps the amounts in its data (`scripts/tests/chart-conversion.test.mjs`), and a stacked area with shares is drawn on an axis that ends at 100 (`scripts/tests/chart-shares.test.mjs`). Still open:
  - Conversion proven on copies of real documents, with the differences accepted by the owner: it needs the owner and live hosted data, so it moves to DG-456 when the rest of this item is done.
  - Conversion as part of the upgrade: today it is an operator command, previewing by default; it joins the upgrade path only when its wiring lands, and its database case and the operations image have not run yet.
  - Removing the two old forms with their parsers and MCP paths, and the old chart dialog: the next steps of this item.
