---
type: "Roadmap Item"
title: "Illustration archetype references and motion contract"
description: "Six archetype references in atlas-illustration (fan-out, hub-and-spokes, cycle ring, stacked cards, exploded stack, layered platform), each with a parametric contract (inputs to geometry), a budget, a reproducibility checklist, anti-patterns and a fixture; a selection and confirm-before-drawing step in the skill; a motion contract in illustration-standard.md and the audit: modes none | reveal | step | loop, one clock (fast 160 ms, step 480 ms, hold 720 ms, at most 8 steps and 2 items per step), the static frame always complete, reduced motion shows it."
tags: ["roadmap", "DG-237", "v2", "V2", "P3"]
timestamp: "2026-10-25T06:47:51Z"
status: "done"
deferred_by: "V2 by roadmap boundary (owner decision 2026-10-02); allocated 2026-10-25 from RS-19 in delivery order 7 of 7"
depends_on: []
effort: "M (2 days)"
milestone: "V2"
priority: "P3"
release: "v2"
source: "planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-review.md"
---

# Illustration archetype references and motion contract

## Goal

Six archetype references in atlas-illustration (fan-out, hub-and-spokes, cycle ring, stacked cards, exploded stack, layered platform), each with a parametric contract (inputs to geometry), a budget, a reproducibility checklist, anti-patterns and a fixture; a selection and confirm-before-drawing step in the skill; a motion contract in illustration-standard.md and the audit: modes none | reveal | step | loop, one clock (fast 160 ms, step 480 ms, hold 720 ms, at most 8 steps and 2 items per step), the static frame always complete, reduced motion shows it.

## Why it matters

Two authors drawing the same figure get different geometry today; the diagram-design type references show how a parametric contract makes two generations identical, and its animation contract is what keeps motion from carrying meaning (RS-19 §5, the owner's same-look-whoever-builds-it requirement from RS-15).

## Milestones

- [x] Six archetype references with contracts and fixtures built by build-all.mjs, audited to zero findings
- [x] Skill workflow: pattern selection, archetype choice, one plan message before drawing
- [x] Motion contract in illustration-standard.md, audit rules for the clock and step limits, reveal and step mapped to data-motion and stories
- [x] Capture of every fixture in light and dark reviewed

## Acceptance criteria

- Each archetype has a reference file with inputs, formulas, budget, checklist and anti-patterns, and a fixture whose geometry the kit derives from the inputs only (two builds from the same inputs produce byte-identical SVG).
- The audit refuses a `data-motion` sequence over 8 steps or with more than 2 items per step, and a figure whose static frame hides a part.
- The skill's workflow section names the selection and the confirm step; a dry run on one request produces the plan message before any file is written.

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
