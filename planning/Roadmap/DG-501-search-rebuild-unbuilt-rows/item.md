---
type: "Roadmap Item"
title: "Search: rows without vectors are rebuilt without a restart"
description: "A search row stored without the content engine (no vectors, no part rows) is rebuilt seconds after its write commits, and a daily job rebuilds whatever is left, so the ranked search finds the document again without a server restart."
tags: ["roadmap", "DG-501"]
timestamp: "2026-12-01T08:20:23Z"
status: "active"
depends_on: ["DG-479"]
mcp: "n/a: search index repair, no new capability"
---

# Search: rows without vectors are rebuilt without a restart

## Goal

A search row stored without the content engine (no vectors, no part rows) is rebuilt seconds after its write commits, and a daily job rebuilds whatever is left, so the ranked search finds the document again without a server restart.

## Why it matters

A passing engine load failure, such as a cold start under memory pressure or a deploy race, should not hide a document from search until the next restart; hosted servers restart rarely.

## Milestones

- [x] A write that stores a row without the engine asks, after its commit, for one bounded repair pass on the store that wrote; at most one pass waits and one runs per store; a pass stops at its batch budget and logs the overflow as counts only; a row a later save rebuilt is left alone (check: unit tests with stub seams, one DB test)
- [x] A daily job search-index-repair, registered after db-telemetry, runs the bounded repair pass under the backfill lock and logs counts only (check: unit test on the job list and its run)
- [x] The migration 111 columns and tables keep their shape, the ranked query is untouched, no migration is added and no cap is raised (check: diff review)
- [x] The storage, deployment and platform contract docs say when an unbuilt row is rebuilt and list every daily job (check: read)

## Decision

Supervisor decision 2026-11-30: retry after commit, with a daily backstop. A write that stores a row without the engine registers one after-commit callback per transaction; the retry reuses the bounded backfill (`backfillSearchText`, `SEARCH_RETRY_BATCHES` batches) on the store that wrote, so it opens no new transaction site and raises no cap; at most one pass waits and one runs per store, and overflow is logged as counts and left to the daily `search-index-repair` job (`SEARCH_REPAIR_DAILY_BATCHES` batches), registered after `db-telemetry`. Rejected: a daily job only (a row stays unfindable for up to a day) and an in-process interval while unbuilt rows exist (a second timer beside the scheduler port of DG-403). Split out of DG-498 by the supervisor on 2026-11-30.

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
