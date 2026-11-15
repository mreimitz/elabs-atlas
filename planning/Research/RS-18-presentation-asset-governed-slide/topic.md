---
type: "Research Topic"
title: "Presentation assets and interactive storytelling"
description: "Extend the governed slide foundation into branching stories across Atlas assets, with presenting, independent exploration, visual editing and external AI assistance."
tags: ["research", "RS-18"]
timestamp: "2026-11-01T09:54:29Z"
status: "active"
---

# Presentation assets and interactive storytelling

## Current experience review — 2026-11-01

**Navigation and creative brand composition:** [Presenter navigation, interactive primitives and
asset composition](outputs/2026-11-01-navigation-brand-and-asset-composition.md) develops how
objects reveal, focus, inspect, explore-and-return or continue; how approved scene families keep
brand identity while allowing expressive composition; and how references become hero visuals,
focused details and designated decorative artwork. These are proposals. Frame variation and action
cue visibility await owner answers; these added interactions are not implemented in the study.

**Primary end-to-end study:** [Unified creator, presenter and audience experience](outputs/2026-11-01-story-experience.md),
with [detailed experience and motion design](outputs/2026-11-01-story-experience-design.md) and
[interaction evidence and critique](notes/2026-11-01-story-experience-review.md).
It connects a narrative brief, three audience routes, supporting assets, the actual branded map,
focused editing, preparation, a separate audience window, exploration and follow-up preview.
The owner asked for a much stronger first experience and confirmed that the showcase can cover
business, technical and leadership audiences. Those routes share one story and its sources.

This is a tested local concept artifact, not hosted feature delivery. It follows the later owner
decisions below. The earlier Studio remains the detailed study for connected insertion, drag
reorder and reuse gestures; the new study connects the lifecycle without claiming to replace
all of its mechanics. No roadmap status or engine approval changes in this iteration.

## Current research iteration — 2026-10-31

Reopened at the owner's request to develop a stronger interactive storytelling concept. The
story may move between slides, native diagrams/illustrations, an external demo and video, with
a main route and optional paths chosen during presenting. Both live presenting and independent
exploration, and both visual editing and external AI assistance, belong in the first-version
concept. See the [owner direction](notes/2026-10-31-storytelling-owner-direction.md).

**Current complete experience concept:** [Premium storytelling experience](outputs/2026-10-31-premium-story-experience.md)
extends the studio with audience-specific routes, preparation and rehearsal, presenter controls,
scene beats, independent exploration, live reuse management, readiness and reviewed follow-up.
It includes concrete screen behavior, failure handling, a research sequence and testable design
gates. These are concept recommendations, not new implementation commitments. The November 1 unified study now demonstrates a subset of these journeys; its provenance lists
the exact implemented and remaining boundaries.

**Detailed authoring UI/UX:** [Story Studio interaction specification](outputs/2026-10-31-story-studio-interaction-design.md)
and [detailed authoring study](outputs/2026-10-31-story-studio.md) cover cards, expandable sections,
contextual creation, library insertion, drag/reorder semantics, connections and focused editing.

**Prior refinement:** [authoring, live reuse and interactive openings](outputs/2026-10-31-story-authoring-and-reuse.md),
with an [actual brand-ui flow interaction study](outputs/2026-10-31-story-authoring-study.md).
The owner confirmed dynamic references with notification only, without consumer adoption.

**Planning reconciliation (2026-10-31, afternoon):** the owner answered the eleven scope
questions (S12–S22, in the [owner direction](notes/2026-10-31-storytelling-owner-direction.md)),
and the concept was turned into a roadmap proposal: a
[delivery plan](outputs/2026-10-31-storytelling-delivery-plan.md) with phases, a dependency graph
and the first usable release boundary (Present and Explore both inside it); a
[current-state assessment and reconciliation](outputs/2026-10-31-storytelling-current-state-and-reconciliation.md)
of the shipped presentation foundation and of every existing item; a
[traceability matrix](outputs/2026-10-31-storytelling-traceability-matrix.md); and a
[decision register](outputs/2026-10-31-storytelling-decision-register.md). Ten roadmap items were
allocated (DG-287 to DG-296) and the eight planned deck items (DG-223 to DG-230) received
proposal amendments; the technical questions were placed in
[RS-26 story platform investigations](../RS-26-story-platform-investigations/topic.md). All of it
was approved by the owner the same evening (S23), who also confirmed P27 (S24): the items are
roadmap commitments, each planned until briefed; no item is done, no release hold changed.

