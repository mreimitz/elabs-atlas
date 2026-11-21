---
type: "Roadmap Item"
title: "Document reader: outline rail"
description: "On a container of at least 1040 px an outline rail on the left replaces the section bar: numbered chapters, the open chapter's sections, the current heading, a progress line, percent read and minutes left, and a figures tab. Below that width the Contents control stays."
tags: ["roadmap", "DG-375"]
timestamp: "2026-11-21T18:00:28Z"
status: "planned"
mcp: "n/a: presentation of the Web view only, no hosted capability"
---

# Document reader: outline rail

## Goal

On a container of at least 1040 px an outline rail on the left replaces the section bar: numbered chapters, the open chapter's sections, the current heading, a progress line, percent read and minutes left, and a figures tab. Below that width the Contents control stays.

## Why it matters

The section bar is a third row of chrome (141 px of 900 above the text), repeats the title, fits four or five chapters before More and hides sub-levels. The owner recalled a sticky menu left of the content. Decision D3 of RS-33, reversing the sticky bar of RS-20 and RS-24.

## Milestones

- [ ] Rail model from deriveWebMenu passes outline/outline.expected.json (chapters, sections, not listed, the four states); the title is not an entry
- [ ] Progress line, percent read and minutes left; current heading by the reading line; one open chapter; own scroll with 20 chapters of 8 sections
- [ ] Figures tab lists the numbered figures and scrolls to them
- [ ] Keyboard: Up, Down, Enter in the rail; [ and ] to the previous and next listed heading; visible focus
- [ ] Below 1040 px the Contents control in a 40 px bar with current heading and percent; the chaptersThatFit overflow is retired; Edit this section stays on an entry's menu
- [ ] Browser walk step at 1392, 1039 and 390 px, light and dark

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 3, outline and masthead](../../Research/RS-33-document-reader/outputs/2026-11-21-contract-outline-and-masthead.md) section 3; [concept paper](../../Research/RS-33-document-reader/outputs/2026-11-21-document-reader-concept.md) decision D3 (reverses the sticky bar of RS-20 and the 40 px section bar of RS-24 on wide containers).
- Fixtures: `tests/fixtures/document-reader/outline/outline.md`, `outline.expected.json`, `reading-time.cases.json`.
- Files: `src/managed/document-web/web-section-menu.tsx` (becomes the narrow control), `web-menu.ts` (the model, unchanged in shape), a new rail component beside them, `src/managed/markdown-document-workspace.tsx`, `src/managed/reading-anchor.ts`.
- Design: the [interactive prototype](../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Depends on [DG-372](../completed/DG-372-reader-frame-and-type/item.md) (the rail column) and [DG-373](../completed/DG-373-reader-masthead-trust-strip/item.md) (heading elements); the figures tab needs [DG-374](../DG-374-reader-figure-system/item.md) and ships empty-safe without it.
- Not in this item: changed dots ([DG-379](../DG-379-reader-changed-since-last-visit/item.md)).
