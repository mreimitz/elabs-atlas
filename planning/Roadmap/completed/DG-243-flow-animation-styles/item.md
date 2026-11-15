---
type: "Roadmap Item"
title: "Flow animation styles"
description: "A flow's motion is a beam, not sprites: animation none, pulse or continuous with frequency slow, medium or fast; only data flows move by default, their schedule choosing the frequency; access, request, control and network flows stay still unless the author sets a style."
tags: ["roadmap", "DG-243"]
timestamp: "2026-10-26T13:26:46Z"
status: "done"
---

# Flow animation styles

## Goal

A flow's motion is a beam, not sprites: animation none, pulse or continuous with frequency slow, medium or fast; only data flows move by default, their schedule choosing the frequency; access, request, control and network flows stay still unless the author sets a style.

## Why it matters

Owner decision 2026-10-25: the particle bubbles are busy and do not look good, and animating sign-in and access flows with user icons says nothing; the reference is the shadcnspace animated beam.

## Milestones

- [x] Dialect: animation and frequency on flows, the existing animated key kept as an alias, schema, completions, spec_guide
- [x] Beam drawing for pulse and continuous at three frequencies, replacing the particle sprites; reduced motion and the pause control still stop it
- [x] Data-only default with schedule-derived frequency; canvas and published viewer parity

## Linked research

No linked research yet.

## Acceptance criteria

- `animation: none | pulse | continuous` and `frequency: slow | medium | fast` are valid on architecture flows (schema, completions, spec_guide) and `not-for-kind` elsewhere; `animated: true` keeps working as an alias for `animation: continuous`, `animated: false` for `none`.
- With no authored style, a `data` flow animates as `pulse` and every other kind draws no motion; `schedule` picks the frequency (real-time or stream fast, hourly medium, nightly, daily or batch slow, anything else medium) (unit test on the resolved motion per flow).
- The motion is a short gradient beam travelling along the thin line in the flow's direction at a speed independent of path length (pathLength-normalised); `pulse` sends one beam per interval, `continuous` a steady soft stream; no sprite (dot, arrow, user, tick, dash) is drawn any more (unit test on the engine's draw plan).
- Reduced motion and the pause control still stop all motion; the published viewer animates the same flows the canvas does; still exports carry no motion (parity test).

## Notes

- Owner decision 2026-10-25. Reference: https://shadcnspace.com/components/animated-beam (static line plus a short dash pulse via stroke-dashoffset, pathLength-normalised, staggered, static under reduced motion).
