---
type: "Roadmap Item"
title: "The audience window draws a board scene without the board's zoom controls"
description: "When a story with a board scene is presented, the audience window draws the board as a projection: the board's zoom controls (fit, zoom out, zoom in, zoom level) are not shown there, while the presenter window and the story reader keep them."
tags: ["roadmap", "DG-620"]
timestamp: "2026-12-19T20:28:19Z"
status: "planned"
priority: "P2"
mcp: "n/a: presentation chrome of an existing scene, no hosted capability"
---

# The audience window draws a board scene without the board's zoom controls

## Goal

When a story with a board scene is presented, the audience window draws the board as a projection: the board's zoom controls (fit, zoom out, zoom in, zoom level) are not shown there, while the presenter window and the story reader keep them.

## Why it matters

DG-544's Present check (G12) found the audience window showing the board's zoom controls. The audience window is a projection, not an interactive view (whiteboard product decision 2026-12-19), so controls there are noise on the shared screen and invite clicks nobody in the audience can make.

## Milestones

- [ ] In the audience window a board scene shows no zoom controls at any of its steps, checked by the G12 helper of presentWalk (scripts/tests/helpers/whiteboard-present-walk.mjs), while the presenter's board still shows them

## Linked research

No linked research yet.
