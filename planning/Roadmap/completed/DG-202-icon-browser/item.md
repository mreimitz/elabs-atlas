---
type: "Roadmap Item"
title: "Icon browser in the reference picker and the Catalog"
description: "Catalog icons can be browsed as a picture grid with a vendor filter, search and recently used icons, both in the reference picker (an Icons view) and in the Catalog; choosing an icon in the picker inserts the same reference it inserts today."
tags: ["roadmap", "DG-202"]
timestamp: "2026-10-27T16:19:54Z"
status: "done"
---

# Icon browser in the reference picker and the Catalog

## Goal

Catalog icons can be browsed as a picture grid with a vendor filter, search and recently used icons, both in the reference picker (an Icons view) and in the Catalog; choosing an icon in the picker inserts the same reference it inserts today.

## Why it matters

Icons are inserted as references, but finding one means reading a text list; the owner asked for a better icon browser (2026-10-24) instead of a separate `:` icon menu.

## Problem

- Icons are catalog entries inserted through the reference picker ([reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx)); the picker lists them as text rows, and on production it does not finish loading ([70], [103]; open milestone on [DG-160](../DG-160-reference-picker-dialog-with/item.md)).
- The Catalog in the Explorer lists vendors as rows with empty columns ([89]; [explorer-catalog.ts](../../../../src/explorer/explorer-catalog.ts)); the image picker ([image-picker.tsx](../../../../src/catalog/image-picker.tsx)) is a third way of choosing a picture.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- The picker's Icons view shows a grid of icon pictures; choosing a vendor shows only that vendor's icons.
- Searching "s3" shows Amazon S3 among the first results.
- An icon inserted from the grid writes the same directive as one inserted from the text list (round-trip test).
- The Catalog view shows the same grid for a vendor's icons.
- An icon used once appears under Recent the next time the picker opens.

## Milestones

- [x] Shared icon grid component: lazy-loaded thumbnails, vendor filter, search over name and aliases, recently used icons per person (kept in the browser), keyboard navigation.
- [x] Icons view in the reference picker using the grid; insert writes the same directive as today.
- [x] The Catalog view in the Explorer shows the same grid for icon entries.
- [x] Hosted browser proof steps: filter by a vendor, search an icon, insert it from the picker, see it under Recent next time.

## Files to touch

- [reference-picker-dialog.tsx](../../../../src/managed/reference-picker/reference-picker-dialog.tsx)
- [explorer-catalog.ts](../../../../src/explorer/explorer-catalog.ts)
- [image-picker.tsx](../../../../src/catalog/image-picker.tsx)
- [catalog-bundle.ts](../../../../src/catalog/catalog-bundle.ts)

The grid is a new component in `src/catalog/`. Source areas: `src/catalog`, `src/managed/reference-picker`, `src/explorer`.

## Dependencies

[DG-160](../DG-160-reference-picker-dialog-with/item.md), the reference picker the Icons view extends (its production loading milestone stays with DG-160 and did not hold this item); [DG-200](../DG-200-page-grid-consistency/item.md) (Catalog columns in the Explorer).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.

## Out of scope

A `:` trigger in the editor (owner decision); new icons or catalog data; the image picker's own replacement.

## Decisions needed

- Decided 2026-10-24 by the owner: icons stay references; the browser is shared by the reference picker and the Catalog.
- Decided 2026-10-27 by the owner: the picker gets a fifth kind switch, "Icons"; choosing it turns the whole dialog body into the picture grid, with the vendor filter beside the search box and Recent as the first row; the preview pane is hidden in that view and the chosen icon's name shows beside Insert.
- Decided 2026-10-27 by the owner: in the Explorer Catalog's grid layout a vendor's entries show as the icon grid instead of cover cards, with the vendor filter and search on top; Enter or double-click opens the entry as today; the list and column layouts are unchanged.
- Decided 2026-10-27 by the owner: the Amazon Simple Storage Service entry gets the alias "S3" (one line of catalog data), and search ranks name-start and alias matches first.
- Decided 2026-10-27 by the owner: Recent appears only in the picker, and "used" means inserted.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
