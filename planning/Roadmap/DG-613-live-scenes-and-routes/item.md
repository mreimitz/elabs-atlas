---
type: "Roadmap Item"
title: "Live scenes and routes from other stories"
description: "Add stop can take any scene, or a whole route, from another story the person may read, as a live reference that follows its source: a scene without its author first making it a shared section, and a route as one sequence that plays the source route's stops in order."
tags: ["roadmap", "DG-613"]
timestamp: "2026-12-19T23:30:00Z"
status: "active"
mcp: "in-item"
depends_on: ["DG-294", "DG-293"]
---

# Live scenes and routes from other stories

## Goal

Add stop can take any scene, or a whole route, from another story the person may read, as a live reference that follows its source: a scene without its author first making it a shared section, and a route as one sequence that plays the source route's stops in order.

## Why it matters

Owner review 2026-12-19: reusing scenes, sections and routes across stories is a main requirement of stories, and DG-294 covers only sections an author has first made shareable. Owner decisions C (any readable scene, live, no prior sharing) and D (a whole route inserted as one live sequence) on 2026-12-19; nothing planned covered either.

## Milestones

- [x] Story grammar and compiler: a stop or section member may reference a scene of another story, and an instance may reference another story's route; the resolver checks the reader may read the source on every session, and an unreadable source shows the placeholder that leaks nothing (spec fixtures plus DB test).
- [x] Add stop offers From another story (shown as "Other story"): find a story, choose a scene or a route, preview it, insert it live; the card shows the source and opens it (unit tests plus walk check).
- [x] A source change flows into the consumer's next session with one informational notification per consuming story; a removed source scene or route shows the recovery choices shared sections already have (DB test).
- [x] MCP inserts a scene or route of another story with the same operations the UI writes, documented in the MCP reference, with a contract version bump (MCP tests).

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)
