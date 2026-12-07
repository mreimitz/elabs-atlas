---
type: "Roadmap Item"
title: "Design pictures resolve through their own theme"
description: "A design/<slug> picture in a story, a document zone or a decoration resolves through the theme of the design that names it first, then the tenant default theme, then the release, so changing the default theme never blanks another design's pictures."
tags: ["roadmap", "DG-569"]
timestamp: "2026-12-07T22:10:48Z"
status: "active"
mcp: "n/a: fixes how existing design pictures resolve; no new hosted capability"
---

# Design pictures resolve through their own theme

## Goal

A design/<slug> picture in a story, a document zone or a decoration resolves through the theme of the design that names it first, then the tenant default theme, then the release, so changing the default theme never blanks another design's pictures.

## Why it matters

Found on rc.4 production by the partner edition (2026-12-06): pictures resolve only through the default theme's published artwork, so switching the default theme silently blanks every other design's pieces.

## Milestones

- [x] Failing test: a story and a document on a non-default design lose their pictures when the default theme changes
- [x] Resolution order own theme chain, then default theme, then release, in the browser, the PDF and the hosted published view of a document and a story. The PDF part covers everything the PDF draws today; diagrams placed on slides are [DG-575](/Roadmap/completed/DG-575-story-pdf-slide-embeds/item.md)'s
- [ ] The Web reader hero picture and the MCP document check follow the same order, after DG-568 and DG-546 land (their files)

## Scope

- Resolution order for every `design/<slug>`: the theme chain of the design that names it (story design, document design, decoration), then the tenant default theme, then the release file. A retired piece still draws nothing.
- Same order in the browser canvas, the paged document view, the document's PDF, the story's server PDF and scene pictures, and the hosted published view of a document and a story.
- Not the exported HTML file: it holds no design pictures and draws a tile's icon instead, which is its contract (`docs/dialect-v2.md`, sections 13 and 14; product call 2026-12-07).
- [DG-547](/Roadmap/DG-547-theme-package/item.md) keeps this order for packages.

## Affected interfaces

Read on 2026-12-06.

- `src/catalog/design-overrides.ts`: `designArtUrl(slug)` and `designPictureUrl(slug)` read one app-wide state loaded from `GET /api/catalog/design`, which answers the default theme's published artwork only; `setDesignArtResolver` registers that single resolver for the page art.
- Server side of `GET /api/catalog/design` and the page art resolver (`src/managed/document-export/designs/page-art.ts`).

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| R1 ◆ | Story and document on design B (theme B); the tenant default switches from theme B to theme A | Their pictures still show theme B's pieces | Unit and DB suite; fails without the fix |
| R2 | A piece theme B lacks | Falls back to the default theme, then to the release file | Unit |
| R3 | Same content in the server PDF and the hosted published view | Same pictures as on screen | DB suite and walk step |
| R4 | A retired piece | Draws nothing, as today | Unit |

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor. Never write the partner edition's name, domain or colour names: use neutral examples.

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
