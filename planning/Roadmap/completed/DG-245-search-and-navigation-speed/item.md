---
type: "Roadmap Item"
title: "Search and navigation stay fast at any size"
description: "Full-text search, the reference search, catalog search, the navigation tree and folder expansion answer in a fixed number of database queries whatever the number of documents, with the same results and permission rules as before."
tags: ["roadmap", "DG-245"]
timestamp: "2026-10-26T11:39:56Z"
status: "done"
---

# Search and navigation stay fast at any size

## Goal

Full-text search, the reference search, catalog search, the navigation tree and folder expansion answer in a fixed number of database queries whatever the number of documents, with the same results and permission rules as before.

## Why it matters

Owner 2026-10-25: with a handful of documents search and folder expansion are already unacceptably slow, because every listed or searched document gets its own full permission load (about 25-30 sequential queries each) and catalog search re-parses the whole catalog on every call. Search is crucial to the platform and must not slow down as content grows.

## Milestones

- [x] Baseline and relief: production durations recorded; search and library scans use the batched reads; the merged catalog is cached per catalog version
- [x] Access layer: the caller's role in every folder is decided once per request in a fixed number of queries
- [x] Navigation: the folder tree and folder contents come from queries restricted by that role map, with the full policy re-checked only for the returned page
- [x] Search index: a trigram-indexed table of each document's head and published search text, kept current on save and publish and backfilled; search runs one restricted query and keeps inside-word matching
- [x] Proof: cost tests show the same query count for small and large tenants and folders; an equivalence test matches the old results across hidden folders, private drafts, published-only readers, personal-area readers and hidden dependencies; gate full, database suites and the hosted walk pass
- [x] Release: the Azure database allows the trigram add-on, the release is live and production durations are compared with the baseline

## Progress 2026-10-25 night

- Search index (migration 044, schema 44): rows written in the save, publish and rename transactions, a resumable startup backfill, and search narrowed to indexed candidates once the backfill completed. A server without pg_trgm fails the migration whole (`migration-extension-unavailable`). Production's `azure.extensions` was set to `PG_TRGM` on 2026-10-25 with the owner's approval.
- Proof so far (PostgreSQL, `managed-navigation-cost`): a search page costs 34 queries for 140 and 1,400 documents in the caller's folder and 100 or 1,000 hidden ones (the old scan: about 3,000 to 6,000); index search equals the old scan for nine people, eleven queries and two page sizes (466 results). Still open in this milestone: `pnpm gate --full`, the database suites and the hosted walk.

## Linked research

No linked research yet.
