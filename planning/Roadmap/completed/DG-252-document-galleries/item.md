---
type: "Roadmap Item"
title: "Galleries in documents and their print sequences"
description: "The `gallery` container (grid, feature, strip) as contract §1 defines it, drawn on the web on the lightbox of DG-251, printed as a figure sequence (sheet, feature, sequence, adaptive) generalised from the story chapter, and exported as a list of figures. Once heroes, metrics/FAQ and galleries are in, the Continuous view is retired (owner decision 2026-10-25)."
tags: ["roadmap", "DG-252"]
timestamp: "2026-10-29T08:48:38Z"
status: "done"
---

# Galleries in documents and their print sequences

## Goal

The `gallery` container (grid, feature, strip) as contract §1 defines it, drawn on the web on the lightbox of DG-251, printed as a figure sequence (sheet, feature, sequence, adaptive) generalised from the story chapter, and exported as a list of figures. Once heroes, metrics/FAQ and galleries are in, the Continuous view is retired (owner decision 2026-10-25).

## Why it matters

Product and customer documents show several screens or steps together; today each picture is a separate full-width figure.

## Milestones

- [x] Grammar: `gallery` with `children` limited to image, diagram, story and element leaves; P7 story expansion.
- [x] Web views: grid tiles, feature (`BentoGrid`), strip (expanding panels composed in Atlas, stacked cards on a phone).
- [x] Print: figure sequence forms and the adaptive strip measured in the Paged.js `afterPageLayout` pass; `pages=` override.
- [x] Retire the Continuous view once DG-249 and DG-250 are also on main.
- [x] Hosted walk step in light and dark.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- Fixture `06-gallery-sequences` and the gallery rows of `01` and `02` pass.
- Gallery items open the lightbox as one carousel sequence.
- A strip gallery with tall panels prints one figure per page.

## Dependencies

[DG-251](../DG-251-figure-expand-lightbox/item.md) (the lightbox), and for retiring Continuous also [DG-249](../DG-249-document-heroes-picture-backgrounds/item.md) and [DG-250](../DG-250-document-metrics-faq/item.md).

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10).
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
