---
type: "Roadmap Item"
title: "Document reader: figure system"
description: "Every picture in the Web view has one frame, sits centred on the track its size earns, never above natural size, keeps its space before it is drawn, and carries a number, a caption line, provenance and its controls; author status is a badge."
tags: ["roadmap", "DG-374"]
timestamp: "2026-11-21T18:00:28Z"
status: "planned"
mcp: "n/a: presentation of the Web view only, no hosted capability"
---

# Document reader: figure system

## Goal

Every picture in the Web view has one frame, sits centred on the track its size earns, never above natural size, keeps its space before it is drawn, and carries a number, a caption line, provenance and its controls; author status is a badge.

## Why it matters

Measured on 2026-11-21: diagrams are pinned to the start of a 1024 px row (one 82 px off centre, a 261 by 703 diagram beside 760 px of nothing), none shows a caption, the draft note sits in the caption's place, and pages grow by up to 1163 px after load because a placeholder keeps at most 240 px.

## Milestones

- [ ] sizeFigure passes figures/size-class.cases.json; an authored width, align or crop still wins; data-size on the block
- [ ] reserveFigure passes figures/reserve.cases.json; remembered sizes in guarded localStorage (atlas:figure-size:v1, 500 entries); scroll height unchanged after first paint on a repeat visit
- [ ] Lane groups pass figures/lane-groups.cases.json; comment anchors and section editing address the blocks inside a group unchanged
- [ ] One frame for every figure; numberFigures passes figures/numbering.cases.json; caption line and provenance from EmbedEntry and EmbedPart as they are
- [ ] Draft and withdrawn status as a badge on the frame, absent on paper; expand and lens controls visible at rest
- [ ] web-figures test updated; browser walk step on a document with a wide, a body and a lane figure, light and dark

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 2, figures](../../Research/RS-33-document-reader/outputs/2026-11-21-contract-figures.md) (all sections).
- Fixtures: `tests/fixtures/document-reader/figures/`. Reference rules: `scripts/spikes/rs33/fixtures/gen.mjs` (`sizeFigure`, `reserveFigure`, `numberFigures`, `laneGroups`).
- Files: `src/managed/figures/diagram-figure.tsx`, `story-figure.tsx`, `framed-picture.tsx`, `framing.ts`, `src/managed/document-web/web-layout-extension.tsx` (block wrappers, the lane group), `web-grid.css`.
- First step: prove that a lane group wrapper leaves comment anchors and section editing addressing the blocks inside it; if it does not, stop and report before building the rest.
- Design: the [interactive prototype](../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Depends on [DG-372](../completed/DG-372-reader-frame-and-type/item.md) (the margin track). Not in this item: the lightbox's layout, galleries' inner layout, the figures tab ([DG-375](../DG-375-reader-outline-rail/item.md)).
