---
type: "Roadmap Item"
title: "Document reader: bands, tinted sections and dense blocks"
description: "A band is a short accent; a band over 120 words is drawn as a tinted section on the wide track with body-colour text. Stat callouts and pull quotes get their reading sizes. No designed block draws text below 16/26."
tags: ["roadmap", "DG-376"]
timestamp: "2026-11-21T17:40:24Z"
status: "done"
mcp: "n/a: presentation of the Web view only, no hosted capability"
---

# Document reader: bands, tinted sections and dense blocks

## Goal

A band is a short accent; a band over 120 words is drawn as a tinted section on the wide track with body-colour text. Stat callouts and pull quotes get their reading sizes. No designed block draws text below 16/26.

## Why it matters

The reviewed whitepaper holds a 1368 px dark band with 14 px white text (1550 px on the new frame, spike F3), and columns, features and steps at 14/26 beside 16 px paragraphs. Decision D8 of RS-33.

## Milestones

- [x] bandForm passes bands/band-form.cases.json; the opening band and a band that opens with a heading keep their form; print unchanged
- [x] Tinted section: light tint of the band's tone from the theme, body-colour text 16/26, 12 px radius, children on text and wide inside it
- [x] Stat callout (56 px number, 20/28 sentence, two hairlines) and pull quote (26/36, attribution 14/20)
- [x] On the whitepaper fixture no band taller than 480 px except the opening; contrast of every text on tint and band meets the theme's pairs in light and dark
- [x] Browser walk step, light and dark

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 4, archetypes and hub](../../../Research/RS-33-document-reader/outputs/2026-11-21-contract-archetypes-and-hub.md) section 3; [contract 1, frame and type](../../../Research/RS-33-document-reader/outputs/2026-11-21-contract-frame-and-type.md) section 3 (dense blocks); [concept paper](../../../Research/RS-33-document-reader/outputs/2026-11-21-document-reader-concept.md) decision D8.
- Fixtures: `tests/fixtures/document-reader/bands/band-form.cases.json`. Reference rule: `scripts/spikes/rs33/fixtures/gen.mjs` (`bandForm`).
- Files: `src/managed/document-web/web-blocks.ts` (the `long` mark from `facts.words`), `role-tracks.ts` (`band[long]`), `web-grid.css`, `src/managed/blocks/whitepaper-blocks.css` for the Web presentation only.
- Design: the [interactive prototype](../../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Depends on [DG-372](../../DG-372-reader-frame-and-type/item.md). Print forms (`PRINT_FORMS`) do not change.
