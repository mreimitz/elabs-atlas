---
type: "Roadmap Item"
title: "Editing on the chart"
description: "Clicking a part of the chart is the main way to edit it: series, axes, headline, description, notes, ranges and markers are selected on the chart, get a small toolbar beside them, and can be dragged; notes and ranges are added with a tool or a double-click, and the period shown is dragged on a bar under the chart."
tags: ["roadmap", "DG-556"]
timestamp: "2026-12-07T10:37:17Z"
status: "planned"
depends_on: ["DG-555"]
mcp: "n/a: editing gestures only; the stored fields they write are covered by the chart asset kind's MCP tools"
---

# Editing on the chart

## Goal

Clicking a part of the chart is the main way to edit it: series, axes, headline, description, notes, ranges and markers are selected on the chart, get a small toolbar beside them, and can be dragged; notes and ranges are added with a tool or a double-click, and the period shown is dragged on a bar under the chart.

## Why it matters

Owner decision 2026-12-05: clicking the chart comes first and the settings panel follows. No competitor's editor lets authors work on the chart itself to this depth.

## Milestones

- [ ] Select any part by click or keyboard; the matching settings open; a toolbar beside the part offers its most used actions, including Make this the story for a series
- [ ] Headline and description are typed in place; series names in the description take their series colour
- [ ] Notes, ranges and markers: add by tool or double-click, drag the text, drag the pointing end, resize a range by its edges, delete by key; positions are stored as data values
- [ ] Period bar under the chart sets the time window; on phone width a covering note becomes a numbered key
- [ ] Works on the library as released through Atlas's own overlay; the library hand-off list is recorded in the item

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
