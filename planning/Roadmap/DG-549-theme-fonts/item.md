---
type: "Roadmap Item"
title: "Fonts as files in the theme"
description: "A theme carries its font files with source and licence, and every content surface (canvas, stories, document pages, print and PDF, the offline published viewer) draws with them; the application look keeps the edition build's fonts."
tags: ["roadmap", "DG-549"]
timestamp: "2026-12-18T09:00:00Z"
status: "planned"
depends_on: ["DG-547"]
mcp: "in-item"
---

# Fonts as files in the theme

## Goal

A theme carries its font files with source and licence, and every content surface (canvas, stories, document pages, print and PDF, the offline published viewer) draws with them; the application look keeps the edition build's fonts.

## Why it matters

Owner 2026-12-05: everything except the app look is part of the theme. Today a theme only names a font and the files ship in the edition build, so a new typeface (Inter v3 in the 2027 update) needs an edition release.

## Milestones

- [ ] Font files in the theme, with source and licence recorded when given; policy N6 unchanged (owner 2026-12-18)
- [ ] Every content surface and the published viewer draw with the theme's fonts, with a stated fallback
- [ ] Font upload over MCP

## Scope

- Theme fonts gain files: WOFF2 preferred (TTF and OTF accepted and stored as given), per family, weight and style; a family may record its source and licence text or link, for information only.
- Every content surface draws with them: diagram canvas, story player, document pages, print and server PDF, and the published viewer, which embeds them because it is self-contained.
- A missing or failing font falls back to the base font and says so in the design's diagnostics.
- Product policy N6 stays as it is: Atlas neither requires nor checks a theme font's licence (owner 2026-12-18).
- The application look keeps the edition build's fonts (owner 2026-12-05).
- Upload goes through [DG-551](/Roadmap/completed/DG-551-design-bulk-upload-bundle/item.md) when it exists; until then a single-file upload like artwork's.

## Dependencies

- [DG-547](/Roadmap/completed/DG-547-theme-package/item.md): fonts are package content.

## Affected interfaces

Read on 2026-12-05.

- Theme fonts: `server/managed/theme-schema.mjs` (`fonts` roles, names only today).
- Content font loading: `src/story-player/slide/slide-fonts.ts`, `src/io/export.ts`, the shipped files under `src/fonts/inter-3.19/`.
- Content-addressed theme files: `server/managed/theme-artwork-services.mjs` (the model for font storage), `server/managed/asset-kinds.mjs`.
- Policy: `PRODUCT.md` N6; edition fonts: `docs/organization-pack.md`.

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| F1 | Upload a font family with licence to a draft theme | Stored by hash; the theme names it | DB suite |
| F2 ◆ | Story, document PDF and published viewer on that theme | Text drawn with the uploaded font, including the viewer opened offline | Walk and server PDF check |
| F3 | Font without a licence record (deviation by owner decision 2026-12-18: no licence rule) | The theme saves and proposes like any other; nothing warns or refuses | DB suite |
| F4 | Broken font file | Base font used; diagnostic shown | Unit and walk |
| F5 | Application interface | Unchanged fonts | Walk screenshot |
| F6 | Import a bundle that holds font files, then export it | One upload pass sends them with the pictures; the draft theme names them; the export gives them back byte for byte (the font half of DG-551's B1) | DB suite |

## MCP slice

- Font upload and listing in the `design` facade; rows, skill reference, contract next minor.

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. MCP changes: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor.

## Settled decisions

- Fonts become files uploaded with the theme (owner 2026-12-05). The app look stays in the build (owner 2026-12-05).
- No licence rule for theme fonts: N6 is not reworded, and a font without a licence is neither refused nor flagged (owner 2026-12-18).

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
- [RS-41 plan](/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md)
