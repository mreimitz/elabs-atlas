---
type: "Roadmap Item"
title: "Live event feed with event-time visibility"
description: "Mount the managed event stream so open screens learn about changes without refreshing, filtering each event by who could see it when it happened."
tags: ["roadmap", "DG-124", "v2", "V2", "P2"]
timestamp: "2026-11-24T08:22:34Z"
status: "done"
depends_on: ["DG-73"]
mcp: "n/a: browser event stream, listed as an MCP exclusion in DG-330"
milestone: "V2"
priority: "P2"
release: "v2"
track: "v2"
---

# Live event feed with event-time visibility

## Goal

Mount the managed event stream so open screens learn about changes without refreshing, filtering each event by who could see it when it happened.

## Why it matters

The server already records change events, but the feed is off because events are filtered by current visibility; a person who just lost access could still learn that something changed. Moved out of DG-73 to V2 by owner decision on 2026-10-10.

## Milestones

- [ ] Migration records the revision and visibility state on each outbox row
- [ ] GET /api/v1/events filters by event-time visibility and is mounted, with negative tests for revoked access
- [ ] Browser screens refresh from the feed

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
