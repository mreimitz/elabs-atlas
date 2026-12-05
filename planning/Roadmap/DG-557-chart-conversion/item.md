---
type: "Roadmap Item"
title: "One-time conversion of existing charts"
description: "Every chart stored inside a document, in either of today's two forms, is converted once into a chart asset kept under that document; documents render the same before and after, and the two old forms and their code are removed."
tags: ["roadmap", "DG-557"]
timestamp: "2026-12-05T15:40:27Z"
status: "planned"
depends_on: ["DG-554", "DG-555"]
mcp: "in-item"
---

# One-time conversion of existing charts

## Goal

Every chart stored inside a document, in either of today's two forms, is converted once into a chart asset kept under that document; documents render the same before and after, and the two old forms and their code are removed.

## Why it matters

Owner decision 2026-12-05: convert all once, so one format and one editor remain. Leaving old forms means two editors forever.

## Milestones

- [ ] Inventory of every stored chart with its form, type and unknown keys; a dry run reports what would change without writing
- [ ] Conversion proven on copies of real documents: rendered output compared before and after, with every difference listed and resolved or accepted by the owner
- [ ] Conversion runs as a migration with a revision per document, is repeatable, and can be undone by restoring the previous revision
- [ ] The inline chart form, the chart block form, their parsers and MCP paths are removed; the MCP reference and skills name only the chart asset

## Dependencies

- [DG-554](/Roadmap/DG-554-chart-asset-kind/item.md)
- [DG-555](/Roadmap/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
