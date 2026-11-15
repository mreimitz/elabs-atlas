---
type: "Roadmap Item"
title: "Complexity budget advisories and port geometry metrics"
description: "layout_report advisories budget.nodes, budget.flows and budget.zones (defaults 9 leaves, 12 flows, 3 flat top-level zones; a stages banner raises the leaf budget to 20) with Atlas-native remedies (fold a zone, make it a component and reference it); three new quality metrics from diagram-design's verify-geometry: port distance to the nearest corner (minimum 8 px), a segment leaving its box perpendicular to the edge it starts on, and the label-mask-to-stroke gap (6 to 10 px); a crossing hop drawn on the less important route where two orthogonal routes cross."
tags: ["roadmap", "DG-235", "v2", "V2", "P3"]
timestamp: "2026-10-25T06:46:19Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-25 from RS-19 in delivery order 5 of 7"
depends_on: []
effort: "M (2 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-review.md"
---

# Complexity budget advisories and port geometry metrics

## Goal

layout_report advisories budget.nodes, budget.flows and budget.zones (defaults 9 leaves, 12 flows, 3 flat top-level zones; a stages banner raises the leaf budget to 20) with Atlas-native remedies (fold a zone, make it a component and reference it); three new quality metrics from diagram-design's verify-geometry: port distance to the nearest corner (minimum 8 px), a segment leaving its box perpendicular to the edge it starts on, and the label-mask-to-stroke gap (6 to 10 px); a crossing hop drawn on the less important route where two orthogonal routes cross.

## Why it matters

Atlas gives an author no signal that a diagram is over budget and no measure of the three port and label defects the reference checker fails on; a hop at crossings is the one drawing primitive the reference has that we lack (RS-19 rules 5 and 6).

## Milestones

- [x] Budget advisories with thresholds in one constants module, remedies as patches, covered in the MCP spec_guide
- [x] Three metrics in layout-metrics.ts and the quality harness corpus baseline refreshed
- [x] Crossing hop in the technical-lens edge renderer (control, access and dashed routes bridge data routes), viewer and export parity
- [x] Findings note with before and after numbers on the corpus

## Acceptance criteria

- A 10-leaf diagram reports `budget.nodes` with a patch proposing the fold of its largest zone; the same diagram with `stages` written reports nothing.
- `portCornerDistance`, `perpendicularExit` and `labelStrokeGap` appear in `metrics` and in the harness JSON; the corpus baseline shows no regression.
- Two crossing orthogonal routes draw one 8 px hop on the lower-priority route; the hop survives route tidy and compaction (unit test) and renders identically in viewer and export.

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
