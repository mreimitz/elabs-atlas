---
type: "Roadmap Item"
title: "Web presentation and grid for documents"
description: "A document gets a Web presentation: one container-query grid with body, wide, full and margin tracks, every block placed by the design's role table (contract §5–§6) with the rhythm rules and a layout report. Web is the default presentation in the view controls and the editor's result pane; Pages is untouched; Continuous stays selectable as a fallback."
tags: ["roadmap", "DG-247"]
timestamp: "2026-10-26T11:24:32Z"
status: "done"
---

# Web presentation and grid for documents

## Goal

A document gets a Web presentation: one container-query grid with body, wide, full and margin tracks, every block placed by the design's role table (contract §5–§6) with the rhythm rules and a layout report. Web is the default presentation in the view controls and the editor's result pane; Pages is untouched; Continuous stays selectable as a fallback.

## Why it matters

Today a document is one narrow column on the web; figures, bands and tables cannot break out, and the editor's result pane and the reader draw differently. Every later RS-20 item (menu, heroes, metrics, FAQ, lightbox, galleries, margin) places its blocks through this engine.

## Milestones

- [x] Engine: the role table as data (the only place a track is named), track assignment for every role in contract §5 by role name and attributes, rhythm rules R1–R4, the layout report entries `{ block, role, track, rule }`.
- [x] Geometry: the document root is an inline-size container with the named lines of contract §6; the margin track exists only at or above 1100px of container width; phone below 40rem, wide at or above 64rem; no `@media` query in the engine; Paged.js never loads its stylesheet.
- [x] Web added to the view controls and the editor's result pane as the default; Continuous still selectable; Pages unchanged.
- [x] Contract adapter test over all seven fixtures; this item's keys green.
- [x] Hosted browser walk step for the Web view (wide figure breaks out, band spans full width, phone width stacks), light and dark.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- `scripts/tests/web-document-contract.test.mjs` parses every fixture with `parseDocumentBody` and deep-compares only the keys each `.expected.json` names (contract §10).
- This item owns the `tracks`, `rhythm`, `chapterLevel` and `report` keys of `05-tracks-whitepaper` and `07-rhythm`, including the `heroDek`, `opener` and `figureFirst` flags and the gallery and aside rows (track placement needs only the role name; their grammar arrives with DG-252 and DG-253). Every other key (`diagnosticsByToken`, `heroSynthesised`, `heroVariant`, `print`, and fixtures 01–04 and 06) runs as `todo` naming its owning item.
- A wide container shows a diagram on the `wide` track and a band on `full`; at a container below 40rem both span the body width; measured in the hosted walk.
- The layout report lists one entry per top-level block (and per child of a full-track container) with the rule that placed it.
- Opening a document shows Web by default; Pages renders exactly as before (existing print walk steps still pass).

## Dependencies

None. Item 1 of the RS-20 order (concept §8).

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10).
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
