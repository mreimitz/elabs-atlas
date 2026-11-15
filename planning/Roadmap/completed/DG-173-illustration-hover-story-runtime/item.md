---
type: "Roadmap Item"
title: "Illustration hover and story runtime"
description: "Parts of an inline illustration play their declared hover effect (lift, tint, glow, float) in the canvas, preview, paged view and viewer, story steps can target asset parts, and the keyboard steps through parts."
tags: ["roadmap", "DG-173"]
timestamp: "2026-10-18T19:07:03Z"
status: "done"
---

# Illustration hover and story runtime

## Goal

Parts of an inline illustration play their declared hover effect (lift, tint, glow, float) in the canvas, preview, paged view and viewer, story steps can target asset parts, and the keyboard steps through parts.

## Why it matters

The owner wants interactive figures such as the layer pile; motion must be data in the asset and played by Atlas, never script in the file.

## Milestones

- [x] Lift, tint, glow and float on hover in canvas, document preview, paged view and published viewer; prefers-reduced-motion respected; print draws the rest state.
- [x] Story steps target asset parts and hold the effect; arrow keys step a focused asset's parts and announce each label.
- [x] The hosted walk hovers a part and steps a story on the layer-pile fixture.

## Linked research

- [RS-15](/Research/RS-15-illustration-assets/topic.md)
