---
type: "Roadmap Item"
title: "Hosted writes send fewer database statements"
description: "Every hosted write route (document save, create, rename, move, delete, comment, lock take and release, folder and project edits, publish) has a measured statement count and a target in a write budget harness like the read harness, and the routes the owner uses most meet their targets without changing the policy evaluator, the policy epoch or what a write checks."
tags: ["roadmap", "DG-342"]
timestamp: "2026-11-12T13:11:20Z"
status: "done"
mcp: "n/a: write-path internals, no new capability"
---

# Hosted writes send fewer database statements

## Goal

Every hosted write route (document save, create, rename, move, delete, comment, lock take and release, folder and project edits, publish) has a measured statement count and a target in a write budget harness like the read harness, and the routes the owner uses most meet their targets without changing the policy evaluator, the policy epoch or what a write checks.

## Why it matters

The owner reported on 2026-11-12 that saving and other write actions are slow in hosted Atlas. Production round trips to the database cost about 2.2 ms each, so a write that sends dozens of statements is slow before it does any real work. The read path was measured and cut in DG-336 and DG-337; the write path was left unchanged by RS-28 and has never been counted.

## Milestones

- [x] Write harness: an integration suite counts the statements of each hosted write route over a realistic shared tree (the same fixture style as managed-statement-budget), prints a BASELINE block, and records a ceiling (count plus max(3, 5 %)) and a target per route. Check: the suite runs in the DB runner and fails above a ceiling.
- [x] Trace: each write route's statements are grouped by source (session recheck, policy and facts loads, row-size checks, the write itself, outbox and audit, revision digest, search index); the findings record which repeat per item or per folder. Check: a findings note with the grouped counts.
- [x] Cuts: the reads inside write transactions use the same set reads, memo and cached tree the read path uses wherever the lock and freshness rules allow; per-row size statements become count caps; repeated audit or outbox inserts become one statement. Check: the most-used write routes (document save, create, move, comment) meet their targets in the harness and every existing write test stays green.
- [x] Evidence: a hosted browser save stays correct; after release, production p95 of document save under 250 ms over one day (a live step; it moves to DG-123 if it cannot be observed in the session).

## Linked research

- [RS-28](/Research/RS-28-hosted-read-path-concept/topic.md)