**Deliverable:** a [product and experience concept](outputs/2026-10-31-interactive-storytelling-concept.md),
a [reviewable interaction study](outputs/2026-10-31-storytelling-walkthrough.md), and a comparison
with the existing slide roadmap. Success means that the story/scene/asset distinction, route and
return semantics, authoring, two viewing modes, permissions and compatibility questions are
concrete enough for owner review. Implementation, roadmap allocation and production delivery
are outside this iteration. The previous research and accepted slide-template decisions remain
the historical basis; the new recommendations are draft until reviewed.

## Original slide-deck brief — 2026-10-24

The sections below record the previous iteration, completed when its ten items were allocated.
The new concept explicitly identifies which assumptions need revision; this historical brief is
not authorization to implement the revised story model.

## Objective

Define the Presentation asset (Markdown slides with directives, compiled to brand-template primitives on a fixed 16:9 canvas rendered by reveal.js 6) and the central governance of its brand templates, layouts and primitives so that human- and Claude-authored content stays on brand while keeping design freedom inside content areas.

## Why now / what it feeds

The owner wants presentations as the third non-diagram asset kind after documents (RS-10 D1 reserved the seam); the open-source library choice and the brand-enforcement model were researched on 2026-10-24 and the owner's decisions must be recorded before DG items are cut; implementation is queued after the UI/UX review (RS-16) and the collaboration work (RS-17).

## Scope

**In:** Presentation source format (Markdown, slide separators, per-slide front matter, directives with position attributes); the governed brand-template asset (master fixed zones, named layouts with slots, primitive vocabulary, tokens, icon ids, artwork, transitions) kept in Public under folder-owner governance, several templates with one default, .potx import as a starting point; the eight-layer enforcement stack (vocabulary, schema validation, sanitizer allowlist with diagnostics, token-only classes, @layer isolation, visual gate, template versioning); template freshness (always latest, manual pin and compare); rendering on reveal.js 6 via @revealjs/react with Atlas primitives on a 1920x1080 canvas; kinds (customer pitch, solution walkthrough, internal update, document-derived); embeds of diagrams (static figure, story stepping on one slide, story expanded per slide, live canvas), charts and data tables, document parts and presentation parts via the asset-kind registry fragments(); visual editor (sorter, slot editing, pickers, free positioning except fixed elements); presenter view, notes, fragments, transitions, overview, deep links; PDF export one slide per page in the browser with export record and internal-only drops; copies per customer with live embeds; MCP (contract, validate with brand diagnostics, render slide PNG, create/edit, draft from documents and diagrams) and an authoring skill; comments and history/compare with thumbnails from day one; starter decks in Public/Templates; the pilot (recreate an existing the organization customer pitch deck).

**Out:** PPTX export and external/guest sharing (later, for all assets); self-contained offline HTML export (PDF suffices); 4:3 canvas; live organization data on slides (seam only); a visual template designer (second phase); pixel-faithful automatic .potx conversion; server-side headless Chromium; real-time co-editing; implementing the DG items (research only now, items after RS-16 and RS-17 work).

## Deliverable

A concept output (format, template model, enforcement stack, rendering architecture, embeds, editor, export, MCP, delivery seams) plus the owner-interview note and the two research notes (library landscape, brand-enforcement patterns), for the owner and the sessions that will cut and build the DG items.

## Success criteria

Every owner decision of 2026-10-24 is recorded with an id; the library choice (reveal.js 6 + own primitives) and the enforcement stack are justified against the researched alternatives with sources; the brand-template asset, its governance and versioning are specified well enough to cut DG items; the seams to documents, diagrams, comments/history and MCP are named; the owner confirms the concept and the proposed item split.
