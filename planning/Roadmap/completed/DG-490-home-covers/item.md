---
type: "Roadmap Item"
title: "Covers for documents and stories"
description: "A document shows a cover drawn from its title, kind and document design; a story shows its first slide. One cover component serves Home, the Explorer, tab previews and search."
tags: ["roadmap", "DG-490"]
timestamp: "2026-11-30T21:12:18Z"
status: "done"
mcp: "n/a: browser rendering of data the existing reads return"
release: "unscheduled"
---

# Covers for documents and stories

## Goal

A document shows a cover drawn from its title, kind and document design; a story shows its first slide. One cover component serves Home, the Explorer, tab previews and search.

## Why it matters

Five of six cards on Home show the same placeholder glyph, so a card cannot be told from its neighbour without reading the title.

## Milestones

- [x] Document cover from the title, the kind and the document design, with no render service call
- [x] Story cover from the first slide through the existing scene thumbnail
- [x] One cover component for Home, the Explorer, tab previews and the search preview; the placeholder glyph remains only for kinds without a picture (the search preview moved to DG-482, which reuses it)
- [x] Cover colours come from the asset design and the theme, never from a literal

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first.** The [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md) sections 2, 4 and 6; the [prototype](../../../Research/RS-39-home-page/outputs/home-prototype.md) (the covers there are stand-ins drawn with chart colours and are not the target); `src/home/landing-parts.tsx` (`CoverCard`, `CoverFrame`, `CoverPlaceholder`), `src/home/browser-cover.tsx`, `src/home/fingerprint-cover.tsx`, `src/home/diagram-card-preview.tsx`, `src/explorer/explorer-card-preview.tsx`, `src/shell/tab-preview.tsx`, `src/managed/studio-scene-thumbnail.tsx`, `src/managed/use-managed-compiled.ts`; how a document's design reaches the web view (RS-27, DG-323) and `scripts/tests/brand-literal-scan.test.mjs`.
2. **One component.** `AssetCover` in `src/home/`: given a listing it picks the drawing by kind: diagram (today's preview), document, story, image (today), else the placeholder. Every caller of the placeholder for documents and stories moves to it. Unit test of the choice.
3. **Document cover.** A miniature first page: the kind label and the title on the design's cover band, a few text lines below. Its colours are the document design's own, through the same properties the web view reads; the title is real text, cut to three lines. No request beyond what the card already loads. Unit test: title, kind and design in, the cover's parts out.
4. **Story cover.** The first slide of the main route through `studio-scene-thumbnail`, loaded only when the card is visible (`usePreviewVisible`). A story without slides keeps the placeholder.
5. **End checks.** `pnpm gate`. In `pnpm dev`: Home, the Explorer grid, a tab preview and the search preview show the same cover for the same asset, in every shipped theme, light and dark. Measure Home with twelve story cards in view and state the time in the finding. One walk step: a document card shows its title on its cover; a story card shows its first slide.

## Inputs

- [build specification](../../../Research/RS-39-home-page/outputs/2026-11-30-home-build-spec.md) sections 2, 4, 6; [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md) section 1 finding 3.
- `src/home/landing-parts.tsx`, `src/managed/studio-scene-thumbnail.tsx`.

## Decisions already taken

- Owner, 2026-11-30: the colours in the prototype and the state images are an example (the hosted light theme as read that day, and an approximated dark set). They are not the design. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility as mapped in build specification sections 4 and 5. No hex, `rgb()` or `oklch()` literal, no arbitrary Tailwind colour value, no value read off the prototype, no new token. The result is checked in every shipped theme, light and dark.
- A cover is the asset's own picture, not chrome: a document cover takes its colours from its document design, a story cover from its template, both through the theme's properties.
- No render service call for a cover.

## Boundaries

- No stored thumbnails and no new endpoint.
- The diagram and image covers do not change.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. The document design's cover colours cannot be read in the card without loading the whole document: stop and ask.
2. Twelve story covers in view cost more than the page's budget even with visibility loading: stop and report the numbers.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
