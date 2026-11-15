---
type: "Roadmap Item"
title: "Relative flow and acts"
description: "Zone flow relative to the parent (flow: along or across) replacing absolute nested direction with a dialect upgrade that rewrites existing files; acts at the root grouping top-level zones into rank bands, inferred from story steps whose targets are all top-level zones."
tags: ["roadmap", "DG-122", "v2", "V2", "P3"]
timestamp: "2026-10-11T03:33:54Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-10 from RS-09 in delivery order 6 of 6"
depends_on: ["DG-117"]
effort: "M (2 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-09-layout-intent/outputs/2026-10-10-layout-intent-proposal.md"
---

# Relative flow and acts

## Goal

Zone flow relative to the parent (flow: along or across) replacing absolute nested direction with a dialect upgrade that rewrites existing files; acts at the root grouping top-level zones into rank bands, inferred from story steps whose targets are all top-level zones.

## Why it matters

A view rotation today leaves nested zones flowing the old way, and a chain of six top-level zones becomes a six-layer staircase even when the story has three acts.

## Milestones

- [x] flow key, effective-direction mapping and dialect upgrade with round-trip tests
- [x] acts partitions with inference from the story
- [x] Order platform and Answers read correctly in both directions

## Linked research

- [RS-09](/Research/RS-09-layout-intent/topic.md)
