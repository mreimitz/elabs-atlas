---
type: "Roadmap Item"
title: "Section-scoped editing of documents"
description: "Edit one section of a document per contract §9: the menu's Edit this section opens the editor on that section's slice, every settled change is written back into the full text by heading ids, front matter is read-only, a breadcrumb leads back to Edit whole document; the RS-17 lock stays document-wide."
tags: ["roadmap", "DG-254"]
timestamp: "2026-10-29T19:57:42Z"
status: "done"
---

# Section-scoped editing of documents

## Goal

Edit one section of a document per contract §9: the menu's Edit this section opens the editor on that section's slice, every settled change is written back into the full text by heading ids, front matter is read-only, a breadcrumb leads back to Edit whole document; the RS-17 lock stays document-wide.

## Why it matters

Long documents are hard to edit as one block; working on a section keeps the author's place without risking other sections' references.

## Milestones

- [x] Slice and write-back: `addHeadingIds` before a section edit; byte ranges recomputed from ids after each write-back, never cached.
- [x] Editor: breadcrumb Document › Chapter › Section; Edit whole document restores the full editor with the caret on the same heading.
- [x] Hosted walk step: edit a section, save, the rest of the document is byte-identical.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- A section edit never changes text outside its slice (unit test over a document with includes and nested headings).
- Front matter cannot be changed from a section edit.
- The document lock behaves exactly as for a whole-document edit.

## Dependencies

Independent of DG-248 to DG-253. Its entry point Edit this section lives in the section menu ([DG-248](../DG-248-document-section-menu/item.md)) once that is in; until then the editor offers it from the heading.

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10).
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
