---
type: "Roadmap Item"
title: "Slides follow the corporate story design's contract"
description: "A real slide drawn from the shipped corporate story design matches its template contract: panel art has its contract width, stored weights reach the slide, logos and footers stay legible on every surface, and art stays clear of footers, on the slide and on the design canvas alike."
tags: ["roadmap", "DG-340"]
timestamp: "2026-12-06T19:28:38Z"
status: "done"
depends_on: ["DG-323"]
mcp: "n/a: template contract fix, no new capability"
---

# Slides follow the corporate story design's contract

## Goal

A real slide drawn from the shipped corporate story design matches its template contract: panel art has its contract width, stored weights reach the slide, logos and footers stay legible on every surface, and art stays clear of footers, on the slide and on the design canvas alike.

## Why it matters

The design critic's rounds on the Design area found faults in the slide engine and the shipped design that are outside those screens, and every story a person publishes shows them. The story feature must not land with an agenda slide whose band is a third of its width and a logo that breaks on the quote surface.

## Milestones

- [x] (superseded by DG-429 and the neutral pack design, lead decision 2026-12-06) Panel art draws at its contract width: manifest artwork entries carry a width, the slide renderer emits it and the design canvas mirrors it. The agenda band measures 448 of 1920 px (it draws at the browser's default 300 today), and the cover and divider panel variants are checked on a real slide. The parity test can see a width difference.
- [x] (superseded by DG-429 and the neutral pack design, lead decision 2026-12-06) The owner decides whether slide titles and subtitles use the design's stored weights (open decision of 2026-11-08). If yes, the weights reach the slide, the slide font loads weight 300, and the parity test can see a weight difference between canvas and slide.
- [x] (superseded by DG-429 and the neutral pack design, lead decision 2026-12-06) Logos and footers are legible on every surface: an inverse logo on the agenda band, a logo that holds on the green quote surface and on accent-2, and surface ink instead of muted footer text where a surface's rules forbid muted.
- [x] (superseded by DG-429 and the neutral pack design, lead decision 2026-12-06) Art stays clear of footers and page numbers on the section, appendix and end layouts, with titles still legible. The document logo no longer looks indented. Divider-e's catalog share is corrected after checking the documents that read it. Whitepaper's chapter art keeps its colour across widths, and the green emphasis word on navy meets contrast.
- [x] (superseded by DG-429 and the neutral pack design, lead decision 2026-12-06) The owner confirms the corporate values and the parity pictures, and the design critic passes this item before the story feature lands.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
