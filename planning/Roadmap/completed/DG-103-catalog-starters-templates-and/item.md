---
type: "Roadmap Item"
title: "Catalog, starters, templates and components in hosted Atlas"
description: "Hosted Atlas (Azure and the local Docker stack) ships the repository catalog with every release as its built-in catalog, so diagrams that use catalog parts validate, render and can be published and the catalog can be browsed read-only; it accepts the newer diagram format and offers the starters in New diagram."
tags: ["roadmap", "DG-103"]
timestamp: "2026-10-10T11:40:46Z"
status: "done"
depends_on: ["DG-102"]
---

# Catalog, starters, templates and components in hosted Atlas

## Goal

Hosted Atlas (Azure and the local Docker stack) ships the repository catalog (vendor files, parts and folder hierarchy) with every release as its built-in catalog, so diagrams that use catalog parts validate, render and can be published, and the catalog can be browsed read-only. Hosted Atlas accepts the newer diagram format (version 2) and offers the starters in New diagram. Templates, examples and components reach a fresh local deployment through DG-104.

## Why it matters

Today the managed build deliberately ships an empty catalog, the catalog read route is only a target in the API contract, managed New diagram writes a two-line stub, and the managed reader accepts only diagram formats 0 and 1, so every example and template and 23 of 24 starters arrive as invalid private drafts. The owner wants the assets in the Docker deployment first (2026-10-06).

## Order

Depends on DG-102. DG-104 depends on this item.

## Owner decisions (2026-10-06)

- The catalog ships with each release, like the icon index, rather than being stored and edited in the database. Changing the catalog means editing the repository and releasing. This replaces the rule that the hosted image holds no catalog data; the workspace folder stays out of the Azure image.
- Starters ship with the release and appear in New diagram, as in local mode. Examples, templates and components are placed into shared folders on a fresh local start (DG-104); a template is used by making a copy.
- Out of scope: editing the catalog in the app, the catalog API routes (`GET /api/v1/catalog`, `POST /api/v1/catalog/resolve` stay target-only), automatic catalog selections for hosted MCP clients, seeding on Azure.

## Design

1. **Release catalog.** The managed build stops replacing `src/catalog/catalog-bundle.ts` with the empty stub; the frontend bundles `catalog/*.yaml`, `catalog/parts/*.yaml` and `catalog/.folders.yaml` exactly as the local build does. The private content engine exports the same release catalog as its built-in base next to `ICON_INDEX`. A revision's catalog manifest records the hash of the built-in catalog next to the icon index hash, and approval re-checks it like the icon index. The production Dockerfile and `.dockerignore` admit the catalog YAML files (no images, README or workspace). Packaging tests, the runtime image smoke, `.claude/rules/managed-server.md` and the docs change with it.
2. **Diagrams that use catalog parts.** On create and save the managed client sends, for every `catalog/` reference in the YAML, the contract's built-in selection `{kind:"catalog", reference, sources:[]}`. The server resolves built-in selections against the release catalog; database-registered catalog sources keep their precedence and their explicit-selection rules. An unknown reference stays a `ref-missing` error.
3. **Read-only catalog browsing.** In hosted mode the Catalog section of Home, the catalog panel, Monaco `ref:` completions and hovers and the details cards use the release catalog. No entry editor, no image upload, no catalog writes.
4. **Newer diagram format.** The managed engine reads `diagram: "2"`; compatibility, approval and publication accept it. The upgrade preview keeps its current behavior. The frozen baseline that pins v2 as unsupported is updated with this decision recorded.
5. **Starters.** The starter files ship in the frontend build and are listed by kind with their `starter-label` and `starter-summary`, through the same listing code as local mode. Hosted New diagram creates the document from the chosen starter text with its own format version and the built-in catalog selections.

## Acceptance

- In the local Docker stack, a new diagram with `ref: catalog/<org>/...` parts renders with catalog names and icons, saves as a shared document without diagnostics, and can be submitted, approved and published.
- A reference to an unknown catalog name is still refused with `ref-missing`.
- Home shows the catalog read-only with the vendor folders; Monaco suggests catalog references in hosted mode.
- New diagram lists the starters of every kind; a version 2 starter (for example process / approval) creates a valid document that can be published.
- The runtime image contains the catalog YAML and still no workspace files; `pnpm check`, the packaging tests and `pnpm smoke:managed` pass; a PostgreSQL integration test creates and publishes a diagram that uses catalog parts.

## Milestones

- [x] Release catalog in the managed frontend and content engine (no separate catalog hash: each pinned entry's metadata hash freezes its content)
- [x] Built-in catalog selections completed by the server on create, save and validate (the browser cannot read existing pins); integration test on PostgreSQL
- [x] Read-only catalog browsing and completions in hosted mode
- [x] Newer diagram format accepted by the managed engine, compatibility, approval and publication
- [x] Starters in hosted New diagram
- [x] Image packaging, smoke, docs; browser evidence on the local Docker stack

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
