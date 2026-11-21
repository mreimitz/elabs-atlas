---
type: "Roadmap Item"
title: "Auto-animate: morph paired elements between scenes"
description: "Duplicate and animate works end to end: duplicate a slide, move, resize or recolour its elements, and Play shows each paired element travelling to its new place, size and style, forward, back and after a detour, with text never stretched."
tags: ["roadmap", "DG-369"]
timestamp: "2026-11-21T14:03:18Z"
status: "planned"
depends_on: ["DG-366", "DG-367", "DG-368"]
mcp: "n/a: uses duplicateScene and setBuild of the identity and builds items; no new hosted capability"
---

# Auto-animate: morph paired elements between scenes

## Goal

Duplicate and animate works end to end: duplicate a slide, move, resize or recolour its elements, and Play shows each paired element travelling to its new place, size and style, forward, back and after a detour, with text never stretched.

## Why it matters

The owner named the missing object and morph logic on 2026-11-21. Today auto-animate matches only elements with an id, stretches text with a non-uniform scale, pairs with the previous slide in source order instead of the scene actually left, and never plays in the player.

## Milestones

- [ ] Auto plays on the stage of the motion item with the identity item's pairing; place by translate, size by width and height, style interpolated
- [ ] Pairing follows the step actually taken (route, detour, go-to, back)
- [ ] Per-element speed, delay and easing from setBuild apply to the morph
- [ ] Duplicate and animate in the storyline and the filmstrip
- [ ] Browser proof: at the midpoint the paired box is between its places, its transform has no scale, its fill is between the two fills; mirrored on Back

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [motion contract](../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-motion.md) sections 2 (auto) and 5; [identity contract](../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-element-identity.md) sections 5 to 7; [spike note](../../Research/RS-32-stories-rework/outputs/2026-11-21-stage-spike.md).
- Reference: `scripts/spikes/rs32/morph/` (the morph and its measurement).
- Depends on [DG-366](../completed/DG-366-element-identity/item.md) (pairing, duplicateScene),
  [DG-367](../DG-367-motion-one-stage/item.md) (the stage) and
  [DG-368](../DG-368-builds-ui/item.md) (speed, delay, easing keys).
