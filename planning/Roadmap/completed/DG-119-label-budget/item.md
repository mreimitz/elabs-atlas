---
type: "Roadmap Item"
title: "Label budget"
description: "Stop connection labels from driving rank spacing: labelMode short (two lines of 16 characters, ellipsis, full text in details and hover) and numbered, labelPlacement beside (placed by Atlas after ELK on the longest segment) and turn, with a harness metric for label-driven rank growth; short plus beside becomes the default once the metric shows no new segments through nodes."
tags: ["roadmap", "DG-119", "v2", "V2", "P3"]
timestamp: "2026-10-11T00:51:10Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-10 from RS-09 in delivery order 3 of 6"
depends_on: ["DG-117"]
effort: "M (2 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-09-layout-intent/outputs/2026-10-10-layout-intent-proposal.md"
---

# Label budget

## Goal

Stop connection labels from driving rank spacing: labelMode short (two lines of 16 characters, ellipsis, full text in details and hover) and numbered, labelPlacement beside (placed by Atlas after ELK on the longest segment) and turn, with a harness metric for label-driven rank growth; short plus beside becomes the default once the metric shows no new segments through nodes.

## Why it matters

Each labelled edge costs two rank gaps plus up to 192 px today; the Answers collation zone is 1246 px tall for four nodes and structured is 1000 px wide for four.

## Milestones

- [x] Harness metric: rank growth attributable to labels, LR and TB
- [x] short and numbered modes rendered, measured and exported
- [x] beside and turn placement with collision check and numbered fallback
- [x] Default switched; corpus baseline refreshed with before/after metrics

## Linked research

- [RS-09](/Research/RS-09-layout-intent/topic.md)
