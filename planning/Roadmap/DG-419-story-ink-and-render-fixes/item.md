---
type: "Roadmap Item"
title: "Story ink-on-fill and render-unavailable fixes"
description: "A written ink class wins over a fill's implied ink, and story_render's render-unavailable on the hosted deployment is explained, fixed where the cause is code, and covered by an operator check where it is environmental (RS-36 contract B6, B7)."
tags: ["roadmap", "DG-419"]
timestamp: "2026-11-22T13:36:15Z"
status: "planned"
mcp: "n/a: fixes existing behaviour of story_render and the issued classes; no new capability"
---

# Story ink-on-fill and render-unavailable fixes

## Goal

A written ink class wins over a fill's implied ink, and story_render's render-unavailable on the hosted deployment is explained, fixed where the cause is code, and covered by an operator check where it is environmental (RS-36 contract B6, B7).

## Why it matters

Dark text on a teal tile renders white, and an author's render check fails on the hosted instance, so authors cannot see or trust their slides.

## Milestones

- [ ] ink-on-fill regression test that fails without the fix
- [ ] render-unavailable conditions traced, fixed or documented in the runbook

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
