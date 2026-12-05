---
type: "Roadmap Item"
title: "Chart checks"
description: "The workbench checks a chart as it is made and says in plain words what to fix: unreadable on a phone, colours that cannot be told apart, no description for screen readers, no source, a truncated axis that exaggerates, too many series, and a form that does not fit the data."
tags: ["roadmap", "DG-561"]
timestamp: "2026-12-05T15:40:34Z"
status: "planned"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Chart checks

## Goal

The workbench checks a chart as it is made and says in plain words what to fix: unreadable on a phone, colours that cannot be told apart, no description for screen readers, no source, a truncated axis that exaggerates, too many series, and a form that does not fit the data.

## Why it matters

Enterprise charts must be trustworthy and accessible without a specialist reviewing each one. No competitor checks more than colour.

## Milestones

- [ ] Check set defined with severity and a one-click route to the fix for each
- [ ] Checks run live in the workbench and are listed in one panel with a count
- [ ] A folder can require that blocking checks pass before a chart is published; MCP returns the same check results

## Dependencies

- [DG-555](/Roadmap/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
