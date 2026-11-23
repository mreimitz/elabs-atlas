---
type: "Roadmap Item"
title: "Demo scene: Leave demo as a bare control"
description: "The demo scene's bar shows Leave demo in one of the three allowed button kinds (accent, gray plate, bare icon) instead of a bordered outline button, on the poster and while the demo runs, with its name in the tooltip and the same look in the reader and the presenter."
tags: ["roadmap", "DG-448"]
timestamp: "2026-11-23T20:42:39Z"
status: "planned"
mcp: "n/a: control styling in the viewer, no new capability"
---

# Demo scene: Leave demo as a bare control

## Goal

The demo scene's bar shows Leave demo in one of the three allowed button kinds (accent, gray plate, bare icon) instead of a bordered outline button, on the poster and while the demo runs, with its name in the tooltip and the same look in the reader and the presenter.

## Why it matters

The bar is inside the scene's bordered frame and draws an outline button there, which breaks the owner's control rules of 2026-11-22 (three button kinds only, one border per thing); the hosted walk's demo-poster screenshot shows it next to the accent Start demo.

## Milestones

- [ ] Leave demo uses an allowed button kind with no border, keeps its keyboard reach outside the frame and its Continue behaviour; the media harness baselines and the walk step storyScenesWalk are updated and green in both themes at 1280 and 390 px (browser test).

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)
