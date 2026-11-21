---
type: "Roadmap Item"
title: "Document reader: reading frame and type"
description: "The Web view reads on a frame of its own: one text edge at a 608 px measure, a lane beside it, wide blocks across both, a type scale built for reading (body 19/31, dense blocks never below 16/26), spacing by role, a paper surface, and no print rules."
tags: ["roadmap", "DG-372"]
timestamp: "2026-11-21T18:40:00Z"
status: "active"
mcp: "n/a: presentation of the Web view only, no hosted capability"
---

# Document reader: reading frame and type

## Goal

The Web view reads on a frame of its own: one text edge at a 608 px measure, a lane beside it, wide blocks across both, a type scale built for reading (body 19/31, dense blocks never below 16/26), spacing by role, a paper surface, and no print rules.

## Why it matters

Measured on 2026-11-21: body text runs 1024 px wide at 16 px (about 140 characters a line), designed blocks sit at 14 px, every block is 16 px from the next, and ten page breaks are drawn as green rules. The live spike showed 65 to 75 characters a line on the proposed frame with the existing subgrid rules following unchanged. Decisions D1, D2, D4, D5, D10 of RS-33.

## Milestones

- [x] Tracks resolve as tests/fixtures/document-reader/frame/tracks.cases.json for every listed container width; body and wide share one start line; the rail column exists and stays empty until the outline item
- [x] Type scale and spacing of frame/tokens.json in the Web presentation, wide and below 640 px; headings on the strong foreground token; reading pane on the card surface
- [x] Role table and rhythm delta of frame/role-tracks.delta.json: the margin track present with a lane, figcaption[of wide] removed, columns exempt from R2 and stacking below 640 px of their own width
- [x] A page break draws nothing in the Web presentation; the visual editor keeps its mark
- [x] web-column-width, web-type-scale and web-document-contract tests updated; each fails on the stylesheet before the change
- [x] Browser walk step at 1392 and 390 px, light and dark, together with the masthead item (the frame alone makes the hero taller, spike F2)

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 1, frame and type](../../Research/RS-33-document-reader/outputs/2026-11-21-contract-frame-and-type.md) (all sections); [concept paper](../../Research/RS-33-document-reader/outputs/2026-11-21-document-reader-concept.md) decisions D1, D2, D4, D5, D10.
- Fixtures: `tests/fixtures/document-reader/frame/` (`tokens.json`, `tracks.cases.json`, `role-tracks.delta.json`). Reference rules: `scripts/spikes/rs33/fixtures/gen.mjs` (`FRAME`, `resolveFrame`); port them, do not import the spike.
- Evidence: [live frame spike](../../Research/RS-33-document-reader/outputs/2026-11-21-live-frame-spike.md). Its stylesheet `scripts/spikes/rs33/frame-override.css` shows which shipped selectors the change touches; the item edits the source rules and uses neither `html` prefixes nor `!important`.
- Files: `src/managed/document-web/web-grid.css`, `role-tracks.ts`, `web-layout.ts`, the Web container in `src/managed/markdown-document-workspace.tsx`, the page-break rule in `src/index.css`.
- Design: the [interactive prototype](../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Order: first. It reaches the hosted app only together with [DG-373](../completed/DG-373-reader-masthead-trust-strip/item.md) (the frame alone makes the hero taller) and [DG-376](../completed/DG-376-reader-bands-and-dense-blocks/item.md) follows directly (the long band grows on the new frame).
- Not in this item: lane groups and figure sizes ([DG-374](../DG-374-reader-figure-system/item.md)); the rail's content ([DG-375](../DG-375-reader-outline-rail/item.md)); the product and project pages' measure (they keep today's).
