---
type: "Roadmap Item"
title: "Chart data: file upload and column roles"
description: "Authors bring data by uploading a CSV or Excel file as well as by pasting; the grid shows each column's type and role, lets the author set what goes across, what is a series, what colours and what sizes, set formats and language, and add a computed column. Data is stored and versioned with the chart."
tags: ["roadmap", "DG-559"]
timestamp: "2026-12-05T15:40:31Z"
status: "planned"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Chart data: file upload and column roles

## Goal

Authors bring data by uploading a CSV or Excel file as well as by pasting; the grid shows each column's type and role, lets the author set what goes across, what is a series, what colours and what sizes, set formats and language, and add a computed column. Data is stored and versioned with the chart.

## Why it matters

Owner decision 2026-12-05: paste and file upload in the first release. Clear column roles remove the most common reason a chart comes out wrong.

## Milestones

- [ ] Upload CSV and Excel with sheet choice, separator and header detection, and a clear report of what was read and what was skipped
- [ ] Column types detected and shown; roles set per column; number and date formats and the chart's language set here
- [ ] Computed column from a small safe formula set; errors shown per cell
- [ ] Limits enforced with plain messages; MCP can set data and roles

## Dependencies

- [DG-555](/Roadmap/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
