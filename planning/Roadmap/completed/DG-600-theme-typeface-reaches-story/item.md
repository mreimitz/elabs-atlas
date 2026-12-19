---
type: "Roadmap Item"
title: "Theme typeface reaches story slides"
description: "A theme's own uploaded typeface draws on story slides even when the story design is a starter that names a font family, with the precedence between design and theme stated and tested."
tags: ["roadmap", "DG-600"]
timestamp: "2026-12-19T10:23:33Z"
status: "done"
mcp: "n/a: no new hosted capability; story designs and theme fonts already travel over the shipped MCP design and theme tools, and only which font wins changes"
---

# Theme typeface reaches story slides

## Goal

A theme's own uploaded typeface draws on story slides even when the story design is a starter that names a font family, with the precedence between design and theme stated and tested.

## Why it matters

DG-549 found that a story design's fonts.family wins over the theme, and the neutral starter story design names Inter; so an organization that uploads its typeface still sees Inter on slides made from the starter, which defeats the point of theme fonts.

## Milestones

- [x] Choose and record the precedence: starter designs name no family (the theme's typeface shows), or a design inherits the theme's family unless its author set one on purpose; compare both against existing stories and published views
- [x] Font resolution follows that choice (lead 2026-12-19: the design yields per role to the theme's family when only the theme's family has files); a design that names a family with its own files keeps it, and one that names a family without files on purpose loses it to the theme's face (lead-approved cost)
- [x] Walk proof: a story from the starter design on a theme with an uploaded typeface draws that typeface in the reader and the story's server PDF (stories have no offline HTML view); unit proof for the precedence

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
