---
type: "Roadmap Item"
title: "Editable database catalog in hosted Atlas"
description: "Hosted Atlas keeps its catalog in the database: the release catalog fills an empty database once; administrators add, edit and delete entries, create folders and subfolders, and upload images through local mode's own catalog screens; changes are live immediately with a change history; everyone else reads it."
tags: ["roadmap", "DG-108"]
timestamp: "2026-10-10T11:42:38Z"
status: "done"
---

# Editable database catalog in hosted Atlas

## Goal

Hosted Atlas keeps its catalog in the database: the release catalog fills an empty database once; administrators add, edit and delete entries, create folders and subfolders, and upload images through local mode's own catalog screens; changes are live immediately with a change history; everyone else reads it.

## Why it matters

Owner decision 2026-10-07: release catalog data may only fill an empty database; afterwards the catalog must be editable in the app (administrators only, live immediately, never overwritten by a release). Replaces DG-103's read-only release catalog in hosted mode.

## Owner decisions (2026-10-07)

- Release catalog data fills an empty database only; a release never changes an existing catalog.
- Only administrators change the catalog; everyone signed in reads it.
- A saved change is live immediately; diagrams keep the entry version they were saved with; the catalog keeps a change history.
- One UI: hosted uses local mode's catalog screens and API shapes, never a separate page.
- Out of scope (not in local mode either): rename, move or delete catalog folders; creating a new vendor through the screens.

## Design

1. Pure `server/catalog-core.mjs` extracted from `server/catalog-fs.mjs` (text-in/text-out entry, folder and documentation editors, validators, comment-preserving YAML editing, revisions); local mode imports it unchanged in behaviour.
2. Migration: catalog source texts (vendor, parts, hierarchy), images, catalog version and change history; transactional, revision-checked writes.
3. Seed: when the catalog tables are empty the server copies the release catalog in once.
4. Managed routes with local mode's paths and shapes: `GET /api/catalog/all`, `POST /api/catalog/folders`, `PUT`/`DELETE /api/catalog/entry`, `POST /api/catalog/image`, `GET`/`PUT /api/catalog/documentation`, `GET /icons/custom/*`; reads for every signed-in person, writes require administrator evidence plus session CSRF.
5. Validation: the catalog adapter takes a current-catalog provider (texts + version) instead of the release bundle; caches keyed by version; built-in completion and diagram validation use the database catalog; saved revisions keep their frozen entries.
6. Frontend: hosted uses the live catalog loader; read-only follows administrator status; changes picked up by polling the catalog revision.

## Milestones

- [x] Pure catalog core extracted from the local catalog file layer; local mode unchanged
- [x] Database tables for catalog texts, images, version and history; seeding from the release only when empty
- [x] Hosted server serves local mode's catalog API (reads for everyone, writes for administrators); validation and automatic catalog links use the database catalog
- [x] Hosted frontend uses the live catalog with editing for administrators; PostgreSQL integration test and real Docker check side by side with local mode

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
