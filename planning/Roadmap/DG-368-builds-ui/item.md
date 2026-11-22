---
type: "Roadmap Item"
title: "Builds: build mode, beat scrubber, exit effects and timing"
description: "An author sets what appears, in which order and how, by clicking: a Build mode with numbered badges, a list to reorder and group steps, an effect and a behaviour per step, speed, delay and easing from the design, and a scrubber that shows the slide at any beat. Diagram scenes get the same list for their steps."
tags: ["roadmap", "DG-368"]
timestamp: "2026-11-22T10:20:33Z"
status: "active"
depends_on: ["DG-366"]
mcp: "in-item"
---

# Builds: build mode, beat scrubber, exit effects and timing

## Goal

An author sets what appears, in which order and how, by clicking: a Build mode with numbered badges, a list to reorder and group steps, an effect and a behaviour per step, speed, delay and easing from the design, and a scrubber that shows the slide at any beat. Diagram scenes get the same list for their steps.

## Why it matters

The grammar for builds exists (reveal, only, animate, fragments) and has no interface; the editor always shows the last beat. Slides.com's fragments panel is the model (RS-32 plan 3.5, motion contract section 6).

## Milestones

- [x] Build keys exit, speed, delay and easing compile; build-attributes fixtures and build-beats cases pass
- [x] setBuild and setBuildOrder pass their fixtures and refusals; both are in story_write and the guide
- [ ] Build mode: click to add or remove, numbered badges, drag to reorder, with previous, effect and behaviour per step, clear builds
- [x] Beat scrubber under the canvas; exit effects play in the player
- [x] Steps of a diagram or illustration scene can be added, renamed, reordered and removed in the UI (setSceneBeats with its own fixtures)

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [motion contract](../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-motion.md) section 6; [operations contract](../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-operations.md) (setBuild, setBuildOrder, and the gap it names:
  setSceneBeats gets its own fixtures in this item); [rework plan](../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md) section 3.5.
- Fixtures: `tests/fixtures/stories-rework/motion/build-attributes*`, `tests/fixtures/stories-rework/motion/build-beats.cases.json`,
  `tests/fixtures/stories-rework/operations/build-set.*`, `build-order.*` and their refusals.
- Depends on [DG-366](../completed/DG-366-element-identity/item.md): a build on a primitive needs its id.
