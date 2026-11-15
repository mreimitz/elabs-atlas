---
type: "Roadmap Item"
title: "Deployment artifacts and replica badges"
description: "artifacts: [{ name, version }] on an architecture node draws versioned artifact chips inside the node (name left, mono version right, stacked with an 8 px gap) and replicas: n draws a badge in the node's top-right corner; the legend explains chips and badges; a flow crossing a zone border is drawn in the link tone, an in-zone flow muted."
tags: ["roadmap", "DG-236", "v2", "V2", "P3"]
timestamp: "2026-10-25T06:47:09Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-25 from RS-19 in delivery order 6 of 7"
depends_on: []
effort: "S (1 day)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-review.md"
---

# Deployment artifacts and replica badges

## Goal

artifacts: [{ name, version }] on an architecture node draws versioned artifact chips inside the node (name left, mono version right, stacked with an 8 px gap) and replicas: n draws a badge in the node's top-right corner; the legend explains chips and badges; a flow crossing a zone border is drawn in the link tone, an in-zone flow muted.

## Why it matters

The deployment reference figure answers what is installed where, at how many replicas, in which version; presales solution designs need exactly this and today it has to be faked with subtitles and badges (RS-19 §4).

## Milestones

- [x] Dialect keys with schema, completions, spec_guide and catalog defaults
- [x] Card and icon variant drawing with text measurement; node size accounts for the chips
- [x] Cross-zone flow tone; legend entries; viewer and export parity
- [x] Example file and a starter under workspace/starters/architecture

## Acceptance criteria

- A node with two artifacts and `replicas: 3` draws two chips and an `x3` badge; the node grows to fit (geometry test, no overlap with the title or icon).
- A flow whose ends lie in different top-level zones draws in the link tone, one inside a zone muted; `kind: control` keeps its dotted style.
- `spec_guide` and the schema document both keys; the starter renders in the hosted browser proof.

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
