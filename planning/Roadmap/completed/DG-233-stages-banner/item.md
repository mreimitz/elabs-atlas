---
type: "Roadmap Item"
title: "Stages banner for architecture diagrams"
description: "Root stages: (names or a count) for architecture: a drawn band of phase chevrons across the canvas along the flow; top-level nodes and zones snap to the stage columns (stage: on a node or zone, otherwise inferred from its rank); the DG-120 column math is reused; the band turns with the direction and is part of the published view and exports."
tags: ["roadmap", "DG-233", "v2", "V2", "P3"]
timestamp: "2026-10-26T13:26:45Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-25 from RS-19 in delivery order 3 of 7"
depends_on: ["DG-120"]
effort: "M (2 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-review.md"
---

# Stages banner for architecture diagrams

## Goal

Root stages: (names or a count) for architecture: a drawn band of phase chevrons across the canvas along the flow; top-level nodes and zones snap to the stage columns (stage: on a node or zone, otherwise inferred from its rank); the DG-120 column math is reused; the band turns with the direction and is part of the published view and exports.

## Why it matters

Naming the phases once as a banner and binding every node's position to a phase column is the single strongest calming rule in the diagram-design high-level and data-flow figures (RS-19 rule 1); Atlas has the column machinery only inside a compared zone.

## Milestones

- [x] Dialect: root stages (list of names or an integer), stage on top-level nodes and zones, validation and spec_guide
- [x] Plan: top-level ranks mapped to stage columns, shared with peers: compare (DG-120); trace stages.root.*
- [x] Drawing: chevron band in both themes, LR and TB, canvas, viewer, export and layout sketch
- [x] Advisory stages.unmet when a written stage contradicts flow order; legend omits phase entries the band already names

## Acceptance criteria

- `stages: [Sources, Ingest, Store, Serve]` draws four chevrons across the flow and every top-level node's centre lies in its stage column (geometry test, LR and TB).
- A node with `stage: Store` moves to that column even when its rank would place it earlier; a stage name not in the list is `invalid-layout` on the key.
- Turning the diagram direction turns the band with it; the published viewer and the PNG export show the band.
- The high-level reference figure recreated as an Atlas architecture file is within one column of the reference placement for every node (fixture under `workspace/examples`).

## Dependencies

- DG-120

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
