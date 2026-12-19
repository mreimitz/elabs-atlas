---
type: "Roadmap Item"
title: "Driver trees and hierarchy charts"
description: "A driver tree is a chart form: a hierarchy in the data where each parent is computed from its children by sum, difference or product, drawn as metric cards with a small line and change, with the operator on each connector and the largest driver marked. Plain tree, flow and network forms use the same data-first editing."
tags: ["roadmap", "DG-565"]
timestamp: "2026-12-19T10:06:45Z"
status: "planned"
depends_on: ["DG-555", "DG-563"]
mcp: "in-item"
---

# Driver trees and hierarchy charts

## Goal

A driver tree is a chart form: a hierarchy in the data where each parent is computed from its children by sum, difference or product, drawn as metric cards with a small line and change, with the operator on each connector and the largest driver marked. Plain tree, flow and network forms use the same data-first editing.

## Why it matters

Product call 2026-12-05 under the owner's delegation: a tree whose numbers come from data is a chart, not a hand-drawn diagram, so it gets data, checks and walkthrough. The owner named the driver tree as part of the complexity yardstick.

## Milestones

- [ ] Hierarchy data in the grid (item, parent, operator, values over time); parents computed; errors shown where the tree does not add up
- [ ] Driver tree form: metric card per node, operator on the connector, top-down or left-to-right, largest driver emphasised and nameable in the headline
- [ ] Walkthrough steps open one branch at a time and focus a node; readers get the authored order first, free expanding second; on narrow widths the tree becomes an indented list
- [ ] Flow (sankey), funnel, plain tree and network offered as forms of the same group; MCP covers the forms

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)
- [DG-563](/Roadmap/completed/DG-563-chart-devices/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
