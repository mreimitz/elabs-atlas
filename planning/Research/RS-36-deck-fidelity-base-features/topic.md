---
type: "Research Topic"
title: "Deck fidelity: brand fills, dark canvas and story design extensions"
description: "Define the additive base features that let an end user see a brand slide deck and its Atlas rebuild as one visual language: theme-role fills, outlines, a dark canvas, slide-scale labels, two-way arrows, label cells and legends on diagrams; custom tokens, outlines, arrows, icons and size-qualified contrast in story designs; two story bugs; admin MCP access to designs and themes."
tags: ["research", "RS-36"]
timestamp: "2026-11-22T13:33:21Z"
status: "active"
---

# Deck fidelity: brand fills, dark canvas and story design extensions

## Objective

Define the additive base features that let an end user see a brand slide deck and its Atlas rebuild as one visual language: theme-role fills, outlines, a dark canvas, slide-scale labels, two-way arrows, label cells and legends on diagrams; custom tokens, outlines, arrows, icons and size-qualified contrast in story designs; two story bugs; admin MCP access to designs and themes.

## Why now / what it feeds

An owner is rebuilding a brand deck (dark navy ground, colour-coded tiles, dashed customer-owned blocks, two-way arrows) in Atlas; side by side the two look like different products, and neither YAML nor templates can close the gap (owner evidence 2026-11-22).

## Scope

**In:** Marketecture and architecture keys fill, outline, style.canvas, density, two-way arrows, titlePlacement cell, legend; story design custom tokens, vocabulary.outlines, arrow utilities, data-icon in free HTML, contrast minPx and weight; the ink-on-fill bug; the render-unavailable bug; admin-only MCP read and write of story designs and themes.

**Out:** Literal colours in diagram or slide content; inline styles or inline SVG; organization names in code, schema or class names; deploying to the hosted instance; new diagram kinds; PPTX export.

## Deliverable

outputs/contract.md (keys, values, defaults, diagnostics) and outputs/fixtures/ (deck slides 4, 9 and 13 as marketecture YAML, slide 4 as story HTML), plus the DG items that implement them.

## Success criteria

On the dev app the three marketecture fixtures and the story fixture render next to the deck slide PNGs with the same colours, layout and readable bold labels; every existing diagram and story without the new keys renders as before (unit tests per item); one browser check at the end.

## Items

DG-415 (fills, outlines), DG-416 (dark canvas, presentation density), DG-417 (two-way arrows, label cells, legend), DG-418 (story design tokens, outlines, arrows, icons, contrast conditions), DG-419 (ink-on-fill and render-unavailable fixes), DG-420 (admin MCP for designs and themes). Contract: [outputs/contract.md](outputs/contract.md); fixtures: [outputs/fixtures.md](outputs/fixtures.md).
