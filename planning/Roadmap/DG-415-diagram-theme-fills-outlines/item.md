---
type: "Roadmap Item"
title: "Diagram theme fills and outlines"
description: "Marketecture tiles and regions and architecture nodes and zones take an optional fill named after a theme role (with automatic text ink) and an optional solid or dashed outline (RS-36 contract A1, A3)."
tags: ["roadmap", "DG-415"]
timestamp: "2026-11-22T13:35:49Z"
status: "planned"
mcp: "in-item"
---

# Diagram theme fills and outlines

## Goal

Marketecture tiles and regions and architecture nodes and zones take an optional fill named after a theme role (with automatic text ink) and an optional solid or dashed outline (RS-36 contract A1, A3).

## Why it matters

Brand decks colour-code blocks by family and mark customer-owned blocks with dashed outlines; Atlas draws every tile the same, so a rebuilt slide reads as another product.

## Milestones

- [ ] fill and outline keys in dialect, schema, completions and docs for both kinds; new diagram.infra theme role
- [ ] renderers paint fills with contrast-picked ink and outlines on canvas, viewer and export
- [ ] unit tests per key; diagrams without the keys unchanged; spec_schema carries the keys and the MCP contract version is bumped

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)
