---
type: "Roadmap Item"
title: "Story opening redesign: story page with Routes and Scenes tabs, route story map, editable cover"
description: "Replace the story opening (GitHub issue #3, owner decisions 2026-11-18) with three clear levels: a story page whose header shows title, description, audience and time on the left and a cover picture on the right (default: the main route's first scene; an editor can choose another), with a tab control switching between a card grid of routes and a card grid of every readable scene; a route card opens a reader version of the visual story map (as the presenter's map draws it) for that route; a scene opened from the Scenes tab stands alone, with no Next or Back, only Back to story."
tags: ["roadmap", "DG-360"]
timestamp: "2026-11-19T12:00:00Z"
status: "active"
mcp: "in-item"
---

# Story opening redesign: story page with Routes and Scenes tabs, route story map, editable cover

## Goal

Replace the story opening (GitHub issue #3, owner decisions 2026-11-18) with three clear levels: a story page whose header shows title, description, audience and time on the left and a cover picture on the right (default: the main route's first scene; an editor can choose another), with a tab control switching between a card grid of routes and a card grid of every readable scene; a route card opens a reader version of the visual story map (as the presenter's map draws it) for that route; a scene opened from the Scenes tab stands alone, with no Next or Back, only Back to story.

## Why it matters

Today the opening mixes choosing a route and reading its scenes on one screen with no hierarchy: routes are buttons that swap one grid, other scenes are a second list below, no route has its own view, the authored story description is never shown and the computed cover is never drawn. Readers cannot see what a story offers before they start reading.

## Milestones

- [x] Story page: header with title, description (the story promise, now passed to the page), audience, the main route's scene count (owner 2026-11-19, replacing about-N-min) and the cover picture on the right; Routes and Scenes tabs with card grids using the live scene pictures; restricted scenes show no title or picture; phone layout and both themes
- [x] Route click opens the reader's visual story map of that route (reusing the presenter story map's drawing, read-only, no presenter notes); a scene in the map opens on that route; its own link so refresh and browser Back work
- [x] Scene opened from the Scenes tab stands alone: no Next or Back, only Back to story, returning to the Scenes tab
- [x] Editor can choose the story cover (default stays the main route's first scene): file format field, studio control, MCP argument with documented row in docs/managed-mcp.md, skill reference and contract version bump
- [x] Browser proof: managed-e2e-browser and the story explore walks updated to the new page; keyboard-only run of the pilot story
- [x] Edit on the story page (owner decisions 2026-11-19): Edit opens the story page itself, editable, with the story map one click away in the bar's view switch (Page, Map, Slides, Source, Split, each named in words; a story's Edit bar shows no diagram Source or Inspector toggle and no Storyline button, which repeated Done). The title and a new per-story description (front-matter `description`, one paragraph, at most 600 characters) are edited in place; routes are added (New route opens its name field), renamed, made main and deleted (only the route goes, its scenes stay; the main route cannot be deleted); the story's own scenes are added (a slide after the main route's last stop), renamed and deleted. Every change goes through the studio's undo stack. MCP: `story_write` operations `renameRoute` and `deleteRoute` and `setFrontmatter` `description`, documented in docs/managed-mcp.md, the guide and the stories skill, contract 3.4.0. Browser proof: walk step `storyPageEditWalk`

## Linked research

- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Context and owner decisions

- Owner decision 2026-11-19 (length): stories carry no per-scene time (only detour and section estimates, which do not add up to a route), so the story page and its route cards show scene counts instead of "about N min"; the never-filled minutes left the page model.
- Owner decision 2026-11-19 (title): a title edited on the story page also renames the story in the library ("Rename everywhere"), so tabs, folders, search and the recent list show the page's name.
- Owner decisions 2026-11-19 (editing): edit mode makes the story page itself editable, the map stays for detailed work; each story gets its own description field; deleting a route removes only the route and the main route cannot be deleted; this work belongs to this item. Later the same day the owner found the Edit bar's Source, panel, Storyline and Open story map buttons made no sense on a story: the diagram-only toggles and the duplicates are gone and the view switch names its views.
- Owner decisions 2026-11-18 (from GitHub issue #3): route click opens the visual story map of the route, not a route list page and not the route's first scene; a scene opened from the Scenes tab always stands alone; the cover defaults to the main route's first scene and an editor can change it; this is a new item, not an amendment of DG-292.
- This item replaces DG-292's opening criterion ("one entrance per named route and top-level section"); the Scenes tab groups scenes by section instead of section entrances.
- Depends on the blank diagram cards fix (GitHub issue #2): the opening's diagram and illustration cards must be drawn live, as the presenter map draws them, before the new grids rely on them.
- Already present but unused: the opening model computes the cover, each route's first-scene preview and outline, and section entrances (`src/story-player/explore/explore-model.ts`). The page reads only route audiences from the story structure, so the story promise never reaches the opening (`src/story-player/page/story-modes.tsx`).
