---
type: "Roadmap Item"
title: "Theme image library, bulk upload and bundle import and export"
description: "A theme holds every image of a rebrand (logos, icons, elements, backgrounds, photos) in SVG, PNG, JPEG or WebP, usable by every template kind; a design owner's AI session sends every artwork, font and template picture of a package in one upload pass outside the model's context, and one manifest creates or updates the package draft in one transaction; export gives the same bundle back."
tags: ["roadmap", "DG-551"]
timestamp: "2026-12-19T03:10:44Z"
status: "done"
depends_on: ["DG-547"]
mcp: "in-item"
---

# Theme image library, bulk upload and bundle import and export

## Goal

A theme holds every image of a rebrand (logos, icons, elements, backgrounds, photos) in SVG, PNG, JPEG or WebP, usable by every template kind; a design owner's AI session sends every artwork, font and template picture of a package in one upload pass outside the model's context, and one manifest creates or updates the package draft in one transaction; export gives the same bundle back.

## Why it matters

The 2027 update uploaded 49 artwork pieces one by one through the browser file picker; over MCP each piece would pass base64 through the model at most 512 KiB a call. A theme holds at most 64 pieces, logos included, in SVG or PNG only, so a rebrand's photos and large backgrounds do not fit, and only a story design can reach a larger picture (a document's Image asset). The partner edition needs about 133 pieces and had to split its design across two themes (rc.4 production, 2026-12-06).

## Milestones

- [x] Theme image library: no 64-piece cap, JPEG and WebP, larger backgrounds, a kind per piece, named alike by every template kind
- [x] Upload links: the server answers missing hashes and accepts files by plain HTTP
- [x] Bundle import from one manifest into a package draft, one transaction
- [x] Bundle export of a published package or a draft

## Scope

- Theme image library: replace `artwork` `maxProperties: 64` with a limit sized for a full rebrand, recorded in the contract; accept SVG, PNG, JPEG and WebP; a larger size limit for backgrounds and photos than for logos and icons; a kind per piece (logo, icon, element, background, photo). The SVG safety checks stay. Story designs, document designs and the diagram look ([DG-550](/Roadmap/completed/DG-550-theme-diagram-look/item.md)) name a piece the same way; `asset:<id>` stays valid for existing story designs.
- Not here: catalog product icons, which stay in the catalog with its own upload (owner decision 2026-12-05).
- Upload outside the model: the session sends the content hashes it needs; the server answers which it lacks and returns short-lived, single-use upload links; files go by plain HTTP. Covers artwork, fonts and template pictures. The picture and font checks of the single upload apply.
- Bundle import: one manifest lists the package members, their texts and file hashes, and creates or updates the package draft in one transaction. The edition-fork bundle of the 2027 update is the model.
- Bundle export of a published package or a draft, so an edition can keep its design in its repository.
- Fallback for clients that cannot send HTTP: today's base64 path for small files.

## Dependencies

- [DG-547](/Roadmap/completed/DG-547-theme-package/item.md): the manifest describes a package.

## Affected interfaces

Read on 2026-12-05.

- Theme files: `server/managed/theme-artwork-services.mjs` (SVG or PNG data URL, 512 KiB, one per call), `server/managed/theme-schema.mjs` (`artwork` `maxProperties: 64`), `server/managed/asset-kinds.mjs` (512 KB theme text; Image assets JPEG and WebP up to 16 MiB).
- Template picture references: `server/managed/story-template-schema.mjs` (`design/<slug>` or `asset:<id>`), `server/managed/document-design-schema.mjs` (zone `art` names a Design piece slug).
- MCP body limits: `server/managed/mcp/transport.mjs` (about 4 MiB a request).
- MCP artwork verbs: `server/managed/mcp/design-area-tools.mjs`.
- Upload authorization and limits: `docs/managed-platform-contract.md`; MCP weights: `docs/managed-mcp.md`.

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| B1 | Bundle with 49 artwork pieces (fonts join with DG-549) | One import call, one upload pass; the draft holds every file; the model never carries file bytes | DB suite and a scripted MCP session |
| B2 | Same bundle again | No file sent twice; nothing duplicated | DB suite |
| B3 ◆ | Expired or reused upload link | Refused | DB suite |
| B4 | Export, then import into a fresh server | Byte-identical package texts and files | DB suite |
| B5 | Reader asks for upload links | Refused | DB suite |
| B6 ◆ | Theme with 150 pieces, among them a 4 MiB JPEG background | Stored; today refused at the 65th piece and at the JPEG | DB suite |
| B7 | Document design and story design name the same background piece | Both show it on screen and in the PDF | DB suite and walk step |
| B8 | SVG piece with a script | Still refused (422) | Unit and DB suite |

## MCP slice

- `design` verbs `upload-links`, `bundle-import`, `bundle-export`. Rows, skill reference, contract next minor.

## Test / gate

`pnpm gate` while building, plus the DB suites and walk steps (`--only`) the change reaches. MCP changes: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. Bug-shaped checks carry fail-without-fix proof. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
- [RS-41 plan](/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-05-complete-theme-plan.md)
