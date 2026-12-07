---
type: "Roadmap Item"
title: "Chart workbench"
description: "A chart editor in Atlas's own frame replaces the chart dialog: a story-first Chart step in the Create dialog with illustrated chart forms, the chart on a sheet in the centre, settings in the right inspector that follow what is selected on the chart, Chart, Data and Source views in the asset bar, and undo and redo. Every option the chart library supports for the chosen form is reachable."
tags: ["roadmap", "DG-555"]
timestamp: "2026-12-07T11:51:01Z"
status: "done"
depends_on: ["DG-554"]
mcp: "in-item"
---

# Chart workbench

## Goal

A chart editor in Atlas's own frame replaces the chart dialog: a story-first Chart step in the Create dialog with illustrated chart forms, the chart on a sheet in the centre, settings in the right inspector that follow what is selected on the chart, Chart, Data and Source views in the asset bar, and undo and redo. Every option the chart library supports for the chosen form is reachable.

## Why it matters

The owner called the current editor terrible: a small dialog, five tabs, no undo, and about half of the library's options unreachable. This is the editor every chart is made in.

## Milestones

- [x] Story-first start as a Chart step in the Create dialog: ten reader questions lead to illustrated chart forms with one line on what each tells; pasted data, search by name and house templates are equal ways in on the same surface; fitting forms are marked with the reason, forms not yet buildable carry the dialog's "Coming next" badge; the grouping is the one recorded in the RS-42 output
- [x] Editor shell drawn through the shared asset bar and right inspector: the chart on a sheet at reading width; full-width, text-column and phone previews; light and dark; colour-blind check; undo and redo across every change; Done is the only accent-filled control
- [x] Settings cover every library option the form draws from (options left out are listed with their reason in the log; an axis range editor is a follow-up item) and follow the selection: nothing selected shows the chart's settings, a selected thing on the chart shows only its own; rarely used options behind More, search finds any option; only applicable options show; no setting needs text editing
- [x] Data view (a view switch in the bar): typed grid, paste, edit cells, swap rows and columns; the chart redraws on every edit; Source view shows the chart as text
- [x] Hosted browser proof covers creating a chart, editing it, saving it and reloading it (reworded 2026-12-07: the removal of the old chart dialog and the generic chart form moved to DG-557)

## Dependencies

- [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-07: Faults fixed before the chart stack lands (two of them named by the supervisor's review), and one walk that creates and then edits the same chart.
  - Unfinished source text was lost. While the Source view held a text that is not a chart yet, the page counted nothing as unsaved: Done left without a question and the typed lines were gone. The typed text now counts as unsaved, so Done and a reload ask first, Keep editing keeps it and Discard goes back to the saved chart. Proof: with the fix reverted, `chartEditWalk` fails at "reloading with a source that is not a chart would ask first".
  - Labels under a card's track stood in the wrong zone on a scaled slide (DG-554's placement). The label widths were measured on the screen, the zones in the slide's own size. Both are now in the slide's own size. Proof: at a slide scale of 0.60, "On track" stood at 630 px while its zone starts at 727 px; `chartStoryWalk` now checks this in a low window and fails with the fix reverted.
  - A stacked area did not agree with its value axis: the bands were drawn on a scale of their own. The axis now spans the stack and the bands are drawn on that axis. This also corrects charts written directly in documents, which have had the fault since before chart assets. It needs a small patch of the charts package (`patches/`), so a checkout needs `pnpm install`. Proof: 9 tests mount the real library; 8 fail without the patch, 6 without the axis range.
  - Adding a second value column dropped the comments of the chart's text; they stay now.
  - `chartCreateWalk` creates a chart in the Create dialog, opens that chart with Edit, changes the headline and a cell, presses Done and reloads it.
  - Known limits: a document area chart set to "percent" is drawn as amounts on each other (DG-576); on a threshold card the marker touches the value above it.
  - Fixed after the landing: a stream chart had a value axis and grid lines that did not match its bands, on every stream and with no setting involved. A stream is now drawn without them, and without marks tied to a value, on the chart's page, on a slide, in a document and on paper. The editor offers no reference line for a stream, and a new range starts over its last two x values. What stays: the empty space where the axis was; an axis title written in a document's chart head is hidden with the axis; a range set to values by hand in the text is not drawn on a stream.
  - Report for the charts package, written here only (nothing was posted or changed in its repository):
    - Package and version: components-charts 6.0.0, `Area` with a `stackConfig`.
    - Fault: `Area` builds `stackScale` from `areaStackExtent(stackBands)`, separately from the chart's `yScale`. The chart's value axis, grid and marks use `yScale`, whose domain comes from the single values. For values 10, 20 and 30 in one stack the axis ends near 30 while the top of the stack stands for 60.
    - Setting `axes.y.domain` to the stack's range does not help, because the bands ignore `yScale`.
    - Atlas patch: with `offset: "none"`, return `yScale` when its domain contains the stack's range; otherwise keep the old scale.
    - Better in the package: let the value axis take its automatic domain from the stack, for every offset that has a readable axis, and draw bands and axis on one scale.
    - Also seen: `AutoChart` does not pass the series name to `Scatter`, and the read-out of an area's data point uses the field instead of the series' name.
- 2026-12-07: Product call 2026-12-07 (elabs-atlas-4b): the removal of the old chart dialog and the generic chart form moves from DG-555 to DG-557. The two items waited on each other: the dialog is the only visual editor for a chart written directly in a document, so it can go only after those charts are converted, and the conversion depends on DG-555. Until then a chart written directly in a document is still edited in the old dialog.
  - Proof for the reworded milestone: `chartCreateWalk` and `chartEditWalk` ran together on the hosted test server at e16509163, 122 of 122 checks. That commit is main 0d69d7c06 plus the stream chart fix (a2c024876) and the MCP chart tool fix (e16509163).
