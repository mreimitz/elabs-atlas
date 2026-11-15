---
type: "Roadmap Item"
title: "Section menu inside the document"
description: "A sticky section menu inside the document, directly under the main hero on the full track, derived as contract §4 says: the document entry, chapters at the relative chapter level, sections under them, includes as groups, `::menu` rename and hide, `menu-title` in front matter, scroll spy and a phone dropdown. The contents panel is hidden in Web."
tags: ["roadmap", "DG-248"]
timestamp: "2026-10-28T18:24:21Z"
status: "done"
---

# Section menu inside the document

## Goal

A sticky section menu inside the document, directly under the main hero on the full track, derived as contract §4 says: the document entry, chapters at the relative chapter level, sections under them, includes as groups, `::menu` rename and hide, `menu-title` in front matter, scroll spy and a phone dropdown. The contents panel is hidden in Web.

## Why it matters

Long documents need a way to move between chapters that reads like a web page; the owner decided the menu lives in the document, not in the app chrome (concept §9).

## Milestones

- [x] Grammar: the `::menu` leaf (`title`, `hide`) with `stray-menu` and `bad-value`; `menu-title` front-matter key; heading list entries carry `menu` and `inFaq` (P5, P6).
- [x] Menu derivation per contract §4, tested with fixture `04-menu-levels`.
- [x] The bar: brand-ui `NavigationMenu` with chapters and section dropdowns, overflow under More (never wraps), scroll spy via `TableOfContents`, reading-progress line, phone dropdown tree; the same component at the top of the editor's result pane.
- [x] Hosted walk step: picking a section scrolls the page; the active chapter follows scrolling; phone width shows the dropdown.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- Fixture `04-menu-levels` and the `::menu` entries of `02-roles-diagnostics` pass.
- FAQ questions, hero titles, figure and card titles and headings deeper than the section level never appear in the menu.
- Restricted or unresolved includes contribute no group.
- The right-hand contents panel is not shown in the Web presentation.

## Dependencies

[DG-247](../DG-247-web-presentation-grid/item.md) (the menu sits on the grid's full track).

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10).
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
