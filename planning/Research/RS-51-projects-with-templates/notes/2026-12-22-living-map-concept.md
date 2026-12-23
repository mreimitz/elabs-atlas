---
type: "Research Note"
title: "A project as a living map: map, timeline and research"
description: "A read-only picture of a project that shows where work happens, when, and which research led to it; what was measured, what is unproven, and why a small trial comes first."
tags: ["research", "note", "RS-51"]
timestamp: "2026-12-22T18:31:00Z"
status: "review"
---

# A project as a living map

The owner found the [chosen design](../outputs/prototypes/3-chosen-design/) still not good enough on screen and asked for a clearer concept that impresses a first-time visitor. Three versions followed on 2026-12-22, each answering the owner's questions about the one before.

## The concept

One project, three views of the same items:

- **Map: where.** The project's parts as an architecture picture. A part opens into its building blocks, then into one item.
- **Timeline: when.** Finished work by date. Open work has no dates, so "What is next" orders it by what waits for what, and marks the longest chain.
- **Research: why.** Each topic with its documents and the items it led to, and back again from each item.

A research project uses the same page: the question, what was asked, what tried to break the answer, what was decided and what it led to, with "If this were wrong" on each finding. "Any project" places parts typed by the visitor.

## The three versions

Each page opens in a browser on its own.

1. [First concept](../outputs/prototypes/5-living-map/01-first-concept.html): plan board, review and a guided first visit.
2. [Drill into parts](../outputs/prototypes/5-living-map/02-drill-into-parts.html): the map of Atlas, opened level by level.
3. [Map, timeline and research](../outputs/prototypes/5-living-map/03-map-timeline-research.html): the latest version, with the research project and any project.

The [sources](../outputs/prototypes/5-living-map/source/) of version 3 are kept beside it. `python3 build.py`, run in that folder, writes the page. `gen.py` to `gen4.py` made the data files from the planning folder; they are kept for reference, because one of their inputs, a list of file additions from git history, is not saved. Pictures are the `living-map-*` files in [renders](../outputs/renders/).

## How parts are placed

Positions are never stored. Groups become rows, outsiders stand at the side, and long groups fold or scroll. A person still has to name the parts and groups once.

## What was measured

All in Chromium, on the prototype of version 3:

- 72 generated project shapes, in sets with and without groups, at phone width and with long names: no overlapping boxes, no line through a box, no text below 11 px. Long names are cut off on many boxes (341 at desktop width, 299 at phone width, across the 72 shapes).
- 18 screens at 16 widths: 288 of 288 without a layout fault.
- 24 navigation checks and 8 flow checks passed.

## Limits

- The data is a snapshot of this repository on 2026-12-22, with finish dates taken from git history. An import carries no git history, and 38 early items have no exact date.
- 495 older items were given their part by a rule, not by a person.
- "Led to" means that an item names the research. 150 items name none.
- No screen reader check, no contrast measurement and no other browser.

## Is it useful to developers?

This is a judgement, not a finding; nobody outside the project has used it.

- Likely useful to a developer who runs many AI sessions and keeps plans in the repository: they lose track of what is happening, what waits for them and why something was built.
- Likely of little use, as the whole track is planned, to developers whose team already plans in an issue tracker.
- The picture is only worth opening while it is current, so refreshing it matters more than any single view.

The owner therefore chose a small read-only version first ([topic](../topic.md), decisions of 2026-12-22), used on Atlas for two weeks and shown to five developers before the rest is built.

# Citations

- [Topic](../topic.md), the [prototypes](../outputs/prototypes/5-living-map/) and their [renders](../outputs/renders/).
- [Redesign rationale](./2026-12-21-redesign-rationale.md), the design this concept answers.
- The measurements come from `ptest.mjs`, `w.mjs`, `nav.mjs` and `flow2.mjs` in the [sources](../outputs/prototypes/5-living-map/source/), run on 2026-12-22.
