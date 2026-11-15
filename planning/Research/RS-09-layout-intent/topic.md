---
type: "Research Topic"
title: "Layout intent for architecture and marketecture"
description: "Replace emergent layout with a declared layout intent for the two story-driven kinds: a documented intent vocabulary (relative flow, peers and stages, acts, label budget, marketecture roles and sheet), a plan step that turns intent into engine constraints with a trace, and a layout report an LLM session can read instead of a screenshot."
tags: ["research", "RS-09"]
timestamp: "2026-10-10T09:48:12Z"
status: "done"
---

# Layout intent for architecture and marketecture

## Objective

Replace emergent layout with a declared layout intent for the two story-driven kinds: a documented intent vocabulary (relative flow, peers and stages, acts, label budget, marketecture roles and sheet), a plan step that turns intent into engine constraints with a trace, and a layout report an LLM session can read instead of a screenshot.

## Why now / what it feeds

Complex architecture diagrams size sibling zones by content so comparable paths look unrelated, labels drive rank spacing, nested zone directions are absolute and break under a view rotation, marketecture rows use web flex defaults instead of slide defaults, and the MCP spec guide documents no layout key, so an LLM session cannot steer any of it.

## Scope

**In:** Intent vocabulary and dialect defaults for architecture zones, nodes and flows and for marketecture regions, tiles and sheet; the plan and report layers; layout_report MCP tool with advisories; spec_guide Layout sections generated from the dialect; the zone-size floor bug; delivery as DG items.

**Out:** Replacing ELK or lane-grid; process, sequence, ERD and tree layout; PPTX export; manual free-xy layout.

## Deliverable

The accepted review and proposal docs/findings/2026-10-10-layout-intent-review.md, mirrored as an output of this topic, and the allocated DG items.

* [2026-10-10-layout-intent-proposal.md](outputs/2026-10-10-layout-intent-proposal.md)

## Success criteria

The owner accepted the diagnosis and the vocabulary on 2026-10-10; the six candidate items are allocated as DG items with their order and dependencies without reopening the design. Met on 2026-10-10: DG-117…DG-122 allocated in the V2 backlog, DG-119…DG-122 depending on DG-117.
