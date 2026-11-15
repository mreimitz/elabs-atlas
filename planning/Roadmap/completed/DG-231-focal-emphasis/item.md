---
type: "Roadmap Item"
title: "Focal emphasis for architecture diagrams"
description: "emphasis: focal on architecture nodes, zones and flows: the one or two things the picture is about, drawn in the accent (tinted fill, accent stroke and title); flows touching a focal element take the accent stroke and marker; everything else stays ink and muted; a third focal is an emphasis.budget advisory; the canvas, the published view, document figure embeds and the layout sketch draw it in both themes."
tags: ["roadmap", "DG-231", "v2", "V2", "P3"]
timestamp: "2026-10-25T06:45:17Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-25 from RS-19 in delivery order 1 of 7"
depends_on: []
effort: "S (1 day)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-review.md"
---

# Focal emphasis for architecture diagrams

## Goal

emphasis: focal on architecture nodes, zones and flows: the one or two things the picture is about, drawn in the accent (tinted fill, accent stroke and title); flows touching a focal element take the accent stroke and marker; everything else stays ink and muted; a third focal is an emphasis.budget advisory; the canvas, the published view, document figure embeds and the layout sketch draw it in both themes.

## Why it matters

A static export or document embed has no hero today: story markers are the only emphasis. In the diagram-design reference figures one accented element plus muted arrows is what makes the picture readable at a glance (RS-19 rule 3).

## Milestones

- [x] Dialect key on node, zone and flow with schema, completions, spec_guide and the not-for-kind rule
- [x] Technical lens drawing in light and dark; focal-touching flows take the accent stroke and marker
- [x] emphasis.budget advisory in layout_report with a patch that demotes the extra focal
- [x] Viewer and export parity proof; illustration kind keeps emphasis: subject unchanged

## Acceptance criteria

- A diagram with `emphasis: focal` on one node renders that node with the accent tint and stroke and every flow ending on it with the accent stroke and arrowhead; all other flows stay muted (unit test on the compiled scene and a browser proof in both themes).
- A diagram with three focal elements reports `emphasis.budget` with a patch removing the third; the drawing still shows all three (an advisory, not an error).
- `spec_guide architecture` documents the key; a `kind: process` file writing it gets `not-for-kind`.
- Published viewer, PNG/SVG export and a document figure embed draw the accent identically to the canvas (parity test).

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
