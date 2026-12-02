---
type: "Roadmap Item"
title: "Read-models DB suite: XID bump too small when it runs alone or first"
description: "Subtest 21 of scripts/integration/managed-workflow-read-models.test.mjs (the full logical restore that preserves metadata and proposal seals through a naturally allocated historical XID collision) passes whatever order the DB suites run in, including when the suite runs alone or first."
tags: ["roadmap", "DG-518"]
timestamp: "2026-12-02T10:30:00Z"
status: "active"
mcp: "n/a: test-only fix, no hosted capability"
---

# Read-models DB suite: XID bump too small when it runs alone or first

## Goal

Subtest 21 of scripts/integration/managed-workflow-read-models.test.mjs (the full logical restore that preserves metadata and proposal seals through a naturally allocated historical XID collision) passes whatever order the DB suites run in, including when the suite runs alone or first.

## Why it matters

A proof run that starts with this suite goes red for a test-setup reason, not a product defect: the transaction-id bump the subtest makes is too small when no earlier suite has advanced the server's transaction ids. Found by session d1 during the 2026-12-02 night proof.

## Progress (2026-12-02)

- Reproduced alone on `main` 531a5d42: the source server stood at transaction ID 1180 before the fixed 500-ID bump, the proposal's creation xid was 1682, and the fresh server stood at 1727 after the restore, so subtest 21 failed (2 of 22 failed, the subtest and its parent).
- Fix: the subtest starts the fresh server first, restores the current database into a probe database there to measure what a full restore allocates, and allocates source IDs until the source passes the fresh server's current ID plus twice that cost plus 500. Alone after the fix: 22 of 22 pass (historical xid 4222).
- Left: the suite inside a whole DB proof run (`pnpm gate --db all`), which only the test supervisor runs.

## Milestones

- [x] Reproduce the failure by running the read-models suite alone (node scripts/test-managed-db.mjs --suite with its name)
- [x] Size the XID bump from the server's current transaction id instead of a fixed count
- [ ] The suite passes both alone and inside pnpm gate --db all

## Linked research

No linked research yet.
