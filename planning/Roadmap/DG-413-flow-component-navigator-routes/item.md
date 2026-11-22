---
type: "Roadmap Item"
title: "Flow component: compact navigator, any route on the canvas, the Flow tab"
description: "The existing flow canvas (StudioMap) is the one map of a story everywhere: with compact nodes it is the navigator in the reader and the presenter, in edit it builds any route with detours and links on the canvas, and it is the third tab of the story page."
tags: ["roadmap", "DG-413"]
timestamp: "2026-11-22T10:37:50Z"
status: "planned"
depends_on: ["DG-412"]
mcp: "n/a: a presentation of the existing story operations; no new hosted capability"
---

# Flow component: compact navigator, any route on the canvas, the Flow tab

## Goal

The existing flow canvas (StudioMap) is the one map of a story everywhere: with compact nodes it is the navigator in the reader and the presenter, in edit it builds any route with detours and links on the canvas, and it is the third tab of the story page.

## Why it matters

Owner ruling of 2026-11-22: the flow view is the main place to build complex routes and to navigate quickly, and it must not be replaced by a second component. Hands-on review the same day: only the default route is drawn, routes are built in a 288 px list, a selected connection shows nothing until a panel is opened, a connection cannot be deleted, and a fitted story is unreadable at 37 percent.

## Milestones

- [ ] Compact node (thumbnail, station number, title) outside edit; no header row, tag or buttons there
- [ ] Opens on the current scene with its neighbours at a readable size and follows the current scene while playing
- [ ] Draws the route being played or selected, not only the default one; numbering, visited and current follow it
- [ ] Navigate mode in reader (M) and presenter: a click goes there, the arrow keys follow the two-direction rule, no edit handles
- [ ] Edit: selecting a connection opens its inspector beside the canvas, a connection can be deleted by key and by control, the inspector never covers nodes
- [ ] The owner agrees a picture of the Flow tab in edit before the next two milestones are built
- [ ] Edit: any route is built on the canvas (choose the route, add and reorder its stops there); the list editor in the panel goes
- [ ] Flow is the third tab next to Routes and Scenes; the Map, Arrange and Arrange in map entries go

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- One component: `src/story-studio/studio-map.tsx` (`StudioMap`), which `src/story-player/present/presenter-story-map.tsx` already mounts. Never a second map, strip or look-alike (`.claude/rules/one-hosted-ui.md`).
- Target: `scripts/spikes/rs32/design/v2/README.md` section "The flow is the existing flow component" lists what the pictures ask of it. The flow drawn in `player.html` is a stand-in, not a widget to copy.
- The first five milestones need no new picture. The last two wait for the owner: a picture of the Flow tab in edit mode does not exist yet.
- Rule: `.claude/rules/ui-controls.md`.
- Keeps everything the canvas does today: pan and zoom, the author's layout, the three kinds of connection with labels, sections, add, move, undo.
- Takes over the Map entry of [DG-293](../DG-293-story-studio/item.md) and the route list of the Story panel.
