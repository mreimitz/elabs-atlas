---
type: "Roadmap Item"
title: "Motion in the player: one stage, transitions for every scene kind"
description: "The player keeps one stage with a leave and an enter layer across every scene change, for every scene kind and in the audience window. The transition is resolved from connection, scene, story, the design's meaning map and the design's stage, and plays mirrored on Back and Return."
tags: ["roadmap", "DG-367"]
timestamp: "2026-11-22T10:21:22Z"
status: "done"
mcp: "in-item"
---

# Motion in the player: one stage, transitions for every scene kind

## Goal

The player keeps one stage with a leave and an enter layer across every scene change, for every scene kind and in the audience window. The transition is resolved from connection, scene, story, the design's meaning map and the design's stage, and plays mirrored on Back and Return.

## Why it matters

Measured in the running app on 2026-11-21: a scene change is one 160 ms opacity animation with no outgoing scene. The transition engine that exists (slide-motion.ts) never runs because the player mounts each slide as a deck of one. The owner asked for transition options; the RS-32 motion contract defines them.

## Milestones

- [x] Port scripts/spikes/rs32/morph into the adapter harness with two real slide scenes; its 15 checks pass there
- [x] The stage keeps two layers for slide, diagram, illustration, document excerpt, image, demo and video scenes; quick steps never leave more than one leave layer
- [x] Resolution passes the 15 cases of transition-resolution.cases.json; Back and Return play the mirrored transition
- [x] The design's motion block takes exits, speeds, easings and meaning; story_contract returns them; setTransition passes its four fixtures
- [x] Transition pickers with hover preview in the Design area, the story settings and the scene inspector
- [x] Reduced motion and render mode play nothing; presenter and audience window show the same transition; one walk step in the running app

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [motion contract](../../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-motion.md) sections 1 to 4 and 8 to 10; [operations contract](../../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-operations.md) (setTransition); [spike note](../../../Research/RS-32-stories-rework/outputs/2026-11-21-stage-spike.md).
- Fixtures: `tests/fixtures/stories-rework/motion/transition-resolution.cases.json`, `tests/fixtures/stories-rework/motion/motion.design.yaml`,
  `tests/fixtures/stories-rework/operations/transition-*` and their refusals.
- Design decision taken in the contract: the player's stage keeps two layers for every scene
  kind (option B), not a shared `SlideStage` for runs of slides (option A).
- The spike ran outside Atlas only; this item's first milestone repeats its 15 checks on the
  adapter harness (`tests/story-player/slide-harness/adapter.html`).
