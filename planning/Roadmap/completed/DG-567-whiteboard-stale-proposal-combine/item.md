---
type: "Roadmap Item"
title: "Combine a stale whiteboard proposal"
description: "When a whiteboard proposal into Public was made from an older revision than the Public board now holds, the proposer can combine their changes with the current Public board and propose again, instead of only being refused."
tags: ["roadmap", "DG-567"]
timestamp: "2026-12-19T16:36:09Z"
status: "done"
depends_on: ["DG-533", "DG-543"]
mcp: "excluded: combining a stale proposal is board consolidation, which runs only in Atlas as for DG-543; MCP keeps refusing a stale proposal and names the browser combine (owner 2026-12-04)"
---

# Combine a stale whiteboard proposal

## Goal

When a whiteboard proposal into Public was made from an older revision than the Public board now holds, the proposer can combine their changes with the current Public board and propose again, instead of only being refused.

## Why it matters

Since the asset kind shipped, a stale proposal is refused as for a story template, so a person who worked on a copy while others changed Public loses the path to propose without redoing their work by hand; teams that share boards hit this often.

## Origin

Owner decision 2026-12-05, recorded in DG-533's log (K10): a stale whiteboard proposal into Public is refused for now, and combining one is later work, allocated when DG-533 retired. It builds on DG-543's board merge, which combines two boards but not a proposal with its moved-on target.

## Milestones

- [x] The combine rule is decided from the merge study and recorded: which object changes combine automatically, which conflict, and how a conflict is shown
- [x] A stale proposal offers combine in the browser; the combined board is a new proposal that passes validation and the normal approval; the MCP whiteboard tool still refuses a stale proposal and its refusal names the browser combine
- [x] Tests prove a combine with no conflict, a conflict shown and resolved, and that an unchanged stale proposal is still refused without combine
- [x] A separate reviewer checks the combine dialog's craft in Light and Dark, and its findings are fixed or recorded

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
