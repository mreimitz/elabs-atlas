---
type: "Roadmap Item"
title: "Story opening redesign: story page with Routes and Scenes tabs, route story map, editable cover"
description: "Replace the story opening (GitHub issue #3, owner decisions 2026-11-18) with three clear levels: a story page whose header shows title, description, audience and time on the left and a cover picture on the right (default: the main route's first scene; an editor can choose another), with a tab control switching between a card grid of routes and a card grid of every readable scene; a route card opens a reader version of the visual story map (as the presenter's map draws it) for that route; a scene opened from the Scenes tab stands alone, with no Next or Back, only Back to story."
tags: ["roadmap", "DG-360"]
timestamp: "2026-11-18T14:57:20Z"
status: "planned"
mcp: "in-item"
---

# Story opening redesign: story page with Routes and Scenes tabs, route story map, editable cover

## Goal

Replace the story opening (GitHub issue #3, owner decisions 2026-11-18) with three clear levels: a story page whose header shows title, description, audience and time on the left and a cover picture on the right (default: the main route's first scene; an editor can choose another), with a tab control switching between a card grid of routes and a card grid of every readable scene; a route card opens a reader version of the visual story map (as the presenter's map draws it) for that route; a scene opened from the Scenes tab stands alone, with no Next or Back, only Back to story.

## Why it matters

Today the opening mixes choosing a route and reading its scenes on one screen with no hierarchy: routes are buttons that swap one grid, other scenes are a second list below, no route has its own view, the authored story description is never shown and the computed cover is never drawn. Readers cannot see what a story offers before they start reading.

## Milestones

- [ ] Story page: header with title, description (the story promise, now passed to the page), audience, about-N-min and the cover picture on the right; Routes and Scenes tabs with card grids using the live scene pictures; restricted scenes show no title or picture; phone layout and both themes
- [ ] Route click opens the reader's visual story map of that route (reusing the presenter story map's drawing, read-only, no presenter notes); a scene in the map opens on that route; its own link so refresh and browser Back work
- [ ] Scene opened from the Scenes tab stands alone: no Next or Back, only Back to story, returning to the Scenes tab
- [ ] Editor can choose the story cover (default stays the main route's first scene): file format field, studio control, MCP argument with documented row in docs/managed-mcp.md, skill reference and contract version bump
- [ ] Browser proof: managed-e2e-browser and the story explore walks updated to the new page; keyboard-only run of the pilot story

## Linked research

- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Context and owner decisions

- Owner decisions 2026-11-18 (from GitHub issue #3): route click opens the visual story map of the route, not a route list page and not the route's first scene; a scene opened from the Scenes tab always stands alone; the cover defaults to the main route's first scene and an editor can change it; this is a new item, not an amendment of DG-292.
- This item replaces DG-292's opening criterion ("one entrance per named route and top-level section"); the Scenes tab groups scenes by section instead of section entrances.
- Depends on the blank diagram cards fix (GitHub issue #2): the opening's diagram and illustration cards must be drawn live, as the presenter map draws them, before the new grids rely on them.
- Already present but unused: the opening model computes the cover, each route's first-scene preview and outline, and section entrances (`src/story-player/explore/explore-model.ts`). The page reads only route audiences from the story structure, so the story promise never reaches the opening (`src/story-player/page/story-modes.tsx`).
