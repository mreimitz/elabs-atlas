---
type: "Roadmap Item"
title: "The visual lens follows a content theme's diagram roles"
description: "An architecture diagram's visual lens, drawn with a theme-following style profile inside a story or document whose theme departs from the corporate one, paints its ground, zones, boxes and text from that theme's diagram roles, as the marketecture drawing already does; on the corporate theme every pixel stays as it is."
tags: ["roadmap", "DG-599"]
timestamp: "2026-12-19T10:44:22Z"
status: "done"
mcp: "n/a: drawing only"
---

# The visual lens follows a content theme's diagram roles

## Goal

An architecture diagram's visual lens, drawn with a theme-following style profile inside a story or document whose theme departs from the corporate one, paints its ground, zones, boxes and text from that theme's diagram roles, as the marketecture drawing already does; on the corporate theme every pixel stays as it is.

## Why it matters

DG-324 left this gap: the following visual lens paints only application tokens, so a story's theme reaches the marketecture drawing but not the same diagram's visual lens. It paints no brand colour today, so only neutral surfaces would move; consistency between the two drawings is the gain.

## Milestones

- [x] The following visual lens reads the theme's diagram departures (ground, zone, other, typography, muted) where the marketecture paint does, with the corporate theme pixel-identical in light and dark
- [x] A rendered test under a departing theme and the hosted walk step `themedDiagramWalk` (the visual lens of a diagram naming the theme, light and dark) pass

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)
