---
type: "Roadmap Item"
title: "Chart walkthrough and Story scene"
description: "A chart carries one ordered walkthrough: each step saves which series are visible or in focus, the period shown, which notes, ranges and analytics appear, plus a title and narration. Steps animate from one to the next and play in the chart reader, as a scene in a Story, and as click-through in a document."
tags: ["roadmap", "DG-558"]
timestamp: "2026-12-07T11:51:01Z"
status: "planned"
depends_on: ["DG-554", "DG-555"]
mcp: "in-item"
---

# Chart walkthrough and Story scene

## Goal

A chart carries one ordered walkthrough: each step saves which series are visible or in focus, the period shown, which notes, ranges and analytics appear, plus a title and narration. Steps animate from one to the next and play in the chart reader, as a scene in a Story, and as click-through in a document.

## Why it matters

Diagrams and illustrations have walkthroughs and charts do not. A chart that is revealed step by step explains complex data far better than a static one, and only one competitor offers anything similar.

## Milestones

- [ ] Step authoring in the workbench: save the current view as a step, title, narrate, reorder, preview, play
- [ ] Chart reader plays the steps with forward, back, jump and a return to free exploring; transitions animate
- [ ] Chart as a Story scene type through the scene adapter contract, with one beat per step, static fallback and accessible description; thumbnails and Story PDF show each step
- [ ] A chart placed in a document offers click-through of its steps
- [ ] MCP: read and write steps

## Dependencies

- [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md)
- [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)
