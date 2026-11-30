---
type: "Roadmap Item"
title: "Search: write-path hardening of the part index"
description: "The part-index writer from DG-479 checks staged rows in a dry run, refuses or resets a stage after its flush, flushes the backfill in size-bounded chunks, and calls the write guard directly from beforeCommit; a test covers a last write with no index."
tags: ["roadmap", "DG-498"]
timestamp: "2026-11-30T21:11:14Z"
status: "planned"
depends_on: ["DG-479"]
mcp: "n/a: write-path hardening"
---

# Search: write-path hardening of the part index

## Goal

The part-index writer from DG-479 checks staged rows in a dry run, refuses or resets a stage after its flush, flushes the backfill in size-bounded chunks, and calls the write guard directly from beforeCommit; a test covers a last write with no index.

## Why it matters

DG-479's reviewer deferred five points that make the search write path safer under failure and large backfills; keeping them in their own item leaves the ranked query (DG-480) query-only.

## Milestones

- [ ] A dry-run constraint check also flushes the staged part and lexicon rows
- [ ] A test covers a last write with no index
- [ ] A stage is reset or refused after its flush
- [ ] The backfill flush is chunked by size
- [ ] beforeCommit calls the write guard directly

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
