---
type: "Roadmap Item"
title: "Expand and lightbox for every document figure"
description: "Every figure the Web presentation draws (image, diagram, illustration, story step, element) gets the corner expand control and opens the shared `FigureLightbox` per contract §8: re-rendered at dialog size, caption and provenance, Open in Atlas for references, a carousel for story-chapter sequences, and `&figure=<id>` deep links."
tags: ["roadmap", "DG-251"]
timestamp: "2026-10-28T17:46:24Z"
status: "done"
---

# Expand and lightbox for every document figure

## Goal

Every figure the Web presentation draws (image, diagram, illustration, story step, element) gets the corner expand control and opens the shared `FigureLightbox` per contract §8: re-rendered at dialog size, caption and provenance, Open in Atlas for references, a carousel for story-chapter sequences, and `&figure=<id>` deep links.

## Why it matters

Diagrams in documents are often too small to read; the owner asked for one expand primitive on every picture (concept §3.6).

## Milestones

- [x] `data-figure-id` and the faint-until-hover `Maximize2` control on the shared figure frame; always visible on coarse pointers; Enter expands.
- [x] `FigureLightbox` on `ExpandDialog` with the figure re-rendered through `render-figure.tsx` (vector, lens and look kept; story steps keep camera, dim and callouts).
- [x] Sequences: brand-ui `Carousel` with dots, loop, arrow keys and swipe; figures of different sections never share a sequence.
- [x] Address: `&figure=<id>` opens the lightbox after the figure's part resolved; Escape and backdrop close and clear it; nothing in print.
- [x] Hosted walk step in light and dark, including a deep link.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- A diagram opened in the lightbox is vector at the dialog's size, not a scaled bitmap.
- A story chapter's steps open as one carousel; a standalone figure has no arrows or dots.
- Reloading a URL with `&figure=<id>` reopens the lightbox on that figure.

## Dependencies

[DG-247](../DG-247-web-presentation-grid/item.md).

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10).
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
