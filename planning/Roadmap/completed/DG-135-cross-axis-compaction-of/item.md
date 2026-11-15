---
type: "Roadmap Item"
title: "Cross-axis compaction of the architecture layout"
description: "Make the ELK layout of architecture diagrams compact across the flow: the stack that sets a container's extent slides into the free room beside its layer (zones shrink to their content, routes follow, the plan trace says so), notes reserve room on their own side only, and a compaction that costs a label or a collision is dropped."
tags: ["roadmap", "DG-135"]
timestamp: "2026-10-14T12:26:54Z"
status: "done"
---

# Cross-axis compaction of the architecture layout

## Goal

Make the ELK layout of architecture diagrams compact across the flow: the stack that sets a container's extent slides into the free room beside its layer (zones shrink to their content, routes follow, the plan trace says so), notes reserve room on their own side only, and a compaction that costs a label or a collision is dropped.

## Why it matters

The owner's QTC Open Lakehouse diagram had an AWS zone 1123 px tall with 9 % of it covered by nodes: the cloud warehouse and Athena hung under the Glue catalog while the room beside the lakehouse runtime stayed empty, and every corpus diagram showed the same pattern (fan-outs and layers under a tall nested zone). Readers see the diagram as unnecessarily large and the placement as arbitrary.

## Milestones

- [x] Notes reserve room on one side only; the anchor's handles stay at its real box
- [x] compactLayout: extent-defining stacks slide toward the leading edge, on demand per zone, routes follow, labels and collisions guard the result
- [x] Plan trace rules compaction.stack, compaction.numbered, compaction.dropped in the layout report
- [x] Tests with fail-without-fix proof; layout baseline and quality fixture updated; docs/layout-composition.md

## Linked research

- [RS-09](/Research/RS-09-layout-intent/topic.md)
