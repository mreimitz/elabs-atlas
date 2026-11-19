---
type: "Roadmap Item"
title: "Migrate the template, artwork and document designs onto the corporate theme"
description: "Every current design asset has its new home with no visible change: the corporate theme as tenant default, the corporate story design on it, the two document designs as data, the artwork folded into the theme and DG-178's live tables frozen."
tags: ["roadmap", "DG-323"]
timestamp: "2026-11-19T15:10:11Z"
status: "done"
depends_on: ["DG-320", "DG-321"]
effort: "L (5 days)"
mcp: "follow-up DG-335"
priority: "P1"
---

# Migrate the template, artwork and document designs onto the corporate theme

## Goal

Every current design asset has its new home with no visible change: the corporate theme as tenant default, the corporate story design on it, the two document designs as data, the artwork folded into the theme and DG-178's live tables frozen.

## Why it matters

The theme only governs the company look once today's duplicated values and the live artwork path have moved into it.

## Milestones

- [x] Corporate theme 1.0.0 extracted (owner confirmation moved to DG-328's owner-gated steps, 2026-11-19)
- [x] Corporate story design 1.1.2 and document designs plain and whitepaper as data
- [x] Artwork folded per tenant, live writes refused, DG-178 tables frozen
- [x] No-literal scan green; parity screenshots pixel-identical (owner confirmation moved to DG-328's owner-gated steps, 2026-11-19)

## Linked research

- [RS-27](/Research/RS-27-design-home/topic.md)

## Concept

[RS-27 design home concept](../../../Research/RS-27-design-home/outputs/2026-11-07-design-home-concept.md) (item table §10, quality bar §6). Owner decisions H1–H10 in [the decisions note](../../../Research/RS-27-design-home/notes/2026-11-07-owner-decisions.md).

## Scope

**In:**

- Theme `corporate` 1.0.0, `extends: base`, the tenant default, built from the template's `tokens` and `fonts`, the four `--atlas-brand-*` literals of `whitepaper-blocks.css`, the illustration palette (light and dark), the marketecture profile's hex values, the logos, and the tenant's current artwork (replacements and retirements kept) — concept §3.3 and §7.
- Story design `corporate` 1.1.2 moved to Design › Story designs (history kept) with `theme: corporate`, patch bump.
- Document designs `plain` 1.0.0 (default) and `whitepaper` 1.0.0 as data; `DOCUMENT_DESIGN_IDS` checks published names; `OrgLogo` removed from `plain.tsx` and `whitepaper.tsx` (cover `logo` zone).
- The DG-178 fold and freeze; `/api/catalog/design` write routes and `design-edit-layer.tsx` Edit mode refuse live writes with "Design changes now go through Design"; read routes answer from the default theme.
- The no-literal scan test over `src/managed/document-export/`, `src/managed/blocks/` and the story renderer.

**Out:** Diagram and illustration renderers (DG-324); any new UI.

## Depends on

DG-320, DG-321.

## Files to reuse

`server/managed/design-change-services.mjs` (current state), `server/managed/starter-seed.mjs`, the template importer's manifest writer, `src/managed/document-export/designs/page-art.ts`.

## Steps and checks

- [x] The pilot story, the whitepaper template and a plain document are pixel-identical before and after in the editor, the Pages view, the PDF and the published viewer (screenshot diff, light and dark where the view has dark).
- [x] A tenant with a replaced and a retired piece keeps both effects after the fold; the DG-178 tables refuse inserts (DB test).
- [x] The no-literal scan fails on a planted `#009845` and passes on the tree.
- [x] Walk steps `whitepaperWalk`, `templatePreviewWalk`, `storyManifestWalk` pass; `designChangesWalk` is rewritten to check the refusal and the read path.
- [x] `pnpm gate` green on the item's tree, plus the DB suites and walk steps named above (`--only`), reported with exact results.

## Effort

L (5 days).

## Owner-gated steps

The owner confirms the extracted corporate values (the template marks `surface-dark-deep` "confirm with brand") and the parity screenshots, shown side by side.
