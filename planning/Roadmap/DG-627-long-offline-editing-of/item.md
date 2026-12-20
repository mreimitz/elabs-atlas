---
type: "Roadmap Item"
title: "Long offline editing of shared drafts"
description: "Let an editor keep working on a shared Atlas draft while offline for hours, queue those edits, and merge them into the shared draft on return without losing or duplicating any edit."
tags: ["roadmap", "DG-627"]
timestamp: "2026-12-20T10:14:28Z"
status: "planned"
depends_on: ["DG-530"]
mcp: "in-item"
---

# Long offline editing of shared drafts

## Goal

Let an editor keep working on a shared Atlas draft while offline for hours, queue those edits, and merge them into the shared draft on return without losing or duplicating any edit.

## Why it matters

Real-time collaboration (DG-530) covers short outages only: its server-ordered operations are kept until a checkpoint's log retention, so edits made offline for longer need their own merge path (owner decision 2026-12-20).

## Milestones

- [ ] Queue edits made offline for hours on the client, bounded and durable across a page reload, with the same per-kind operations DG-530 sends.
- [ ] Compare merging on return through a CRDT against a longer operation log on DG-530's server-ordered operations (rebase, retention, DB cost, revocation while offline, source preservation); choose one.
- [ ] Reuse DG-530's conflict notice (section 2.4 of the RS-17 design: "Changed by X" with "Put mine back") for every edit displaced during the merge, with refused edits kept as a recoverable local copy.
- [ ] Prove with a real browser offline for a long period against managed persistence: edits on both sides, reconnect, merge, attribution, and no lost or duplicated operations.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
