---
type: "Roadmap Item"
title: "Theme typeface reaches story slides"
description: "A theme's own uploaded typeface draws on story slides even when the story design is a starter that names a font family, with the precedence between design and theme stated and tested."
tags: ["roadmap", "DG-600"]
timestamp: "2026-12-18T18:02:10Z"
status: "planned"
mcp: "n/a: no new hosted capability; story designs and theme fonts already travel over the shipped MCP design and theme tools, and only which font wins changes"
---

# Theme typeface reaches story slides

## Goal

A theme's own uploaded typeface draws on story slides even when the story design is a starter that names a font family, with the precedence between design and theme stated and tested.

## Why it matters

DG-549 found that a story design's fonts.family wins over the theme, and the neutral starter story design names Inter; so an organization that uploads its typeface still sees Inter on slides made from the starter, which defeats the point of theme fonts.

## Milestones

- [ ] Choose and record the precedence: starter designs name no family (the theme's typeface shows), or a design inherits the theme's family unless its author set one on purpose; compare both against existing stories and published views
- [ ] Starter story designs and font resolution follow that choice; a design that names a family on purpose keeps it
- [ ] Walk proof: a story from the starter design on a theme with an uploaded typeface draws that typeface in the reader and the published view; unit proof for the precedence

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
