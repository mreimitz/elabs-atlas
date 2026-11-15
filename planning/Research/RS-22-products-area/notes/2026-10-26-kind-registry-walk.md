---
type: "Research Note"
title: "Spike: what a new `product` asset kind touches"
description: "Kind-registry walk for RS-22: every server, client, database and contract site that reacts to a new document kind, measured on the Image asset (DG-145) and Presentation (DG-221) precedents, so DG-256 is sized honestly."
tags: ["research", "RS-22", "spike"]
timestamp: "2026-10-26T10:00:00Z"
status: "final"
---

# Spike: what a new `product` asset kind touches

Method: grep for the youngest kind (`presentation-template`, DG-221) and the youngest pin kind (`image`, DG-145/migration 030) across `server/`, `src/`, `schema/` and `scripts/`, on main at `15d4acd8`. Nothing was changed.

## Server: table-driven, one entry plus one format

`server/managed/asset-kinds.mjs` is imported by 30 server modules (asset, content, review, policy, facts, export, backup, import, lock, folder-publication, view, snapshot, source-selection, MCP documents and document-write tools) and 7 test files. All of them read the registry's fields (`format`, `references`, `refusedSlots`, `proposalSlots`, `personalRootSlot`, `exportRoot`, `compare`, …), so **a new kind is one registry entry** for them. What does need code is the new `format: "product-descriptor"`: the format switch sites are `content-compatibility.mjs:491` (inspection by format), `content-services.mjs:649` (save path), `review-preparation.mjs:189` (what a proposal may carry) and `document-inspection.mjs`; the Image asset's `image-descriptor.mjs` is the template (bounded `safe-yaml` reader, diagnostics in the dialect shape). `references: "follow"` (DG-137) derives pins from `ws/` references in the text with no new code, provided the product inspector exposes its references the way the document inspector does.

## Database: four checks and the reference index

Precedent migration `030-image-asset.sql`: three stored-kind checks (`documents`, `proposal_display_metadata`, `publication_display_metadata`), two dependency-kind checks (`revision_dependencies`, `publication_dependencies`), `check_dependency_source()` replaced in place, `reference_edges_of()` replaced in place, the two pin triggers recreated with the kind added, and the `export_parts` name check of 029. The product needs the same set in one migration (stored kind `product`, pin kind `product`, hash meaning `yaml-bytes`), plus the `public-products` slot in `folders_slot_check` / `folders_slot_name` / `area_slot_guard` as migration 036 did for Documents, and the one-time creation of the fixed folder for the Public root. Two migrations (045 slot, 046 kind and pins) keep each one additive and testable on its own; the upgrade suites follow `managed-documents-sections-migration.test.mjs` and `managed-presentation-kinds-migration.test.mjs`.

## Contract: 24 enum sites

`schema/managed-api.v1.json` carries the kind enum in 24 places (`presentation-template` count); they are one search-and-extend, but the `Product` DTOs, the product routes and the `FolderSlot` enum are new schema. `docs/managed-platform-contract.md` gains a Products section; `docs/managed-mcp.md` the tools.

## Client: a compile error until described

`src/managed/asset-kinds.ts` is keyed by `DocumentKind`, so the kind is a compile error until its label, icon (`Package`) and flags exist. Kind unions and lists to extend: `guards.ts` (2 sites), `state/external-documents.ts`, `editing/managed-editing.ts` (2), `publish-to-public.tsx` (proposal slots), `reference-picker/model.ts`, `shell/palette-model.ts`, `trash-view.tsx`, `authoring/items.ts`. The page switch is `document-view.tsx:680` (the Image asset page by kind); the Product page is one more branch there. `explorer-items.ts`, `navigation.tsx` and `library-collections.ts` need the slot (`public-products`) and the product-folder rendering rule (folder with a product file → product icon and page).

## MCP

`server/managed/mcp/documents.mjs` `refuseImageKind` is the refusal pattern; the kind-neutral tools need no change. New tools follow the `presentation_*` tool files of DG-227 with contract fixtures.

## Size

Comparable to DG-145 (Image assets, which shipped the kind, descriptor, page, pins, migration and MCP refusals in one item) plus the slot migration of DG-180. DG-256 as allocated matches that; the Product page's read view is the part DG-145 did not have and is the larger half of the browser work.

# Citations

- `server/managed/asset-kinds.mjs`, `server/managed/image-descriptor.mjs`, `server/managed/migrations/030-image-asset.sql`, `server/managed/migrations/036-documents-sections.sql`, `server/managed/migrations/039-presentation-kinds.sql`
- `src/managed/asset-kinds.ts`, `src/managed/document-view.tsx`, `src/managed/guards.ts`
- `schema/managed-api.v1.json`
- [DG-145](../../../Roadmap/completed/DG-145-image-asset/item.md), [DG-180](../../../Roadmap/completed/DG-180-documents-sections/item.md), [DG-221](../../../Roadmap/completed/DG-221-registry-entry-source-grammar/item.md)
