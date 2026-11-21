---
type: "Roadmap Item"
title: "Document reader: archetypes and the hub"
description: "The Web view draws a document as an article, a reference or a hub, chosen from its kind and content with one optional front-matter key. Lists and tables of asset links become directory rows on one column template, link chains become route cards, and repeated include headings merge."
tags: ["roadmap", "DG-377"]
timestamp: "2026-11-21T18:00:28Z"
status: "planned"
mcp: "in-item"
---

# Document reader: archetypes and the hub

## Goal

The Web view draws a document as an article, a reference or a hub, chosen from its kind and content with one optional front-matter key. Lists and tables of asset links become directory rows on one column template, link chains become route cards, and repeated include headings merge.

## Why it matters

Measured on 2026-11-21: the project page holds 16 tables, 13 of them directories with first columns from 104 to 516 px; the knowledge base stacks 12 headings directly under another heading. One layout cannot serve a whitepaper and a directory. Decision D7 of RS-33.

## Milestones

- [ ] archetypeOf passes archetypes/archetype.cases.json; data-archetype on the Web container; reference body 17/27 and section numbers
- [ ] Front-matter key reader (article, reference, hub) with a diagnostic for other values; documented in docs/authoring-capabilities.md, the document guide the MCP serves and docs/managed-mcp.md, contract version bumped
- [ ] Directory and routes detection and drawing pass archetypes/directory.expected.json; one column template per document; row meta from the resolved asset; restricted links keep text without a link
- [ ] Include heading rules M1 and M2 pass archetypes/include-headings.expected.json; a dropped heading keeps its anchor and leaves the outline
- [ ] Tables with equal headers share a column template; asset icons only in directory rows and reference chips
- [ ] Browser walk step on a hub and a reference document, 1392 and 390 px, light and dark

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 4, archetypes and hub](../../Research/RS-33-document-reader/outputs/2026-11-21-contract-archetypes-and-hub.md) sections 1, 2 and 4; [concept paper](../../Research/RS-33-document-reader/outputs/2026-11-21-document-reader-concept.md) decision D7.
- Fixtures: `tests/fixtures/document-reader/archetypes/`. Reference rule: `scripts/spikes/rs33/fixtures/gen.mjs` (`archetypeOf`). Three cases carry the counts measured on hosted documents ([live frame spike](../../Research/RS-33-document-reader/outputs/2026-11-21-live-frame-spike.md), section 3).
- Files: `src/managed/document-front-matter.ts` and `server/managed/document-kinds.mjs` (the `reader` key and its diagnostic), `src/managed/document-web/web-blocks.ts` (directory and routes marks), `role-tracks.ts`, `web-menu.ts` (dropped headings leave the outline), `docs/authoring-capabilities.md`, `docs/managed-mcp.md`.
- Design: the [interactive prototype](../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Depends on [DG-372](../completed/DG-372-reader-frame-and-type/item.md); heading numbers of the reference archetype need [DG-373](../completed/DG-373-reader-masthead-trust-strip/item.md).
