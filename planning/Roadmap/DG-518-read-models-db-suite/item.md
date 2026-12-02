---
type: "Roadmap Item"
title: "Read-models DB suite: XID bump too small when it runs alone or first"
description: "Subtest 21 of scripts/integration/managed-workflow-read-models.test.mjs (the full logical restore that preserves metadata and proposal seals through a naturally allocated historical XID collision) passes whatever order the DB suites run in, including when the suite runs alone or first."
tags: ["roadmap", "DG-518"]
timestamp: "2026-12-02T04:58:50Z"
status: "planned"
mcp: "n/a: test-only fix, no hosted capability"
---

# Read-models DB suite: XID bump too small when it runs alone or first

## Goal

Subtest 21 of scripts/integration/managed-workflow-read-models.test.mjs (the full logical restore that preserves metadata and proposal seals through a naturally allocated historical XID collision) passes whatever order the DB suites run in, including when the suite runs alone or first.

## Why it matters

A proof run that starts with this suite goes red for a test-setup reason, not a product defect: the transaction-id bump the subtest makes is too small when no earlier suite has advanced the server's transaction ids. Found by session d1 during the 2026-12-02 night proof.

## Milestones

- [ ] Reproduce the failure by running the read-models suite alone (node scripts/test-managed-db.mjs --suite with its name)
- [ ] Size the XID bump from the server's current transaction id instead of a fixed count
- [ ] The suite passes both alone and inside pnpm gate --db all

## Linked research

No linked research yet.
