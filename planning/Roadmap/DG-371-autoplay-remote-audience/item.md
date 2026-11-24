---
type: "Roadmap Item"
title: "Autoplay for unattended screens and a remote audience"
description: "A story can play by itself on a booth or lobby screen (a default duration, a per-scene override, loop, a pause control, switched on per session), and an audience on other devices can follow a presenter, with a phone as remote."
tags: ["roadmap", "DG-371"]
timestamp: "2026-11-24T03:00:10Z"
status: "planned"
depends_on: ["DG-364", "DG-367"]
mcp: "in-item"
---

# Autoplay for unattended screens and a remote audience

## Goal

A story can play by itself on a booth or lobby screen (a default duration, a per-scene override, loop, a pause control, switched on per session), and an audience on other devices can follow a presenter, with a phone as remote.

## Why it matters

Atlas has no auto-advance, and the audience window uses a BroadcastChannel, so it works only in the presenter's own browser. Owner decision 2026-11-21: this is last in the RS-32 order.

## Milestones

- [ ] Autoplay: story default and per-scene duration, loop, pause control, opt-in per session; nothing plays by itself otherwise
- [ ] A follower on another device shows the presenter's scene, beat and transition; access is the story's own
- [ ] A phone can drive Continue, Back, Explore and Return and shows the notes

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [rework plan](../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md) section 3.9. No contract yet: this item starts with one (durations, loop, the
  follower's access and transport), as RS-32 did for the others. Owner decision 2026-11-21: last
  in the order.
- Depends on [DG-364](../completed/DG-364-one-player/item.md) and
  [DG-367](../completed/DG-367-motion-one-stage/item.md).
