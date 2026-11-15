---
type: "Roadmap Item"
title: "Marketecture roles and sheet"
description: "Slide semantics on the lane-grid engine: region role (layer, pillar, platform, aside) implying equal weights, spread tiles and aligned slots; emphasis and span on tiles; sheet 16:9 distributing slack to bands and pillars; equal header gutters so layer arrows and chips align. Authored weight, justify and slot always win."
tags: ["roadmap", "DG-121", "v2", "V2", "P3"]
timestamp: "2026-10-10T23:50:56Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-10 from RS-09 in delivery order 5 of 6"
depends_on: ["DG-117"]
effort: "M (2 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-09-layout-intent/outputs/2026-10-10-layout-intent-proposal.md"
---

# Marketecture roles and sheet

## Goal

Slide semantics on the lane-grid engine: region role (layer, pillar, platform, aside) implying equal weights, spread tiles and aligned slots; emphasis and span on tiles; sheet 16:9 distributing slack to bands and pillars; equal header gutters so layer arrows and chips align. Authored weight, justify and slot always win.

## Why it matters

The engine is a CSS flexbox with web defaults, so three pillars leave the right third of a slide empty and band tiles pack left; every fix is a hand-written knob that spec_guide never mentions.

## Milestones

- [x] role defaults implemented as a pre-pass over the LaneGridDocument, behind authored keys
- [x] emphasis, span and sheet in dialect, validation and spec_guide
- [x] Commerce capabilities fills a 16:9 sheet with equal pillars and aligned chips

## Linked research

- [RS-09](/Research/RS-09-layout-intent/topic.md)
