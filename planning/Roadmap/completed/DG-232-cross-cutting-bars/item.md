---
type: "Roadmap Item"
title: "Cross-cutting bars"
description: "layoutRole: crosscut on a zone or node: a bar spanning its parent's extent along the flow, placed before the parent's content (orchestration) or after it (identity, logging) with crosscut: before | after; a flow between a crosscut and anything inside the parent is lifted to the parent's border at one port per crosscut and labelled once; the visual lens maps a crosscut to its control-plane band."
tags: ["roadmap", "DG-232", "v2", "V2", "P3"]
timestamp: "2026-10-25T07:32:41Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-25 from RS-19 in delivery order 2 of 7"
depends_on: []
effort: "M (2 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-review.md"
---

# Cross-cutting bars

## Goal

layoutRole: crosscut on a zone or node: a bar spanning its parent's extent along the flow, placed before the parent's content (orchestration) or after it (identity, logging) with crosscut: before | after; a flow between a crosscut and anything inside the parent is lifted to the parent's border at one port per crosscut and labelled once; the visual lens maps a crosscut to its control-plane band.

## Why it matters

The support tier still draws one route per consumer, and an identity provider wired to each component both clutters the picture and misstates the trust scope; diagram-design joins such services to the layer border with one arrow (RS-19 rule 2).

## Milestones

- [x] Dialect: layoutRole crosscut, crosscut before/after, validation (a crosscut takes no children of its own below one level, no supports)
- [x] Plan: zero-rank bar across the parent's flow extent, before or after the content, in LR and TB and under relative flow
- [x] Routing: flows to or from a crosscut lifted to the parent's border, one port per crosscut, the label once; plan trace crosscut.*
- [x] Visual lens mapping and the layout_report advisory suggesting crosscut for a support zone every sibling consumes

## Acceptance criteria

- A zone with `layoutRole: crosscut, crosscut: after` is drawn as one bar as wide (LR) or tall (TB) as its parent's content, after it; `before` places it before (unit tests on the plan and geometry, both directions).
- Three flows from three siblings to the crosscut draw as one route to the parent's border with one label and one arrowhead (`route.via`), and the layout report trace names `crosscut.lifted` with the three flow ids.
- The gateway example with its identity zone marked crosscut has fewer routed segments and no segment through a node than before (quality harness numbers in the item's findings).
- Visual lens shows the crosscut as its control-plane band; lens round-trip proof passes.

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
