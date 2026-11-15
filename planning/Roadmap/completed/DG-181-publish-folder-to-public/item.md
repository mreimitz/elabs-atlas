---
type: "Roadmap Item"
title: "Publish a whole folder to Public"
description: "A person publishes one of their folders with everything in it (documents, diagrams, pictures, subfolders) into Public in one action: a Public copy of the folder appears, references inside it point at the Public copies, and the Personal folder stays as the working draft. Publishing it again publishes a new version."
tags: ["roadmap", "DG-181"]
timestamp: "2026-10-20T13:03:06Z"
status: "done"
depends_on: ["DG-180"]
---

# Publish a whole folder to Public

## Goal

A person publishes one of their folders with everything in it (documents, diagrams, pictures, subfolders) into Public in one action: a Public copy of the folder appears, references inside it point at the Public copies, and the Personal folder stays as the working draft. Publishing it again publishes a new version.

## Why it matters

Owner decision 2026-10-19: the whitepaper and its seven figures must go to Public as one unit, not as eight separate proposals whose references still point at Personal drafts. Everyone may ask; administrators and owners of the destination folder approve; owners publish directly.

## Milestones

- [x] Preview lists every item that will become public and every blocker (references to items outside the folder that are not public, kinds the destination refuses, items already in review)
- [x] Owners of the destination (administrators, Public co-owners) publish directly: all items in dependency order, all or nothing, with pictures, and references inside the folder pointing at the Public copies
- [x] Everyone else requests it: one folder request in Review that a destination owner approves or rejects as a whole
- [x] Publishing or requesting again for an already published folder publishes changed items as new versions and adds new items; items removed from the Personal folder stay in Public and the preview says so
- [x] MCP tools for preview, publish and request, with the same permission checks
- [x] Database tests including negative security tests, pnpm check and the hosted browser walk pass

## Linked research

No linked research yet.

## Design

- Migration 037 adds a folder publication aggregate (`folder_publications`, request or direct, submitted/approved/rejected/withdrawn), its immutable per-item snapshot (`folder_publication_items`, captured revision, pre-allocated Public id, rewritten content hash) and a write-once source-to-Public folder map (`folder_publication_folders`). `guard_document_published_as` (021) also accepts an approved folder publication item as proof.
- Each item is published through an internal self-targeted document proposal, as the starter seed does, so the existing `publication.approve` policy and audience proof run per item unchanged; the approval core of `approve()` is extracted and shared.
- Preview walks the subtree, classifies items as new, update or unchanged, checks placement, gathers references, orders items by dependency and rewrites `ws/` references inside the folder to the Public ids (one shared pure rewrite function in `src/spec/dialect/`). Caps: 50 documents, 25 folders. All or nothing in one transaction.
- Routes: `POST /folders/{id}/publish-preview`, `POST /folder-publications` (request or direct), list, get, item snapshot, `/decision` (reject, withdraw) and `/approve` (If-Match and Idempotency-Key). MCP tools mirror them.
- UI: "Publish folder to Public…" in the folder menus, one dialog for request and direct publish, Review lists folder requests with a review screen.
- Slices: A storage, rewrite and services; B routes, contract, MCP and docs; C client UI and the hosted browser walk.

## Decision log

- 2026-10-19, owner: the Public copy model of Publish to Public applies to folders too; the Personal folder stays as the working draft.
- 2026-10-19, owner: everyone may request publishing a new folder or a new version of a published one; administrators and owners of the destination folder approve; owners publish directly without a separate approval.
- 2026-10-19, owner: the release is held until this item and DG-180 ship, so both go out in one release.
- 2026-10-19, implementer defaults (not owner decisions): publishing is all or nothing; a reference to an item outside the folder must already be public, otherwise the preview blocks with its name; items removed from the Personal folder are kept in Public. This item covers references inside the published folder only; switching references in other Personal documents stays with DG-156.
- 2026-10-19, owner: a single document from a published folder may still be submitted on its own; its approval switches references to items that have a Public copy to that copy, so one paper can be updated without republishing the folder.
- 2026-10-19, owner: requests for a new version of a published folder are approved by administrators and by owners of the folder's Public copy, including co-owners added to that copy later.
