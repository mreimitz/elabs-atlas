---
type: "Roadmap Item"
title: "A follower device and a phone remote for a story"
description: "An audience on other devices can follow a presenter, and a phone can drive a running presentation (Continue, Back, Explore and Return) and shows the presenter notes, so the presenter is not tied to the laptop."
tags: ["roadmap", "DG-455"]
timestamp: "2026-12-06T19:29:05Z"
status: "blocked"
milestone: "Later"
depends_on: ["DG-371"]
mcp: "in-item"
---

# A follower device and a phone remote for a story

## Goal

An audience on other devices can follow a presenter, and a phone can drive a running presentation (Continue, Back, Explore and Return) and shows the presenter notes, so the presenter is not tied to the laptop.

## Why it matters

Moved out of DG-371 (owner decisions 2026-11-24, kept for later). The audience window hears the presenter over a BroadcastChannel, so it works only in the presenter's own browser; both need the server to pass the presenter's position on, which changes contract S16.

On hold (owner decision 2026-11-24): kept for later. Status `blocked` stands for the hold, since a
roadmap item has no `proposed` status; it comes back only when the owner lifts the hold.

## Milestones

- [ ] A follower on another device shows the presenter's scene, beat and transition; access is the story's own
- [ ] A phone can drive Continue, Back, Explore and Return and shows the notes

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Moved out of [DG-371](../completed/DG-371-autoplay-remote-audience/item.md) with its second and third
  milestones (owner decisions 2026-11-24). Before work starts the owner decides the transport
  (polling a short-lived live record, or push over the change stream, which is off in production
  until the DG-339 review), the follower's access and the remote's pairing and rights (raised
  2026-11-24).
