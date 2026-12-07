---
type: "Roadmap Item"
title: "Percent area charts in documents"
description: "An area chart in a document that is set to percent is drawn as shares that fill the plot to 100 percent, with an axis in percent, on the page, in print and in a published document. Until a chart can draw that, the document says so instead of drawing plain amounts."
tags: ["roadmap", "DG-576"]
timestamp: "2026-12-07T09:30:00Z"
status: "planned"
mcp: "n/a: documents already accept the percent setting through MCP, only its drawing changes"
---

# Percent area charts in documents

## Goal

An area chart in a document that is set to percent is drawn as shares that fill the plot to 100 percent, with an axis in percent, on the page, in print and in a published document. Until a chart can draw that, the document says so instead of drawing plain amounts.

## Why it matters

A document's chart dialog and its source text accept percent for an area chart, but the chart is drawn as plain amounts on top of each other. A reader who expects shares misreads it, and nothing on the page warns them.

## Milestones

- [ ] A percent area in a document draws each period as shares of 100 percent, with percent on the axis and both the share and the amount in the tooltip; a period whose total is zero draws nothing and does not break the chart
- [ ] The same holds in print and in a published document, and when a percent area is converted to a chart asset (DG-557)
- [ ] A drawing test fails when the shares are drawn as amounts; a hosted browser check reads the axis of a percent area in a document

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)

## Log

- 2026-12-07: Found while the stacked areas were fixed for DG-555. `src/document-editor/blocks/chart-head.ts` accepts `percent` for an area, and every stacked area is drawn as amounts. The new chart editor does not offer percent areas; a document's chart dialog and its source text do. Known limit of the release that brings the chart editor.
