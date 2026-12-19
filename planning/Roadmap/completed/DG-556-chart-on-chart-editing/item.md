---
type: "Roadmap Item"
title: "Editing on the chart"
description: "Clicking a part of the chart is the main way to edit it: series, axes, headline, description, notes, ranges and markers are selected on the chart, get a small toolbar beside them, and can be dragged; notes and ranges are added with a tool or a double-click, and the period shown is dragged on a bar under the chart."
tags: ["roadmap", "DG-556"]
timestamp: "2026-12-19T10:06:45Z"
status: "done"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Editing on the chart

## Goal

Clicking a part of the chart is the main way to edit it: series, axes, headline, description, notes, ranges and markers are selected on the chart, get a small toolbar beside them, and can be dragged; notes and ranges are added with a tool or a double-click, and the period shown is dragged on a bar under the chart.

## Why it matters

Owner decision 2026-12-05: clicking the chart comes first and the settings panel follows. No competitor's editor lets authors work on the chart itself to this depth.

## Milestones

- [x] Select any part by click or keyboard; the matching settings open; a toolbar beside the part offers its most used actions, including Make this the story for a series
- [x] Headline and description are typed in place; series names in the description take their series colour
- [x] Notes, ranges and markers: add by tool or double-click, drag the text, drag the pointing end, resize a range by its edges, delete by key; positions are stored as data values
- [x] Period bar under the chart sets the time window; on phone width a covering note becomes a numbered key
- [x] Works on the library as released through Atlas's own overlay; the library hand-off list is recorded in the item

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Acceptance criteria

1. While a chart is edited, a click on a series, an axis, a mark, a text, a panel, a figure or an empty spot of the plot selects it, opens its settings on the right and shows its tools beside it. Every one of them is also reached by Tab and Enter. A tool that the form cannot draw is not offered.
2. The headline and the description are typed where they stand. Enter or leaving the field keeps the text, Escape does not.
3. A note, a range and a reference line are added by a tool or a double click, dragged, moved with the arrow keys and removed with Delete. The file holds values of the data, never pixels, so a mark stays at its value at every width.
4. One drag is one step of Undo.
5. The period set on the bar is stored in the chart. Readers, stories, boards, figures and rules see only that period. All rows stay in the file.
6. On a phone a note that would lie over a data line is a number, with its text under the chart.
7. A chart that is only read carries no editing marks.
8. An assistant can do the same through the `chart` tool.

## Product calls (2026-12-08, chart track)

- **The period is the root key `window: { from, to }`.** `period` is already a root key of key-figure cards. An end at the edge of the data is stored open, so later rows appear by themselves. A walkthrough step without a period of its own shows the chart's; a step can widen it by naming its ends. The value axis covers what the chart and all its steps show together. The data download keeps every row.
- **A note's text has its place as values, `textAt: { x, y }`,** the middle of the text. Without it Atlas places the text. Rejected: offsets in pixels or as a share of the width, because the text would leave its point at another width.
- **With a step open, an edit on the chart writes to that step** (period, Make this the story). Otherwise it writes to the chart. What is seen is what changes.
- **Texts type on one click; a text part is selected first,** because it can also be moved and removed.
- **"By tool" means three places:** the Add menu of the settings, the toolbar of the chart itself (a click on an empty spot of the plot), and Add note in a series' toolbar. A new range lies on the value axis, a tenth of the values shown on either side of the middle, so that its edges can be dragged; its axis is changed in the settings.
- **The toolbar repeats actions of the settings panel.** The rule "never two entries to the same action on one screen" speaks against it; this item's first milestone asks for it.
- **The toolbar has no colour and no axis range.** A chart has no stored colour per series and no stored axis range today. Neither is added here.
- **Series names in the description** are coloured as whole words, the longest name first, with the same capitals, and only when colour tells two or more series apart. Names of one character are skipped. This applies wherever a chart is drawn, so existing charts whose description names a series change.
- **While a chart is edited, its drawing and its marks appear at once.** Every change of the period is a new drawing, and an entry animation each time would flicker. Play and readers keep the animation.
- **Editing marks exist only in the editor.** The overlay stands around a drawing only when something can be selected, so boards, stories and documents are drawn as before.
- **A range is not moved as a whole.** Its two edges do that, and a press inside it selects what lies there.

