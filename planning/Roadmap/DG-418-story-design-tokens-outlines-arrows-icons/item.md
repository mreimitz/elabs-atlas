---
type: "Roadmap Item"
title: "Story design tokens, outlines, arrows, icons and contrast conditions"
description: "A story design may add its own colour tokens with issued fill and ink classes, declare outline classes, use CSS arrow utilities and template icons in free slide HTML, and qualify a contrast rule by minimum size and weight (RS-36 contract B1 to B5)."
tags: ["roadmap", "DG-418"]
timestamp: "2026-11-22T13:36:13Z"
status: "planned"
mcp: "in-item"
---

# Story design tokens, outlines, arrows, icons and contrast conditions

## Goal

A story design may add its own colour tokens with issued fill and ink classes, declare outline classes, use CSS arrow utilities and template icons in free slide HTML, and qualify a contrast rule by minimum size and weight (RS-36 contract B1 to B5).

## Why it matters

The validator refuses the deck's panel and infrastructure blues, dashed outlines, arrows and icons between HTML tiles, and its own white-on-teal labels, so dense dark slides cannot be rebuilt natively.

## Milestones

- [ ] custom tokens and vocabulary.outlines issue classes
- [ ] arrow utilities and data-icon in the sanitizer and renderer
- [ ] contrast.allowed minPx and weight in the validator; unit tests; existing designs unchanged

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
