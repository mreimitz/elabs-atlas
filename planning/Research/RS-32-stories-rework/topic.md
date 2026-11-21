---
type: "Research Topic"
title: "Stories rework: story page, one player, slide editor, object model and motion"
description: "What must change in Atlas stories so that a non-coder can author, animate and present a story entirely in the UI, and in which order should it be built?"
tags: ["research", "RS-32"]
timestamp: "2026-11-21T10:21:53Z"
status: "active"
---

# Stories rework: story page, one player, slide editor, object model and motion

## Objective

What must change in Atlas stories so that a non-coder can author, animate and present a story entirely in the UI, and in which order should it be built?

## Why now / what it feeds

The owner judges the story feature not production-grade (2026-11-21): editing in the UI is missing, there are no transition options, and no object or morph logic. The review of the code and the running app confirmed it; the rework feeds a sequence of roadmap items for the coding agent.

## Scope

**In:** The story page and its edit mode, the reader and presenter merged into one player, the slide editor (filmstrip, insert, placeholders, undo, validation wording), element identity, transitions, builds, auto-animate, hidden and route visibility, links inside slides, the MCP operations each of these needs. Benchmarks: Slides.com, reveal.js, Slidev, Prezi.

**Out:** PPTX export, external sharing, realtime co-editing, comments on slides (DG-229), the Design area editors, custom CSS classes, free easing curves and durations, grid navigation. Autoplay and remote audience are scoped but last.

## Deliverable

A rework plan with product decisions, a feature map of the Slides.com animation model against Atlas, and three contracts for the coding agent (element ids, motion, operations) with fixtures; then roadmap items per work package.

## Success criteria

Every finding carries evidence from the code or the running app; every work package has measurable acceptance criteria; the contracts are precise enough that an implementer needs no design decision of their own; the owner's decisions of 2026-11-21 are recorded.
