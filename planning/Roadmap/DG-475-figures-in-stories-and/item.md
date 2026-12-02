---
type: "Roadmap Item"
title: "Figures in stories and slides"
description: "A story beat or a scroll position drives a figure through its assembly and its hero move, a slide embeds a figure by reference, and a figure that leaves the stage stops."
tags: ["roadmap", "DG-475"]
timestamp: "2026-12-02T05:29:39Z"
status: "planned"
depends_on: ["DG-474", "DG-290"]
mcp: "in-item"
release: "unscheduled"
---

# Figures in stories and slides

## Goal

A story beat or a scroll position drives a figure through its assembly and its hero move, a slide embeds a figure by reference, and a figure that leaves the stage stops.

## Why it matters

Owner direction of 2026-11-29 (RS-15): illustrations stay standalone assets that stories and slides reference. The live figure has to expose progress and states to those hosts without the hosts owning it.

## Milestones

- [ ] Host contract on the figure: a progress value from 0 to 1 (assembly, then the hero move), a named state per part, the action event and the turntable mode; while driven the figure plays nothing of its own (check: unit tests)
- [ ] Illustration scene adapter: beats map to progress or to a named state; going back shows the settled figure; a figure that leaves the stage is stopped and hidden (reconciled with DG-290, which owns the adapter)
- [ ] Slide embed by reference; a static slide export shows the still
- [ ] Story tools, solo and last: a beat can target a figure progress or state through MCP; documented row and contract version
- [ ] Browser proof in hosted mode: one story with a figure scene, stepped forward and back

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)

## Steps and checks

Each milestone above is one bounded deliverable that ends in a commit. Implementers check their own work with direct `node --test` runs of the test files they wrote or changed and report at once. The orchestrator runs one `pnpm gate` on the merged result, and the browser proof milestone runs once, at the end of the item, not per deliverable (owner preference: full browser and app checks only at the end of larger work).

- Milestone 1 is inside the live runtime and comes first. Milestones 2 and 3 are disjoint and may run side by side. Milestone 4 touches the story tools and `docs/managed-mcp.md`: solo and last. Milestone 5 is the one browser proof.

## Inputs

- [Live figure engine concept](../../Research/RS-15-illustration-assets/outputs/2026-11-29-live-figure-engine-concept.md), section "Host contract".

## Boundaries

- [DG-290](../completed/DG-290-native-scene-adapters/item.md) owns the illustration scene adapter. This item extends it; it does not build a second one. It is a dependency, so this item is not ready until DG-290 is retired.
- A story references a figure; it never copies it, changes its source or invents part ids.
- Only the outgoing and the incoming figure exist on a stage; every other one is stopped and hidden.

## Delivery track

[Line figures and live figures: order and how one orchestrator runs it](../plans/2026-11-29-line-figures-plan.md).
