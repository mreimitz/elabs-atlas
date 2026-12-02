---
type: "Roadmap Item"
title: "Migration 108 fails on a legacy title over the index row limit"
description: "Deploying migration 108 (server/managed/migrations/108-folder-title-order.sql, the lower(title) indexes behind a folder's A to Z order) succeeds on a database that holds a live document title longer than the btree index row limit."
tags: ["roadmap", "DG-519"]
timestamp: "2026-12-02T04:59:02Z"
status: "planned"
mcp: "n/a: migration fix, no hosted capability"
---

# Migration 108 fails on a legacy title over the index row limit

## Goal

Deploying migration 108 (server/managed/migrations/108-folder-title-order.sql, the lower(title) indexes behind a folder's A to Z order) succeeds on a database that holds a live document title longer than the btree index row limit.

## Why it matters

An older production database with one oversized live title would fail the deploy at migration 108. Found by session d1 during the 2026-12-02 night proof.

## Milestones

- [ ] A DB test with an oversized legacy live title that is red on today's migration
- [ ] A migration-safe fix (for example, index a bounded prefix or truncate before indexing, as decided in this item) that keeps the read services' keyset on the same expression as the index
- [ ] The test is green, and the existing folder title order and search behaviour are unchanged

## Linked research

No linked research yet.
