---
type: "Roadmap Item"
title: "One-time conversion of existing charts"
description: "Every chart stored inside a document, in either of today's two forms, is converted once into a chart asset kept under that document; documents render the same before and after, and the two old forms and their code are removed."
tags: ["roadmap", "DG-557"]
timestamp: "2026-12-07T23:32:03Z"
status: "active"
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
- [ ] A percent area in a document is still drawn as shares of 100 percent after it is converted to a chart asset (moved here from DG-576)
- [ ] Conversion runs as a migration with a revision per document, is repeatable, and can be undone by restoring the previous revision
- [ ] The inline chart form, the chart block form, their parsers and MCP paths are removed; the MCP reference and skills name only the chart asset
- [ ] The old chart dialog and the generic chart form are removed, after the conversion, once nothing opens them (moved here from DG-555)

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
