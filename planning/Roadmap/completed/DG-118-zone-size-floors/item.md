---
type: "Roadmap Item"
title: "Zone size floors"
description: "Reproduce and fix zones whose React Flow box outgrows their drawn frame after edits, folds, lens switches or story steps; key auto-fit floors by the layout run that produced them; add notes: margin so a zone note no longer sits inside the layout axis."
tags: ["roadmap", "DG-118", "v2", "V2", "P3"]
timestamp: "2026-10-10T18:16:56Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-10 from RS-09 in delivery order 2 of 6"
effort: "S (1 day)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-09-layout-intent/outputs/2026-10-10-layout-intent-proposal.md"
---

# Zone size floors

## Goal

Reproduce and fix zones whose React Flow box outgrows their drawn frame after edits, folds, lens switches or story steps; key auto-fit floors by the layout run that produced them; add notes: margin so a zone note no longer sits inside the layout axis.

## Why it matters

Shipped behaviour: the owner sees 400 px tall single-node zones in saved diagrams, and a stale floor can survive any later layout.

## Milestones

- [x] Browser reproduction with the exact click sequence recorded as a test
- [x] Floors keyed by layout run; keepFloors covers only folded zones of the same run
- [x] notes: margin on zones, inside stays the default

## Linked research

- [RS-09](/Research/RS-09-layout-intent/topic.md)
