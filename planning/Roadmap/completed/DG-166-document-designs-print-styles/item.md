---
type: "Roadmap Item"
title: "Document designs and print styles"
description: "A document names a design (front matter design:, defaulting from its kind's export style, plain without a kind); a design module sets the branded cover (type label, category eyebrow, title, subtitle), the running footer, heading, list, table and lead styles and chapter openers, read the same by the paged view and the PDF; a Whitepaper design and the plain design ship."
tags: ["roadmap", "DG-166", "documents"]
timestamp: "2026-10-18T15:03:38Z"
status: "done"
depends_on: []
---

# Document designs and print styles

## Goal

A document names a design (front matter design:, defaulting from its kind's export style, plain without a kind); a design module sets the branded cover (type label, category eyebrow, title, subtitle), the running footer, heading, list, table and lead styles and chapter openers, read the same by the paged view and the PDF; a Whitepaper design and the plain design ship.

## Why it matters

Every document kind prints the same plain layout today; the owner's organization whitepaper sample needs a branded look (RS-14 gap 2.1).

## Order and dependencies

Delivery order 1 of 4 in the whitepaper track (RS-14 §3). Full bleed follows the spike recorded under docs/findings/.

## Milestones

- [x] Design modules (plain, whitepaper) under src/managed/document-export/designs/ and the design choice: design: front matter, else the kind's export style, else plain; new optional fields type, category, subtitle
- [x] Whitepaper print styles: cover, running footer with hairline, green H2, uppercase navy H3, green bullets, numbered circles, table, lead, chapter openers; full bleed by the spike's chosen option
- [x] Paged view and PDF read the same design (parity)
- [x] Gates: unit tests of the design choice and cover fields, print probe pages per design, hosted walk step

## Linked research

- [RS-14](/Research/RS-14-document-designs/topic.md)
