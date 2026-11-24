---
type: "Roadmap Item"
title: "Autoplay for unattended screens and a remote audience"
description: "A story can play by itself on a booth or lobby screen (a default duration, a per-scene override, loop, a pause control, switched on per session)."
tags: ["roadmap", "DG-371"]
timestamp: "2026-11-24T14:56:13Z"
status: "active"
depends_on: ["DG-364", "DG-367"]
mcp: "in-item"
---

# Autoplay for unattended screens and a remote audience

## Goal

A story can play by itself on a booth or lobby screen (a default duration, a per-scene override, loop, a pause control, switched on per session).

## Why it matters

Atlas has no auto-advance, and the audience window uses a BroadcastChannel, so it works only in the presenter's own browser. Owner decision 2026-11-21: this is last in the RS-32 order.

## Milestones

- [ ] Autoplay: story default and per-scene duration, loop, pause control, opt-in per session; nothing plays by itself otherwise

The follower device and the phone remote moved to [DG-455](../DG-455-phone-presenter-remote/item.md),
on hold (owner decisions 2026-11-24: kept for later). This item builds autoplay only.

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [rework plan](../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md) section 3.9. Contract: [autoplay](../../Research/RS-32-stories-rework/outputs/2026-11-24-contract-autoplay.md)
  (durations, the session, pause). Owner decision 2026-11-21: last
  in the order.
- Depends on [DG-364](../completed/DG-364-one-player/item.md) and
  [DG-367](../completed/DG-367-motion-one-stage/item.md).
