---
type: "Research Topic"
title: "Story platform investigations: bounded studies before the storytelling build"
description: "Answer, with evidence, the ten technical and design questions that the storytelling roadmap items (DG-287 to DG-296 and the amended DG-223 to DG-230) depend on: story identities and the source envelope grammar, nested reuse and contextual return, source compatibility and publication impact, presenter/audience synchronization and focus ownership, diagram walkthrough integration, cross-asset permissions and revocation, media lifecycle and demo fallback, large-story performance budgets, migration of the presentation kind to the story kind, and the renderer ownership between reveal.js and the navigation controller."
tags: ["research", "RS-26"]
timestamp: "2026-10-31T17:06:00Z"
status: "active"
---

# Story platform investigations: bounded studies before the storytelling build

## Objective

Answer, with evidence, the ten technical and design questions that the storytelling roadmap items (DG-287 to DG-296 and the amended DG-223 to DG-230) depend on: story identities and the source envelope grammar, nested reuse and contextual return, source compatibility and publication impact, presenter/audience synchronization and focus ownership, diagram walkthrough integration, cross-asset permissions and revocation, media lifecycle and demo fallback, large-story performance budgets, migration of the presentation kind to the story kind, and the renderer ownership between reveal.js and the navigation controller.

## Why now / what it feeds

The owner decided on 2026-10-31 that Presentations become Stories (one kind, extended), with authored routes, full live reuse (nested, inputs, compatibility) in the first usable release, revisions fixed per session with immediate revocation, nothing stored about sessions, no steering of external frames, and PDF as the only offline form. Each of these decisions needs a bounded investigation before the dependent item can carry measurable acceptance criteria; the concept documents name the questions but hold no evidence.

## Scope

**In:** Ten bounded studies, each with one question, at least two compared alternatives, produced evidence (prototype, fixture, benchmark or contract trace) and the decision it unlocks; numerical performance budgets measured on representative synthetic stories; a migration dry run of the presentation kind; a navigation-controller prototype for nested reuse; a focus-ownership prototype between two windows.

**Out:** Product implementation of any story item; user-visible UI; changes to shipped contracts; external-provider integrations (owner decision S17: no steering of external frames); server-side session storage or analytics (S16); guest sharing (S12).

## Deliverable

Three outputs in order. First, the [study plan](outputs/2026-10-31-study-plan.md): for each of the ten studies its question, why it blocks, the alternatives to compare, the evidence to produce, the decision sentence it unlocks, its bound and the inputs already in the repository. Second, as each study runs, one note under notes/ with its evidence (fixture, test, measured table or contract trace), the alternative chosen and the decision sentence copied into the item it unblocks. Last, an outputs/ summary that lists each decision as unlocked or still open and the numerical budgets, with machine and dataset, to copy into DG-291 and DG-292.

## Success criteria

The study plan exists before any study runs and names, per study, the question, the alternatives and the bound; every study that runs leaves one note whose decision sentence the unblocked roadmap item cites; every answer rests on evidence inside the repository (fixture, test, benchmark output or contract line), not on desk research alone; the performance budgets in the closing summary are observed numbers with the machine and dataset stated; no study ends with "research more".
