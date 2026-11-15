---
type: "Roadmap Item"
title: "Card family and catalog shelves"
description: "One card anatomy in three densities (cover, tile, row), vendor shelves on the catalog root, per-vendor tint tokens, and curation as a filter instead of a badge on every tile."
tags: ["roadmap", "DG-84", "ui", "P1"]
timestamp: "2026-10-10T11:42:41Z"
status: "done"
depends_on: ["DG-23", "DG-68"]
effort: "S (1 day)"
priority: "P1"
source: "docs/findings/2026-10-03-ui-concept-drafting-table.md"
track: "experience"
---

# Card family and catalog shelves

## Goal

One card anatomy in three densities (cover, tile, row), vendor shelves on the catalog root, per-vendor tint tokens, and curation as a filter instead of a badge on every tile.

## Why it matters

The catalog is 682 near-identical cards whose grey header plate takes half the height and whose body is mostly empty; a browser that opens on vendor shelves and tiles halves the height and gives the library a visible structure. First slice of the drafting-table UI concept recorded in the finding (in the source repository).

## Boundary

- `src/home/browser-results.tsx`: the shared card becomes a family — `cover` for workspace items (diagrams, templates, components), `tile` for catalog entries, `row` for the table. The "Review needed" text leaves the cards; a curated entry shows one check mark with an accessible name.
- `src/home/browser-model.ts`: a `catalogShelves` selector (vendor → count, curated count, top entries); the result filter honours a `curated` flag.
- `src/home/browser-state.ts`: `curated` becomes a browser parameter (`&curated=1`) so the filter survives Back and reload.
- `src/home/catalog-shelves.tsx` (new) rendered by `src/home/home-view.tsx` at the catalog root (no vendor, folder, kind, tag or query).
- `src/home/vendors.ts` (new): vendor display labels and the vendor mark name.
- `src/themes/org/org-light.css`, `org-dark.css`: `--vendor-<id>-tint` tokens; `src/index.css` maps them onto tile plates, shelf headers and the drawer identity plate.
- Out of scope: generated covers, the home hero, canvas motion, shell changes (later slices).

## Acceptance

- A catalog tile is at most half the height of the 2026-10-03 card at 1440 px wide (≈ 350 px → ≤ 175 px).
- `#catalog` opens on vendor shelves with the vendor mark, label, entry count and a rail of top entries; "Browse all" leads to the vendor's tile grid.
- No tile shows "Review needed"; the curated filter toggles from the toolbar and is encoded in the hash.
- Both themes, 1440 and 1024 wide, keyboard path and reduced motion inspected; `pnpm check` and `pnpm format:check` green.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `claude/practical-galileo-9knw8q`).
- [x] Verify the acceptance criteria (evidence appended to the finding). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research; the design input is the finding above.
