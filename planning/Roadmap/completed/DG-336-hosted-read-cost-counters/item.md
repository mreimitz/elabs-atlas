---
type: "Roadmap Item"
title: "Hosted read cost counters and statement budgets"
description: "Every hosted request logs how many database statements it issued and how long the database took, a DB integration harness measures the hosted read routes on a seeded workspace and fails when a route exceeds its ceiling, and today's counts are recorded as the baseline the later stages lower."
tags: ["roadmap", "DG-336"]
timestamp: "2026-11-09T15:47:03Z"
status: "done"
depends_on: []
effort: "S (1 day)"
priority: "P0"
---

# Hosted read cost counters and statement budgets

## Goal

Every hosted request logs how many database statements it issued and how long the database took, a DB integration harness measures the hosted read routes on a seeded workspace and fails when a route exceeds its ceiling, and today's counts are recorded as the baseline the later stages lower.

## Why it matters

RS-28 found that hosted latency is statements times round trip (about 2.2 ms in production) while the database executes each request in under 40 ms: a navigation area costs 34 to 76 statements, a document list 145, a project page 284, a lock read up to 175. Nothing in the logs or tests counts statements today, so a regression is invisible until a person feels it. Stage 0 of the concept the owner approved on 2026-11-08 (RS-28 option C); the later stages prove their effect against these counters.

## Milestones

- [x] Counters: the managed access log line carries dbStatements and dbMs per request, counted in the transaction wrapper of server/managed/postgres.mjs and summed per request. Check: a unit test on the log line; a DB integration test that reads the counters for one request.
- [x] Harness: scripts/integration gains a statement-budget suite that seeds a representative workspace (about 200 folders, 100 documents, projects with references, grants on restricted folders) and measures GET personal, public, shared, catalog-area, documents (25 items), projects, projects/{id}, documents/{id}, revisions/{rid}, the lock read, stats/views (100 ids) and catalog/all. Each route has a ceiling (today's count plus a small margin) and a target from RS-28 section 5.4 (area 8, list 10, document 8, revision 12, lock 10, project page 20, views 6, catalog all 10). Check: the suite fails when a route exceeds its ceiling; the baseline table is recorded in the item's log.
- [x] Production reading: docs/managed-server.md documents the Log Analytics query that gives p95 statements and dbMs per route, so production can be read the same way as the suite. Check: the query is documented here; running it for one day and recording the result moved to DG-123 on 2026-11-09, because no release carries the fields yet.

## Linked research

- [RS-28](/Research/RS-28-hosted-read-path-concept/topic.md)
