---
type: "Roadmap Item"
title: "Document reader: masthead and trust strip"
description: "Every document opens with a masthead of at most 400 px: eyebrow, the title as the one h1, the dek, and a trust strip (owner, publication state, date, reading time, live references, Copy link, Copy Markdown). A hero picture is drawn only when the artwork qualifies. Chapters become h2."
tags: ["roadmap", "DG-373"]
timestamp: "2026-11-21T17:40:03Z"
status: "done"
mcp: "n/a: presentation of the Web view only, no hosted capability"
---

# Document reader: masthead and trust strip

## Goal

Every document opens with a masthead of at most 400 px: eyebrow, the title as the one h1, the dek, and a trust strip (owner, publication state, date, reading time, live references, Copy link, Copy Markdown). A hero picture is drawn only when the artwork qualifies. Chapters become h2.

## Why it matters

The reviewed whitepaper opens with a 918 px hero whose picture is a 1182 by 90 streak stretched to 1024 by 448, and no body text on the first screen; the title is a p and chapters start at h3. Decision D6 of RS-33.

## Milestones

- [x] Masthead on the wide track from the synthesised main hero, at most 400 px at 1440 by 900 with the first paragraph visible; an authored hero variant still draws as RS-20 defines
- [x] heroPicture rule passes masthead/hero-picture.cases.json; brand artwork is never stretched into a picture box
- [x] Trust strip fields in order; the references chip passes masthead/references-chip.cases.json; reading time passes outline/reading-time.cases.json
- [x] Web presentation heading elements: title h1, chapter h2, section h3, subsection h4; Pages and PDF unchanged; ids and anchors unchanged
- [x] Copy Markdown copies the flattened Markdown of the existing export
- [x] document-heroes and web-type-scale tests updated; browser walk step with the frame item

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 3, outline and masthead](../../../Research/RS-33-document-reader/outputs/2026-11-21-contract-outline-and-masthead.md) sections 1 and 2; [concept paper](../../../Research/RS-33-document-reader/outputs/2026-11-21-document-reader-concept.md) decision D6.
- Fixtures: `tests/fixtures/document-reader/masthead/` and `tests/fixtures/document-reader/outline/reading-time.cases.json`. Reference rules: `scripts/spikes/rs33/fixtures/gen.mjs` (`heroPicture`, `referencesChip`, `readingMinutes`).
- Files: `src/managed/document-web/document-hero.tsx`, `web-blocks.ts` (the synthesised main hero), `src/documentation/documentation-markdown.tsx` (heading elements for the Web presentation only), `web-grid.css`.
- Design: the [interactive prototype](../../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Order: second, released with [DG-372](../../DG-372-reader-frame-and-type/item.md).
- Not in this item: the changed-since line ([DG-379](../../DG-379-reader-changed-since-last-visit/item.md)); the outline ([DG-375](../../DG-375-reader-outline-rail/item.md)).
