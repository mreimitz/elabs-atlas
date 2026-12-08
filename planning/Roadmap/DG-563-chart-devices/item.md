---
type: "Roadmap Item"
title: "Chart devices: panels, reference marks, emphasis and computed text"
description: "Four devices work on every chart form where they make sense, instead of being separate chart types: split into panels by a column, reference lines, bands and two-colour fill against a threshold, emphasis of any single mark (a row, bar, cell, panel or point), and text that takes values from the data."
tags: ["roadmap", "DG-563"]
timestamp: "2026-12-08T01:46:47Z"
status: "planned"
depends_on: ["DG-555", "DG-556"]
mcp: "in-item"
---

# Chart devices: panels, reference marks, emphasis and computed text

## Goal

Four devices work on every chart form where they make sense, instead of being separate chart types: split into panels by a column, reference lines, bands and two-colour fill against a threshold, emphasis of any single mark (a row, bar, cell, panel or point), and text that takes values from the data.

## Why it matters

Owner yardstick 2026-12-05: twelve patterns of the component library mark the complexity an author must be able to build. Eight of the twelve are an ordinary chart plus these devices; with them authors compose new patterns without new product work.

## Milestones

- [ ] Panels: any line, area, bar or pie chart splits into panels by a column or by series, with shared or own scales, column count per width, sort order, a baseline series and a panel title that can carry a computed value
- [ ] Reference marks: a line or band at a value, a target per row, a shaded range across panels, and fill above and below a threshold in two colours; all draggable on the chart
- [ ] Emphasis: one or several marks become the story and the rest recede, on rows, bars, cells, panels, points and waterfall steps; set by click on the chart; a walkthrough step can change it
- [ ] Computed text: headline, subheader, notes, panel titles and key figures accept values from the data (largest, smallest, latest, change, gap to reference, name of the largest contributor) that update when the data changes; no model is called
- [ ] Rule-based headline suggestions offered from the data and the emphasis, always editable; MCP can set every device

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)
- [DG-556](/Roadmap/completed/DG-556-chart-on-chart-editing/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
