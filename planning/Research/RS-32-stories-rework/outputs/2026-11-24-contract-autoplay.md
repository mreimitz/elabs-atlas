---
type: "Research Output"
title: "Contract: autoplay"
description: "How long each scene shows when a story plays by itself, where that is written, how a session turns autoplay and loop on without changing the story, and the pause control. The owner answered both open questions on 2026-11-24."
tags: ["research", "output", "RS-32", "contract"]
timestamp: "2026-12-06T19:29:05Z"
status: "review"
---

# Contract: autoplay

Date: 2026-11-24. Base a04962ff. Binding for DG-371: the owner answered both open questions on
2026-11-24 (sections 2 and 3). Plan: [rework plan](2026-11-21-stories-rework-plan.md) section 3.9 (story
default in seconds, per-scene override, loop, pause; opt-in per session; nothing plays by itself
otherwise). The follower device and the phone remote are not part of this contract: they moved to DG-455,
on hold (owner decisions 2026-11-24).

## 1. Durations: where they are written

A duration is a whole number of seconds from 1 to 300, the bounds a diagram walkthrough step
already uses (`docs/dialect-v1.md`). A duration is set in two places; the first that is set wins:

1. the scene: a slide header's `duration=<seconds>`, or `duration:` on a native scene's envelope
   entry;
2. the story: `defaults.duration` in the front matter, next to `defaults.transition`;
3. otherwise 8 seconds.

A value outside 1 to 300, or not a whole number, is the warning L-414 in the `story` stage and the
scene falls back to the next place in the list. A duration never starts anything: it is read only by a session
that asked for autoplay (section 2).

**A scene's duration covers the whole scene.** A scene with builds splits it in equal shares
over its presses (the entry counts as the first press), never shorter than one second each: a
slide of 12 seconds with two builds shows each of its three states for 4 seconds. This matches
how a diagram walkthrough shares a step's duration among its flows.

The manifest carries both, each optional and absent when not set: `defaults.duration` and a
scene's `duration`. The player computes the fallback, as it does for transitions.

## 2. The session: autoplay and loop are turned on per session

A story is never changed to make it play by itself. The session asks for it in its address:

| Address | Meaning |
|---|---|
| `#story/<id>[/<scene>]&autoplay` | play the default route once from the scene (or its first stop), stop on the last stop |
| `#story/<id>[/<scene>]&autoplay=loop` | the same, and after the last stop's time start again at the route's first stop |
| `…&route=<route id>` | as everywhere: play that route instead of the default |

Anything else plays nothing by itself. Autoplay follows the route's stops with Continue only: it
never takes a detour or a go-to, and a scene the reader may not read stays its placeholder for
its duration. It reads the manifest as the audience window does (`mode=explore`, no presenter
notes). It plays the same transitions as a presenter's step (motion contract section 2);
reduced motion gives `none` and keeps the timing.

**Surface.** The audience window's surface: the stage at full viewport, no notes, no reader bar.
**Decided (owner, 2026-11-24):** a person starts it from an entry "Play automatically" in the
menu that holds the other ways to play, and no new button. Since the owner ruling of 2026-11-22
the story page has no Play caret: Rehearse is an item of the document bar's More menu. "Play
automatically" sits beside it there (the wide bar's More and the compact bar's options menu;
the owner confirmed this placement on 2026-11-24). It
plays once and stops on the last stop; `&autoplay=loop` in the address asks for a loop.

## 3. Pause and the visitor's own steps

**Decided (owner, 2026-11-24)** as proposed:

- one bare icon button, bottom right of the stage, shown when the pointer moves and hidden after
  3 seconds of no movement; its name and key in the tooltip: "Pause (Space)" / "Play (Space)";
- Space toggles pause; the arrows step once and the timer starts again for the scene reached;
  Escape leaves autoplay for the story page;
- a hidden tab keeps its timer (a booth screen is often behind another window); nothing else
  pauses it.

The remaining time of the current scene is shown nowhere but as a thin progress line under the
stage, so a visitor knows the screen will move on.

## 4. MCP

In-item. The story tool's `write` verb gains an operation `setDuration` (`target`: `{scene: id}`
or `"story"`, `seconds`: 1 to 300 or `null` to remove), writing a slide's header key, a native
scene's `duration:` or the story's `defaults.duration`, like `setTransition`. The guide row, the
skill reference and the contract version bump ship with it. Autoplay is a viewing session in a
browser; it gets no MCP tool (an MCP client reads the story with `read`).

## 5. Fixtures

`tests/fixtures/stories-rework/autoplay/`: a story with `defaults.duration`, a slide with
`duration=`, a native scene with `duration:`, an out-of-range value, and `timing.cases.json`
(scene, presses, expected seconds per press) for the share rule of section 1.

# Citations

- [Stories rework plan](2026-11-21-stories-rework-plan.md), section 3.9.
- [Contract: motion](2026-11-21-contract-motion.md), section 2 (which transition plays).
- [Dialect v1](../../../../docs/dialect-v1.md), the diagram walkthrough's step `duration`.
- [Story envelope](../../../../docs/story-envelope.md), scene keys.
- [DG-371](../../../Roadmap/completed/DG-371-autoplay-remote-audience/item.md) and
  [DG-455](../../../Roadmap/DG-455-phone-presenter-remote/item.md).
