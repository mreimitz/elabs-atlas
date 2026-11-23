---
type: "Roadmap Item"
title: "Presenter Next press preview draws demo scenes"
description: "The presenter's Next press preview shows a demo scene as its poster card (title, the site it opens, the poster picture when one is in Atlas), like the other native kinds, instead of a blank grey box."
tags: ["roadmap", "DG-449"]
timestamp: "2026-11-23T20:42:40Z"
status: "planned"
mcp: "n/a: presenter preview drawing, no new capability"
---

# Presenter Next press preview draws demo scenes

## Goal

The presenter's Next press preview shows a demo scene as its poster card (title, the site it opens, the poster picture when one is in Atlas), like the other native kinds, instead of a blank grey box.

## Why it matters

The presenter reads the preview to know what the audience sees next; a demo scene's preview is an empty muted box under its title (hosted walk storyScenesWalk, demo poster screenshot), so the presenter cannot tell a demo from a scene that failed to draw.

## Milestones

- [ ] A demo scene as the next press draws its poster card or, failing that, its kind glyph and title, never an empty box; a browser test asserts visible content in the preview for every native kind, and the walk step storyScenesWalk checks it for the demo scene.

## Linked research

- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)
