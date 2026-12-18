---
type: "Roadmap Item"
title: "Table charts: rows with small charts in cells"
description: "A table is a chart form: one row per item, with columns that show text, numbers, a change with direction, a bar, a small line, a target bar and a status, with sorting fixed by the author, row emphasis and the same frame, notes and walkthrough as any chart."
tags: ["roadmap", "DG-564"]
timestamp: "2026-12-07T10:37:17Z"
status: "active"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Table charts: rows with small charts in cells

## Goal

A table is a chart form: one row per item, with columns that show text, numbers, a change with direction, a bar, a small line, a target bar and a status, with sorting fixed by the author, row emphasis and the same frame, notes and walkthrough as any chart.

## Why it matters

The scorecard pattern in the owner's yardstick is a table of small charts. Without it authors rebuild it by hand from many separate charts, and a table is often the clearest way to tell a ranked story.

## Milestones

- [x] Table form with column kinds: text, number, change with arrow and tone, bar, small line with optional comparison line, target bar, status
- [x] Author sets column order, widths, the sort and which row is the story; on narrow widths chosen columns drop or the row becomes a card
- [x] Works as a part in a combined chart; walkthrough steps can focus a row or a column; MCP covers the form

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Log

- 2026-12-18: Built. A chart gets a `table` (columns of seven kinds, a sort, what a phone shows); the form `table-with-small-charts` draws it as the whole chart and a chart part of that form draws it beside other parts. The emphasis sets apart a row, a column or one cell, and a walkthrough step does the same with its own emphasis. The inspector edits the columns, the sort and the narrow width; MCP sets the table with the `setTable` operation of `atlas_chart`, and the form has a starter. A bad column kind and a key the data lacks have their own check codes. Product calls are in the concept (RS-42, "Table round").
  - Checks: the chart unit tests the change reaches, the typecheck, the MCP capability snapshot and skill reference, the UI audit, and the browser walk step `chartFormsWalk` (a table in a document, on a desktop and on a phone).
