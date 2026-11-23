---
type: "Roadmap Item"
title: "Audience window: the connection state is proven by the audience"
description: "The audience window shows \"Reconnecting…\" only when the presenter is really gone and clears it on the presenter's first answer: a covered or backgrounded control window never raises the label, and a closed one raises it within about three seconds."
tags: ["roadmap", "DG-380"]
timestamp: "2026-11-23T12:40:51Z"
status: "done"
mcp: "n/a: the presenting channel between two browser windows, no hosted capability"
---

# Audience window: the connection state is proven by the audience

## Goal

The audience window shows "Reconnecting…" only when the presenter is really gone and clears it on the presenter's first answer: a covered or backgrounded control window never raises the label, and a closed one raises it within about three seconds.

## Why it matters

Reported in the review of 2026-11-20: with the audience in fullscreen the label appeared and stayed until Next Scene. Cause in src/story-player/present/channel.ts: the label depends on a presenter timer that browsers slow down in a hidden page, and the frame the presenter sends again on hello is dropped as a duplicate before it restores the connection. RS-34 item 5.

## Milestones

- [x] A repeated frame from the current presenter counts as heard and restores "connected" without being applied twice; a ping restores it when a frame is held
- [x] On silence the audience probes with hello and shows the label only when no answer arrives within a second limit: never for a slow presenter, within 3.5 s for a closed one
- [x] While connected the audience sends a heartbeat, so a presenter whose timer was slowed does not show "No audience window" when it returns
- [x] Channel tests on a fake clock: presenter timer stopped for 90 s while its message handler answers, the audience stays connected; presenter gone, the label appears within 3.5 s and clears on the first answer; each test fails without the change
- [x] One browser run with the audience in fullscreen over the control window for two minutes: the label never appears

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.5, option C (the visible window does the asking).
- Files: `src/story-player/present/channel.ts` (`SILENCE_MS`, the follower's `state` and `ping` cases, the presenter's answer to `hello`), `src/story-player/present/audience-window.tsx`, `src/story-player/present/labels.ts`, and the channel's existing tests.
- Order: first of the RS-34 items. No dependency and no open decision.
- Not in this item: a Web Lock or a worker timer for the presenter (only if the browser run shows the hidden control page frozen outright); remote audiences ([DG-371](../../DG-371-autoplay-remote-audience/item.md)).
