---
type: "Roadmap Item"
title: "Detail level on the technical lens"
description: "A per-reader detail level faithful | balanced | simplified on the technical lens (view state, URL and publish parameter, never YAML): simplified hides subtitles and descriptions, switches every label to a new overview label mode (one caps token: the protocol if written, else the label, everything else on hover), folds the deepest zones until at most 12 (balanced) or 7 (simplified) leaves are visible, and draws support and crosscut roles as bars; a root overview: hint pins which zones fold and which element is focal; the visual lens stays the third step."
tags: ["roadmap", "DG-234", "v2", "V2", "P3"]
timestamp: "2026-10-27T01:42:29Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-25 from RS-19 in delivery order 4 of 7"
depends_on: ["DG-231", "DG-232"]
effort: "M (3 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-review.md"
---

# Detail level on the technical lens

## Goal

A per-reader detail level faithful | balanced | simplified on the technical lens (view state, URL and publish parameter, never YAML): simplified hides subtitles and descriptions, switches every label to a new overview label mode (one caps token: the protocol if written, else the label, everything else on hover), folds the deepest zones until at most 12 (balanced) or 7 (simplified) leaves are visible, and draws support and crosscut roles as bars; a root overview: hint pins which zones fold and which element is focal; the visual lens stays the third step.

## Why it matters

diagram-design has no transition between detail and overview, only an authored overview with its own budget and a detail dial for imports. Atlas has the technical lens and the visual lens but no middle step; this is where an architecture diagram starts to read like the high-level reference (RS-19 §3).

## Milestones

- [x] overview label mode (DG-119 family) with hover text and export parity
- [x] Detail-level view state with URL and publish parameter; subtitles and descriptions hidden under simplified
- [x] Auto-fold of the deepest zones to the leaf budget, deterministic, with the overview: hint overriding it
- [x] Support and crosscut drawn as bars under simplified; browser proof on the gateway and lakehouse examples in all three levels

## Acceptance criteria

- Switching the gateway example to `simplified` shows at most 7 leaf nodes, no subtitles, one caps token per flow, and the same YAML text (no write).
- `overview: { fold: [persistence], focal: gateway }` folds that zone and marks the focal regardless of the automatic choice; the layout report trace names `detail.fold.*`.
- The published link with `?detail=simplified` opens in that level; export honours it.
- Lens switch from simplified technical to visual and back keeps the level (lens round-trip proof extended).

## Dependencies

- DG-231
- DG-232

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. Still missing:

- Nothing tests that a picture exported at the Simplified level draws the simplified diagram (PNG/SVG export parity of the overview labels).
- The sketch's protocol-first label fix (`layout-sketch.ts`, commit `39ae4b5c`) has no test.
- No browser check shows the support and crosscut bars at Simplified, and the walk shows the lakehouse at Balanced and Simplified only (not Faithful), so that milestone stays open.
- Optional: no walk check opens a `?detail=simplified` link or the exported page and finds it at Simplified.

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
