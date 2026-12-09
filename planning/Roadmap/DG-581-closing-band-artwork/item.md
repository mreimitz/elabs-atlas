---
type: "Roadmap Item"
title: "A document design decorates the closing band"
description: "A document design can give a document's closing band its logo and artwork, on whatever page the band lands, in the page view and the PDF alike."
tags: ["roadmap", "DG-581"]
timestamp: "2026-12-09T00:35:22Z"
status: "planned"
mcp: "in-item"
---

# A document design decorates the closing band

## Goal

A document design can give a document's closing band its logo and artwork, on whatever page the band lands, in the page view and the PDF alike.

## Why it matters

A design can place artwork on the cover, on chapter openers or on fixed page numbers, but not at the end of a document. A closing picture tied to page 3 covers body text as soon as the document is longer.

## Milestones

- [ ] A design's closing artwork and logo are drawn in the closing band, in the page view and the PDF
- [ ] The document design editor shows the closing band and its zones
- [ ] Moving an existing page-number zone to the closing band reaches approved documents without a major version
- [ ] An assistant can read, set and preview the new zone rule over MCP

## Where this comes from

Requested on 2026-12-09 by a partner edition, seen on 0.1.0-rc.5. Its Basic A4 design copies a three-page template whose closing band (dark fill, logo, line artwork) belongs at the end. The band was part of a picture fixed to page 3, so in longer documents it covered body text there. The edition has since removed the band from that picture, so nothing is covered now. Its closing band is plain, without logo or artwork, until this ships. Not urgent.

## What the code does today (read on 0882ac6915, not run)

- A document zone is `on: cover`, `chapter` or `every`; only `every` takes `start-page` and `end-page` (`server/managed/document-design.mjs`, `zoneProblems`). Nothing names the last page or a band.
- A picture marker inside a band is already drawn in the band, over its colour and under its text (`paintPageArt` in `src/managed/document-export/designs/page-art.ts`). Only the document's author can put one there for a closing band; a design cannot.
- Chapter artwork is put into the text before the pages are laid out (`insertChapterArt`), so it follows its heading to any page. The closing band can work the same way.
- A logo zone is drawn on the cover and on `every` pages only (`zonePlacement` in `zones.ts`).
- Versions: removing a zone is major, adding one is minor, changing one in place is a patch (`requiredDesignBump` in `server/managed/design-versions.mjs`). So a zone that keeps its name and changes from a page number to the new rule is a patch already. No new version rule is expected.

## Design options

1. **A zone rule for the closing band (recommended), for example `on: closing`.** The design's marker is put into the closing band before layout.
   - For: the fill is the band's own, so artwork can never lie under body text. It follows the band to any page, and uses the drawing that exists.
   - Against: a document without a closing band shows no closing artwork.
2. **A zone rule for the last physical page, for example `on: last`.**
   - For: works without a band.
   - Against: a last page full of text gets a dark picture behind that text, the fault this item is to remove. The last page is known only after layout, so it needs a second painting step.

To settle when the item starts: the rule's name, and what counts as the closing band. Proposed: the last band of the document, when nothing is printed after it.

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| B1 | Open a three-page and a six-page document with the same design and a closing band | Logo and artwork are in the band on the last page of each, and on no other page | walk step, page view and PDF |
| B2 | Open a document whose last block is ordinary text | No closing artwork is drawn and no text is covered | walk step |
| B3 | A closing band that also holds the author's own picture | Both are drawn, the text stays on top | unit test |
| B4 | Change an approved design's page 3 zone, under the same name, to the new rule and publish it as a patch | An approved document that follows the design shows the new place; one pinned to the older version does not change | DB suite |
| B5 | Give the new rule page bounds, or use it in a story design | Refused with a message that names the zone | unit test |
| B6 | Open the design in the document design editor | The closing band is one of the pages shown, and its zones can be placed there | walk step |

## MCP slice

- The design tools accept, return and preview the new rule; the zone reference, `docs/managed-mcp.md`, `docs/document-basic.md` and the contract version change with it.

## Test / gate

The unit tests, DB suites and walk steps the change reaches, and `pnpm words:check`, before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-14](/Research/RS-14-document-designs/topic.md)
