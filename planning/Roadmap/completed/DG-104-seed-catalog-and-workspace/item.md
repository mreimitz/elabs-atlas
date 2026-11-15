---
type: "Roadmap Item"
title: "Seed catalog and workspace content into a fresh local stack"
description: "On the first start of the local Docker stack, the workspace examples, templates and components are created as published documents in shared Examples, Templates and Components folders owned by the local owner, with working component links and built-in catalog selections, idempotently; the catalog and starters come with the release (DG-103)."
tags: ["roadmap", "DG-104"]
timestamp: "2026-10-10T11:40:47Z"
status: "done"
depends_on: ["DG-102", "DG-103"]
---

# Seed catalog and workspace content into a fresh local stack

## Goal

On the first start of the local Docker stack, the workspace examples, templates and components are created through the real services as published documents in the shared folders Examples, Templates and Components, owned by the local owner, with their component links pinned to the seeded component documents and their catalog parts pinned to the built-in catalog. A later start changes nothing and never overwrites the owner's edits. The catalog and the starters come with the release (DG-103), so nothing is seeded for them.

## Why it matters

The owner wants a fresh local deployment to contain the catalog, diagrams, examples and starters like the local debug sessions (2026-10-06). Without seeding the stack starts empty.

## Order

Depends on DG-102 and DG-103.

## Owner decisions (2026-10-06)

- Split by purpose: starters ship with the release (DG-103); examples, templates and components are placed into shared folders on a fresh start; a template is used by making a copy.
- Local stack only; Azure is not seeded.

## Design

- The local entry point (`infra/local/start-local.mjs`) runs the seed after composing the services and before listening, as `LOCAL_OWNER`, through the services the development harness uses (folder create, content create, review submit and approve).
- Order: folders Examples, Templates and Components (top-level, owner the local owner); components in dependency order (`the organization/SaaS/answers` before `analytics-cloud-tenant`); then templates and examples. A `ws/components/<path>` reference is pinned with a `diagram` selection to the published seeded component; every `catalog/` reference with the built-in selection.
- Every seeded document is submitted and self-approved, so it is published and appears in the library; templates are copied with the existing private-copy feature.
- Content comes from a local-only image layer (`workspace/examples`, `workspace/templates`, `workspace/components` with their thumbnails); the Azure runtime image and its build context never contain workspace files.
- Idempotency: a folder found by name and a document with identical content are skipped; a document the owner changed is left alone; the outcome is logged as one JSON line per item without content.

## Acceptance

- A fresh `docker compose up` shows the three folders with all examples, templates and components, published and valid; the customer-landscape template renders the Analytics Cloud tenant component.
- A copy of a template opens as the owner's draft and can be published.
- A second start reports every item as existing or identical and changes nothing; an edited seeded document is not overwritten.
- Tests cover first start, rerun, an edited document and a failure part-way through.

## Milestones

- [x] Seed step in the local entry point with dependency-ordered components and pinned selections
- [x] Local-only content layer in the local image; runtime image unchanged
- [x] Idempotency and failure tests
- [x] Real Docker Desktop run from scratch with browser evidence

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
