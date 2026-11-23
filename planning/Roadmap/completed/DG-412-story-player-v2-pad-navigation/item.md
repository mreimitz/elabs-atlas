---
type: "Roadmap Item"
title: "Story player v2: one bar, the pad and two-direction navigation"
description: "Reading and presenting look like the v2 target: one bar above the scene and one line below, a pad that shows the four directions (along the route, down into a detour, up out of it), and a presenter view without panels or splitters."
tags: ["roadmap", "DG-412"]
timestamp: "2026-11-23T02:07:43Z"
status: "done"
depends_on: ["DG-411"]
mcp: "n/a: a player layout over the existing session manifest; no new hosted capability"
---

# Story player v2: one bar, the pad and two-direction navigation

## Goal

Reading and presenting look like the v2 target: one bar above the scene and one line below, a pad that shows the four directions (along the route, down into a detour, up out of it), and a presenter view without panels or splitters.

## Why it matters

Measured on 2026-11-22 at 1440x900: the reader stacks five bars and shows the draft state three times, the presenter has twelve controls in six bordered panels with three splitters, detours have no visible way in, and the right arrow does nothing on a diagram scene.

## Milestones

- [x] Reader: one bar and one line; draft and saved state shown once, in the document bar; the scene takes the rest (target-20, target-27, target-28)
- [x] Two-direction navigation in reader and presenter: the pad, the arrow keys, J for a link; right inside a detour returns to its scene; arrow keys move the story also when a diagram has the focus
- [x] Detours are named in one line under the scene and marked with dots on the route line (target-20, target-22)
- [x] Presenter: top bar with five icons, scene, pad, next-press preview, detours and notes; no panels, no splitters, no previous-scene preview (target-24 to target-26, except the flow area)
- [x] End of a route: one line and the check that returns to the story (target-23)
- [x] A reviewer who did not build it signs off the side-by-side screenshots

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Target (binding): `scripts/spikes/rs32/design/v2/player.html` and `target-20` to `target-28`, with `scripts/spikes/rs32/design/v2/README.md` sections "Navigation: two directions", "The player" and "Controls".
- The flow area in the presenter targets is drawn by hand; it stands for the existing flow component and is built in [DG-413](../../DG-413-flow-component-navigator-routes/item.md). Until then the presenter keeps its current map in that place.
- Rule: `.claude/rules/ui-controls.md`.
- Owner decisions still open, built as the default until he says otherwise: right inside a detour returns to its scene; the flow in the reader opens on demand; "Create follow-up draft" moves into the More menu; the end-of-route card becomes one line.
- Acceptance is visual and runs once, at the end, as in DG-411.
- Takes over the chrome of [DG-364](../../DG-364-one-player/item.md): its session, audience window and timing behaviour stay.
- Not in this item: autoplay and remote audience ([DG-371](../../DG-371-autoplay-remote-audience/item.md)); the presenter on a phone (not designed).
