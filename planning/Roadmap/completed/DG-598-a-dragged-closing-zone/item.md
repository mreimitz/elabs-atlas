---
type: "Roadmap Item"
title: "A dragged closing zone stays inside the closing band"
description: "A hand-placed closing-band zone in a document design is positioned by its share of the closing band, not of the page, and closing artwork is clipped to the band, so it never draws over the text above it in the page view or the PDF."
tags: ["roadmap", "DG-598"]
timestamp: "2026-12-19T11:00:10Z"
status: "done"
mcp: "n/a: changes how an existing zone is drawn; no new hosted capability or argument"
---

# A dragged closing zone stays inside the closing band

## Goal

A hand-placed closing-band zone in a document design is positioned by its share of the closing band, not of the page, and closing artwork is clipped to the band, so it never draws over the text above it in the page view or the PDF.

## Why it matters

DG-581 left a gap: a dragged (rect) closing zone keeps its centre as a share of the page, measured on the editor's sample band about 60% down. Where the real closing band sits higher or lower, the picture falls outside the band and can cover body text.

## Milestones

- [x] A dragged closing zone is drawn relative to the closing band, in the page view and the PDF (its stored place is read through the sample band's fixed frame)
- [x] Closing artwork is clipped to the band wherever the band lands on the page
- [x] Existing designs with a dragged closing zone keep their look in the editor's sample band without a major version

## Linked research

No linked research yet.