## What each form supports

| Form | Reference line | Range | Note | Period bar |
| --- | --- | --- | --- | --- |
| line | yes | yes | yes | yes |
| area, stacked-area, area-against-threshold, columns, bars, ranked-bars, grouped-bars, stacked-bars, bars-against-reference | yes | yes | no | yes |
| stream | no | along x | no | no |
| scatter | no | no | no | yes |
| rank-over-time, calendar, candlestick, radar, two-point-rows, pie, donut, treemap, unit-chart, waterfall, histogram, box, strip, heat-grid, funnel, filled-map, key-figure, and the key-figure cards | no | no | no | no |

- The period bar shows when there are more than two x values and x is a date or a number. For line and area, x may also be text.
- Texts are typed in place on every form.
- A series is selected by a click on its drawing on line, area, columns, bars, stacked bars, stream and heat grid. On scatter and radar it is selected in the legend or by its button.
- A tool that a form does not support is not shown there. Marks on more forms are [DG-563](/Roadmap/completed/DG-563-chart-devices/item.md).

## Hand-off list for the component library

Atlas does all of this with its own overlay on the library as released. These would let it drop code:

- A drag callback and a selection hook for annotations and chart parts.
- A datapoint click on scatter, radar and candlestick, and the series' key on the drawn bars, areas and lines.
- The plot area marked in the page. Atlas finds it by its transparent background today.
- Children or scales on `AutoChart`, so that marks can be drawn inside it.
- A switch for the entry animation. The preview provider stops it only for the time series charts.
- The focusable plot takes the arrow keys after a mouse press; an editor needs them for the selected mark.
- Plain upright stacked bars get a value axis made for single values and not for their sums, so tall stacks are cut off. Atlas passes its own axis range.
- Line and area charts keep their first value axis when the data changes.
- Highlight, period and zoom as stored state.
- A highlighted series, value labels on bars and hatching in the chart specification; checked custom colours.
- Language and date pattern per chart; a published schema of the fields.

## Log

- 2026-12-08: Built on the released library. New stored fields: `window` on a chart and `textAt` on a note (`docs/chart-format.md`, `schema/chart.v1.json`).
  - Code: `src/chart/chart-plot-overlay.tsx`, `src/chart/chart-plot-geometry.mjs`, `src/chart/chart-editor-toolbar.tsx`, `src/chart/chart-period-bar.tsx`, `src/chart/chart-sheet-text.tsx`, `src/chart/chart-mark-keys.mjs`.
  - The `chart` tool has the operations `addMark`, `setMark`, `removeMark`, `setEmphasis` and `setWindow` (MCP contract 4.56.0). The `mcp` field said "editing gestures only"; the period and the note's place are new stored fields, so it is now "in-item".
  - Two faults of existing charts were found and corrected. Stacked bars were cut off at the top on sheets, boards, stories and in documents; they now have their full height. A line chart ignored a stored grid or axis title setting; it now draws it.
  - Two gaps were found by the browser script: a click on an empty spot of the plot selected nothing, and the chart's own toolbar never showed.
  - The Add menu now offers only the marks a form draws. Before, it also offered a note on stream, area and bar charts. The sheet has never drawn a note there: it was stored, read out to a screen reader and not visible. The check in `chartStoryWalk` that expected a note in a stream's menu was therefore changed to expect a range and nothing else. Stored notes are kept. Drawing marks on more forms is DG-563.
  - Proof on a hosted server: the new step `chartOnChartWalk` (mouse, keyboard, phone width, Light and Dark) and the eight existing chart steps it reaches are green; `chartStoryWalk` was run again after the change above. Not tried: a touch device, a real screen reader, the assistant's chart picture with a running render service.
