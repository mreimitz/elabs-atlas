---
type: "Roadmap Item"
title: "Search: a one-word search in one transaction at 20 ms"
description: "A one-word ranked search, measured as one service transaction with the ladder counted once, answers in DG-480's 20 ms median, because the page's permission check and search statements need fewer round trips."
tags: ["roadmap", "DG-601"]
timestamp: "2026-12-20T05:21:55Z"
status: "done"
depends_on: ["DG-503"]
mcp: "n/a: makes an existing search faster; adds no capability"
---

# Search: a one-word search in one transaction at 20 ms

## Goal

A one-word ranked search, measured as one service transaction with the ladder counted once, answers in DG-480's 20 ms median, because the page's permission check and search statements need fewer round trips.

## Why it matters

DG-503 brought the permission check to about 12.5 ms of statements and the policy page to about 32 ms, but a whole search is still 19 sequential round trips on one connection, and at 0.3 ms or more each before any statement works, 20 ms cannot be reached without removing round trips (lead 2026-12-19, from DG-503's milestone 4 decision). The timing script also overstates a whole search: it sums the ladder over the synthetic documents and a whole service search, so the ladder is counted twice.

## Where the time goes (DG-503, 2026-12-19)

Measured at load about 8 on a kept plain timing fixture, 150 asks per run, per-statement timestamps on the main connection (see DG-503's log, 2026-12-19). A whole policy page is 32.3 ms median over 19 round trips (about 24.9 ms of them; a bare BEGIN costs 0.3 to 0.4 ms). The permission step, from the ladder's RELEASE to the evidence SAVEPOINT, is 18.2 to 18.6 ms median (p95 19.6 to 20.5): its four statements take 11.6 to 11.9 ms (document id page 0.6, closure 4.5, prefetch 2.3, set 4.3), and about 6.7 ms of program work follows the set query. A CPU profile over 300 asks shows about 11 ms of program work per whole search with no single hotspot: row sizing (`sizedRow`, 1.3 ms), the facts load (about 1 ms), `validateManagedModel` (0.7 ms), `prefetchSet` (0.7 ms), `copyData` and `copyRow` (0.9 ms), and smaller costs.

## Boundaries

- No change to who may open or find what: the same rows are allowed and denied before and after, and a test that shows a denial is never weakened.
- The ladder and evidence statements are DG-500's: folding them into one leg keeps their results and their bounds, and the statements' medians stay at most DG-500's before p95.
- No new index or migration without a measurement that shows it is needed.
- Timings record the machine's load; a target is judged at load under 3, or the run says it was not.

## Milestones

- [x] The search page's permission and folder statements reuse their plans (named prepared statements, plan_cache_mode left at auto) and name every column they return, while the statements that match the words stay unnamed and are planned for their words each time, with the same rows on every search-timing case, no case's median more than 5 % slower, and a search that survives a migration on a live pool
- [x] Folding the closure walk, publication set and record prefetch into fewer statements: not pursued: folding saves at most 3–5 ms against an 18 ms gap (lead 2026-12-19)
- [x] The permission step including its program work (policy evaluation, item projection) costs at most about 15 ms median, timed from the ladder's RELEASE to the evidence SAVEPOINT
- [x] scripts/search-timing.mjs times a whole search as one service transaction, with the ladder counted once
- [x] A one-word search meets DG-480's 20 ms p95: not met; closed on the 2026-12-20 night run (not quiet, load 3.5 to 3.9): p95 38.2 ms, of which the rest of the search alone is 20.0 ms median; the gap moves to DG-624 (lead 2026-12-20)
- [x] The same documents are allowed and denied as before, proven by the existing policy and search tests

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
