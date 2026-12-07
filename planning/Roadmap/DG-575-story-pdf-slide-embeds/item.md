---
type: "Roadmap Item"
title: "Story PDF draws what is placed on a slide"
description: "A story's PDF draws the charts, diagrams and other assets placed on its slides, as the player shows them, instead of only their captions. Each is drawn at the revision the story pins, and only when the person who asked for the PDF may read it."
tags: ["roadmap", "DG-575"]
timestamp: "2026-12-07T13:10:34Z"
status: "planned"
depends_on: ["DG-554"]
mcp: "n/a: no new capability, the story's existing PDF export draws more"
---

# Story PDF draws what is placed on a slide

## Goal

A story's PDF draws the charts, diagrams and other assets placed on its slides, as the player shows them, instead of only their captions. Each is drawn at the revision the story pins, and only when the person who asked for the PDF may read it.

## Why it matters

Stories are handed out as PDF. Today a chart or diagram placed on a slide is missing there and only its caption is printed, so the handout loses the evidence the slide was made for.

## Milestones

- [ ] The PDF render service may read the assets a story's slides place, at the pinned revision and with the rights of the person who asked for the PDF; an asset that person may not read prints as the neutral restricted placeholder
- [ ] The print page draws every kind that can be placed on a slide, charts with their sheet and diagrams with the figure renderer, and is ready only after all of them are drawn
- [ ] A hosted browser check exports a story with a placed chart and a placed diagram to PDF and finds both drawn; a check with a reader without access finds no title or data; a diagram placed on a slide prints with its own theme's picture (added to `themedDiagramWalk`, from [DG-569](/Roadmap/DG-569-design-pictures-resolve-through/item.md))

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)

## Log

- 2026-12-07: Split out of DG-554 (product call, charts track). Placing a chart on a slide showed that the story's print page draws no slide embed, diagrams included. Drawing them needs the PDF render service to be allowed to read the placed assets, which is a permission change of its own.
