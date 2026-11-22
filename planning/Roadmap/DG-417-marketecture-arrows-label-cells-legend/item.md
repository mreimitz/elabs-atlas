---
type: "Roadmap Item"
title: "Marketecture two-way arrows, layer label cells and legend"
description: "Marketecture arrows can point both ways (a <-> b or direction both), a layer's title can be drawn as a filled label cell at the start of its row, and an optional legend lists the fills and outlines used (RS-36 contract A4, A6, A7)."
tags: ["roadmap", "DG-417"]
timestamp: "2026-11-22T13:36:11Z"
status: "planned"
mcp: "in-item"
---

# Marketecture two-way arrows, layer label cells and legend

## Goal

Marketecture arrows can point both ways (a <-> b or direction both), a layer's title can be drawn as a filled label cell at the start of its row, and an optional legend lists the fills and outlines used (RS-36 contract A4, A6, A7).

## Why it matters

Deck slides show two-way data paths, a label column for each tier and a colour legend; without them the rebuilt slide loses meaning, not just looks.

## Milestones

- [ ] arrow sugar and direction key with heads at both ends
- [ ] titlePlacement cell and titleFill on horizontal regions
- [ ] legend none, auto and label map drawn inside the sheet; unit tests; unchanged default

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
