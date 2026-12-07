---
type: "Roadmap Item"
title: "Map charts"
description: "A filled map is a chart form: regions coloured by a value in steps or a continuous scale, with optional sized symbols, place labels, an inset, emphasis of regions and notes, joined to the data by a region code or name with unmatched rows listed."
tags: ["roadmap", "DG-566"]
timestamp: "2026-12-07T10:37:17Z"
status: "planned"
depends_on: ["DG-555"]
mcp: "in-item"
---

# Map charts

## Goal

A filled map is a chart form: regions coloured by a value in steps or a continuous scale, with optional sized symbols, place labels, an inset, emphasis of regions and notes, joined to the data by a region code or name with unmatched rows listed.

## Why it matters

The owner named the filled map in the complexity yardstick. Where something happens is one of the basic stories and every editorial competitor offers maps.

## Milestones

- [ ] Border data chosen and recorded: one open global source for countries and for first-level regions of every country, with licence, attribution, size, update route and the handling of disputed borders; served by Atlas itself, loaded per country on demand
- [ ] World countries map and a regions map for any single country (owner decision 2026-12-05), with region matching by code or name, a list of rows that did not match and a one-click fix
- [ ] Colour in steps or continuous with a readable key; no-data styling; fit to the regions that have data; symbols, labels, inset; emphasis and notes on regions
- [ ] Walkthrough steps move and zoom between regions; on narrow widths the key moves below and notes become a numbered key
- [ ] Further and finer region sets are added as data files without product changes; published self-contained pages carry only the borders they show; MCP covers the form

## Dependencies

- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
