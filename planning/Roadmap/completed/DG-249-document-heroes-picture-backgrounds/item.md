---
type: "Roadmap Item"
title: "Main and sub heroes with picture backgrounds"
description: "Heroes as contract §1–§3 define them: the main hero (editorial, split, cover) taken from or synthesised from front matter, sub heroes (split, plain) that take the heading above them, picture backgrounds on band and quote, `image background=true` inside band or hero, and their print mapping (cover, chapter opener)."
tags: ["roadmap", "DG-249"]
timestamp: "2026-10-28T17:23:33Z"
status: "done"
---

# Main and sub heroes with picture backgrounds

## Goal

Heroes as contract §1–§3 define them: the main hero (editorial, split, cover) taken from or synthesised from front matter, sub heroes (split, plain) that take the heading above them, picture backgrounds on band and quote, `image background=true` inside band or hero, and their print mapping (cover, chapter opener).

## Why it matters

The reference documents open with a strong hero and use chapter openers; today a hero needs its own title and cannot take a picture background.

## Milestones

- [x] Grammar: hero `variant`, `image`, `tone`, `align`; `title` optional; band `image`; quote `image` (only with `tone=dark`); image `background`; front-matter `hero`; `heroDefault` per kind; `second-hero` and `bad-value` warnings.
- [x] Parser rules P1–P4 (hero takes its heading, synthesised main hero, opening band merges as the dek, band with a heading is an opener), tested with fixture `03-hero-heading-rule`.
- [x] Web views: one generic `DocumentHero` composed from brand-ui `SectionHeader`, `Image`, `AspectRatio` and tokens (cover and numbered eyebrow composed in Atlas, owner decision 2026-10-25).
- [x] Print mapping per contract §7 for heroes and picture bands; hosted walk step in light and dark.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- Fixture `03-hero-heading-rule`, the hero rows of `01` and `02`, and the `heroSynthesised`/`heroVariant` keys of `05` pass.
- Defaults per kind: editorial for solution design, reference architecture, research and blank; split for product description and customer story; front matter `hero` overrides.
- A sub hero split alternates left and right when no `align` is written.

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
