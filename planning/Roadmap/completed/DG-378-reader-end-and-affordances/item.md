---
type: "Roadmap Item"
title: "Document reader: the end of the document and reader affordances"
description: "A document ends in order: notes, the live assets it is built from, the previous and next document in its folder, the colophon. Footnotes also stand in the lane beside their paragraph, and headings offer a copyable section link."
tags: ["roadmap", "DG-378"]
timestamp: "2026-11-22T01:59:59Z"
status: "done"
mcp: "n/a: presentation of the Web view only, no hosted capability"
---

# Document reader: the end of the document and reader affordances

## Goal

A document ends in order: notes, the live assets it is built from, the previous and next document in its folder, the colophon. Footnotes also stand in the lane beside their paragraph, and headings offer a copyable section link.

## Why it matters

Today the footnotes come after the closing legal band and the page stops; a reader has no way to copy a link to a section. Section 5.9 and 5.10 of the RS-33 concept.

## Milestones

- [x] End matter in the contract's order; a closing band is drawn after the notes
- [x] Footnotes as margin blocks beside the paragraph that refers to them when the frame has a lane, as a popover otherwise, and always listed at the end
- [x] Built from live assets: one row per resolved embed with title, kind and state, from the embeds the page already resolves
- [x] Previous and next in the folder by the folder's order, only for documents the reader may open
- [x] Heading anchor on hover and focus copies the section link; keyboard reachable
- [x] Browser walk step, light and dark

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)

## Contract, fixtures and scope

- Binding: [contract 4, archetypes and hub](../../../Research/RS-33-document-reader/outputs/2026-11-21-contract-archetypes-and-hub.md) section 5; [contract 2, figures](../../../Research/RS-33-document-reader/outputs/2026-11-21-contract-figures.md) section 4 (footnotes as margin blocks).
- Fixtures: none of its own; the lane-group cases cover the footnote placement. The item adds a render test for the order of the end matter.
- Design: the [interactive prototype](../../../Research/RS-33-document-reader/outputs/document-reader-prototype.md) is the reference for structure, order and sizes. Colours, surfaces and components come from the active theme and brand-ui (RS-20 decision); nothing is hard-coded and no organisation name enters code.
- Depends on [DG-374](../DG-374-reader-figure-system/item.md) (lane groups).
