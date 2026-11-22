---
type: "Research Topic"
title: "Deck rebuild: one-to-one corporate slides as story slides"
description: "Define the additive story design and story features that let a company rebuild every slide of its corporate deck as a story slide an end user cannot tell apart side by side: slide frame (footnote, mirrored section, region weight and alignment, box budget), panels and layout utilities (group panel, tile, fill, stretch, middle, column span, weight), labelled connectors, primitive looks (inline-icon card, title marker, chevron steps, callout kicker), design table styling, a generated legend, and the open story page following a new revision."
tags: ["research", "RS-37"]
timestamp: "2026-11-22T22:44:32Z"
status: "active"
---

# Deck rebuild: one-to-one corporate slides as story slides

## Objective

Define the additive story design and story features that let a company rebuild every slide of its corporate deck as a story slide an end user cannot tell apart side by side: slide frame (footnote, mirrored section, region weight and alignment, box budget), panels and layout utilities (group panel, tile, fill, stretch, middle, column span, weight), labelled connectors, primitive looks (inline-icon card, title marker, chevron steps, callout kicker), design table styling, a generated legend, and the open story page following a new revision.

## Why now / what it feeds

The owner rebuilt a 20-slide corporate deck (dark architecture slides, light card, table and text slides, dividers, cover, end) in Atlas; after RS-36 the colours match, but panels, tile layout, weights, footnotes, card styles, chevrons, legends and arrow labels still cannot be expressed through a design and story content (owner brief 2026-11-22).

## Scope

**In:** Story design schema keys and issued classes for region weight, ink and alignment, panel fill, border, label and tile styles, layout utilities, weight utilities; arrow labels; named primitive looks for card, callout and step-list; design table styling; a legend primitive; a mirrored section layout in the neutral design; the box budget; footnote wiring in the hosted player; the story page refresh on a new head revision; a generic fixture design and a 20-slide fixture story; one hosted browser check with a side-by-side sheet.

**Out:** Literal colours, inline styles or inline SVG in slide content; hand-written CSS in stories; company or product names in code, schema, class names or fixtures; diagram kinds (RS-36 Part A); PPTX export; deploying.

## Deliverable

outputs/contract.md (keys, classes, defaults, diagnostics, additivity rule) and outputs/fixtures.md (the fixture design and the slide-by-slide plan for the 20-slide fixture story), plus the DG items in the V2 backlog that implement them; audience: the implementing agent and the owner.

## Success criteria

On the hosted dev app the fixture story's 20 slides, screenshotted next to the 20 reference PNGs, show the same layout, colours, panel frames, outlines, arrows, type weights, footnotes and card styles, with every remaining difference listed; existing story tests and validation pass; a story without the new options produces identical slide HTML; unit tests per item.
